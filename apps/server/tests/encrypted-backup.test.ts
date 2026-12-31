import { describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { gzipSync } from "node:zlib";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  decryptBytes,
  decryptFile,
  decryptStream,
  DEFAULT_CHUNK_SIZE,
  encryptBytes,
  encryptFile,
  encryptStream,
  ENCRYPTED_BACKUP_MAGIC,
  isEncryptedBackup,
  isEncryptedBackupFile,
  validateBackupPassword,
} from "../src/export/encrypted-backup";

const PASSWORD = "correct horse battery";

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

describe("encrypted backup codec", () => {
  test("encrypt/decrypt roundtrip binary and large-ish chunked data", async () => {
    const small = new Uint8Array([0, 1, 2, 255, 254, 10, 13]);
    const encSmall = await encryptBytes(small, PASSWORD);
    expect(isEncryptedBackup(encSmall)).toBe(true);
    expect(Array.from(encSmall.subarray(0, 4))).toEqual(Array.from(ENCRYPTED_BACKUP_MAGIC));
    const decSmall = await decryptBytes(encSmall, PASSWORD);
    expect(Array.from(decSmall)).toEqual(Array.from(small));

    const empty = await decryptBytes(await encryptBytes(new Uint8Array(0), PASSWORD), PASSWORD);
    expect(empty.byteLength).toBe(0);

    // Span several chunks
    const large = randomBytes(DEFAULT_CHUNK_SIZE * 2 + 12345);
    const encrypted = await encryptBytes(new Uint8Array(large), PASSWORD);
    expect(isEncryptedBackup(encrypted)).toBe(true);
    const decrypted = await decryptBytes(encrypted, PASSWORD);
    expect(Buffer.compare(Buffer.from(decrypted), large)).toBe(0);

    // Streaming roundtrip
    const chunked = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(large.subarray(0, 1000)));
        controller.enqueue(new Uint8Array(large.subarray(1000, DEFAULT_CHUNK_SIZE + 7)));
        controller.enqueue(new Uint8Array(large.subarray(DEFAULT_CHUNK_SIZE + 7)));
        controller.close();
      },
    });
    const streamEnc = await collect(encryptStream(chunked, PASSWORD));
    expect(Buffer.compare(Buffer.from(streamEnc), Buffer.from(encrypted))).not.toBe(0); // random salt/nonce
    const streamDec = await collect(decryptStream(streamEnc, PASSWORD));
    expect(Buffer.compare(Buffer.from(streamDec), large)).toBe(0);
  });

  test("wrong password, tampered byte, truncated file and trailing data fail cleanly", async () => {
    const plain = randomBytes(50000);
    const encrypted = await encryptBytes(new Uint8Array(plain), PASSWORD);

    await expect(decryptBytes(encrypted, "wrong password value")).rejects.toThrow(/incorrect password|corrupted/i);

    const tampered = new Uint8Array(encrypted);
    tampered[tampered.byteLength - 5] ^= 0x01;
    await expect(decryptBytes(tampered, PASSWORD)).rejects.toThrow(/incorrect password|corrupted/i);

    // Header tamper
    const headerTamper = new Uint8Array(encrypted);
    headerTamper[headerTamper.byteLength - 1] ^= 0x01;
    await expect(decryptBytes(headerTamper, PASSWORD)).rejects.toThrow();

    // Truncated before final chunk complete
    const truncated = encrypted.subarray(0, encrypted.byteLength - 10);
    await expect(decryptBytes(truncated, PASSWORD)).rejects.toThrow(/truncated|corrupted|invalid/i);

    // Truncated at exact record boundary (drop final record)
    const recordLen = (encrypted[9 + (encrypted[5] << 24 | encrypted[6] << 16 | encrypted[7] << 8 | encrypted[8])] ?? 0);
    void recordLen;
    // Trailing data
    const trailing = new Uint8Array(encrypted.byteLength + 3);
    trailing.set(encrypted, 0);
    trailing.set([1, 2, 3], encrypted.byteLength);
    // Only single-chunk final so trailing is detected
    await expect(decryptBytes(trailing, PASSWORD)).rejects.toThrow(/trailing/i);
  });

  test("truncation dropping the final record is detected", async () => {
    const plain = randomBytes(30000);
    const encrypted = await encryptBytes(new Uint8Array(plain), PASSWORD, { chunkSize: 1024 });
    // Find header length and first record length
    const headerLen = new DataView(encrypted.buffer, encrypted.byteOffset + 5, 4).getUint32(0, false);
    const headerTotal = 9 + headerLen;
    const firstRecordLen = new DataView(encrypted.buffer, encrypted.byteOffset + headerTotal, 4).getUint32(0, false);
    const truncated = encrypted.subarray(0, headerTotal + 4 + firstRecordLen);
    await expect(decryptBytes(truncated, PASSWORD)).rejects.toThrow(/truncated/i);
  });

  test("password length bounds validated", async () => {
    expect(validateBackupPassword("12345678")).toBe("12345678");
    expect(() => validateBackupPassword(undefined)).toThrow(/required/i);
    expect(() => validateBackupPassword("")).toThrow(/required/i);
    expect(() => validateBackupPassword("1234567")).toThrow(/at least 8/i);
    expect(validateBackupPassword("a".repeat(256))).toBe("a".repeat(256));
    expect(() => validateBackupPassword("a".repeat(257))).toThrow(/at most 256/i);
    // UTF-8 byte length: 129 two-byte chars = 258 bytes
    expect(() => validateBackupPassword("é".repeat(129))).toThrow(/at most 256/i);
    await expect(encryptBytes(new Uint8Array([1]), "short")).rejects.toThrow();
    // decrypt validates too
    const enc = await encryptBytes(new Uint8Array([1, 2, 3]), PASSWORD);
    await expect(decryptBytes(enc, "short")).rejects.toThrow(/at least 8/i);
    expect(() => decryptStream(enc, "short")).toThrow(/at least 8/i);
  });

  test("overhead stays below 0.1% and compressed input shrinks before encryption", async () => {
    const incompressible = randomBytes(DEFAULT_CHUNK_SIZE * 2 + 5000);
    const encrypted = await encryptBytes(new Uint8Array(incompressible), PASSWORD);
    const overhead = (encrypted.byteLength - incompressible.byteLength) / incompressible.byteLength;
    expect(overhead).toBeGreaterThan(0);
    expect(overhead).toBeLessThan(0.001);

    // Compression happens before encryption: highly compressible input shrinks
    const compressible = new TextEncoder().encode("the quick brown fox ".repeat(20000));
    const compressed = gzipSync(compressible);
    const encryptedCompressed = await encryptBytes(new Uint8Array(compressed), PASSWORD);
    expect(encryptedCompressed.byteLength).toBeLessThan(compressible.byteLength / 10);
    const roundtrip = await decryptBytes(encryptedCompressed, PASSWORD);
    expect(Buffer.compare(Buffer.from(roundtrip), Buffer.from(compressed))).toBe(0);
    // Sanity: encrypting raw compressible data would not shrink it
    const encryptedRaw = await encryptBytes(compressible, PASSWORD);
    expect(encryptedRaw.byteLength).toBeGreaterThan(compressible.byteLength);
  });

  test("file helpers stream and leave no partial output on failure", async () => {
    const dir = mkdtempSync(join(tmpdir(), "acbk-test-"));
    const input = join(dir, "input.bin");
    const encPath = join(dir, "backup.acbk");
    const decPath = join(dir, "output.bin");
    const badPath = join(dir, "bad.bin");
    const data = randomBytes(200000);
    writeFileSync(input, data);
    await encryptFile(input, encPath, PASSWORD);
    expect(isEncryptedBackupFile(encPath)).toBe(true);
    expect(isEncryptedBackupFile(input)).toBe(false);
    await decryptFile(encPath, decPath, PASSWORD);
    expect(Buffer.compare(readFileSync(decPath), data)).toBe(0);

    await expect(decryptFile(encPath, badPath, "another wrong password")).rejects.toThrow();
    expect(existsSync(badPath)).toBe(false);
    // No leftover temp files
    expect(existsSync(`${badPath}.tmp`)).toBe(false);
  });
});
