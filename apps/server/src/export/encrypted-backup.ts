/**
 * encrypted-backup.ts
 *
 * Streaming encrypted backup container for ArchiveChat exports.
 *
 * Layout (raw binary, no base64):
 *   magic "ACBK" (4 bytes)
 *   format version uint8 (1 byte)
 *   header length uint32 BE (4 bytes)
 *   header JSON (UTF-8, header length bytes)
 *   repeated chunk records:
 *     record length uint32 BE (covers flags + nonce + ciphertext + tag)
 *     flags uint8 (bit 0 = final chunk)
 *     nonce (12 bytes, random per chunk)
 *     ciphertext (same length as plaintext)
 *     GCM auth tag (16 bytes)
 *
 * The plaintext must already be compressed (compress THEN encrypt). Each chunk
 * is encrypted with AES-256-GCM using a key derived with scrypt. AAD binds the
 * full header, the chunk index and the final-chunk flag so reordering,
 * truncation and tampering are detected.
 */
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt as scryptCallback,
} from "node:crypto";
import {
  closeSync,
  createReadStream,
  mkdtempSync,
  openSync,
  readSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";

import { StoreError } from "../core/registry";

export const ENCRYPTED_BACKUP_MAGIC = new Uint8Array([0x41, 0x43, 0x42, 0x4b]); // "ACBK"
export const ENCRYPTED_BACKUP_VERSION = 1;
export const ENCRYPTED_BACKUP_EXT = ".enc";
export const ENCRYPTED_BACKUP_MIME = "application/octet-stream";
export const DEFAULT_CHUNK_SIZE = 1024 * 1024;
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_BYTES = 256;

const CIPHER = "aes-256-gcm";
const KDF = "scrypt";
const KEY_LENGTH = 32;
const NONCE_LENGTH = 12;
const TAG_LENGTH = 16;
const FLAG_FINAL = 0x01;
const MAX_HEADER_BYTES = 64 * 1024;
const MAX_CHUNK_BYTES = 64 * 1024 * 1024;

export type ScryptParams = {
  N: number;
  r: number;
  p: number;
  keyLength: number;
  salt: string; // base64
};

export type EncryptedBackupHeader = {
  format: "archive-chat-encrypted-backup";
  version: number;
  cipher: typeof CIPHER;
  kdf: typeof KDF;
  kdfParams: ScryptParams;
  chunkSize: number;
};

export type EncryptOptions = {
  chunkSize?: number;
  scrypt?: { N?: number; r?: number; p?: number };
};

const DEFAULT_SCRYPT = { N: 16384, r: 8, p: 1 };

/** Validate password rules for both encryption and decryption. */
export function validateBackupPassword(password: unknown): string {
  if (typeof password !== "string" || password.length === 0) {
    throw new StoreError("Backup password is required", 400);
  }
  const bytes = Buffer.byteLength(password, "utf8");
  if (bytes < MIN_PASSWORD_LENGTH) {
    throw new StoreError(
      `Backup password must be at least ${MIN_PASSWORD_LENGTH} characters`,
      400,
    );
  }
  if (bytes > MAX_PASSWORD_BYTES) {
    throw new StoreError(
      `Backup password must be at most ${MAX_PASSWORD_BYTES} UTF-8 bytes`,
      400,
    );
  }
  return password;
}

function deriveKey(password: string, params: ScryptParams): Promise<Buffer> {
  const salt = Buffer.from(params.salt, "base64");
  return new Promise((resolve, reject) => {
    scryptCallback(
      password,
      salt,
      params.keyLength,
      {
        N: params.N,
        r: params.r,
        p: params.p,
        maxmem: 256 * params.N * params.r,
      },
      (error, derived) => {
        if (error) {
          reject(new StoreError("Failed to derive backup encryption key", 500));
          return;
        }
        resolve(derived as Buffer);
      },
    );
  });
}

function encodeUint32BE(value: number): Uint8Array {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, value, false);
  return out;
}

function decodeUint32BE(bytes: Uint8Array): number {
  return new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, false);
}

function encodeUint64BE(value: number): Uint8Array {
  const out = new Uint8Array(8);
  new DataView(out.buffer).setBigUint64(0, BigInt(value), false);
  return out;
}

function buildHeaderBytes(header: EncryptedBackupHeader): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(header));
  const out = new Uint8Array(4 + 1 + 4 + json.byteLength);
  out.set(ENCRYPTED_BACKUP_MAGIC, 0);
  out[4] = ENCRYPTED_BACKUP_VERSION;
  out.set(encodeUint32BE(json.byteLength), 5);
  out.set(json, 9);
  return out;
}

function buildAad(headerBytes: Uint8Array, index: number, final: boolean): Buffer {
  const aad = Buffer.alloc(headerBytes.byteLength + 8 + 1);
  aad.set(headerBytes, 0);
  aad.set(encodeUint64BE(index), headerBytes.byteLength);
  aad[headerBytes.byteLength + 8] = final ? FLAG_FINAL : 0;
  return aad;
}

type AsyncSource = Uint8Array | AsyncIterable<Uint8Array> | ReadableStream<Uint8Array>;

async function* toAsyncIterable(source: AsyncSource): AsyncGenerator<Uint8Array> {
  if (source instanceof Uint8Array) {
    if (source.byteLength) yield source;
    return;
  }
  if (typeof (source as AsyncIterable<Uint8Array>)[Symbol.asyncIterator] === "function") {
    for await (const chunk of source as AsyncIterable<Uint8Array>) {
      if (chunk && chunk.byteLength) yield chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
    }
    return;
  }
  const reader = (source as ReadableStream<Uint8Array>).getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength) yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

function concatBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  if (a.byteLength === 0) return b;
  if (b.byteLength === 0) return a;
  const out = new Uint8Array(a.byteLength + b.byteLength);
  out.set(a, 0);
  out.set(b, a.byteLength);
  return out;
}

function encryptRecord(
  key: Buffer,
  headerBytes: Uint8Array,
  index: number,
  plaintext: Uint8Array,
  final: boolean,
): Uint8Array {
  const nonce = randomBytes(NONCE_LENGTH);
  const cipher = createCipheriv(CIPHER, key, nonce, { authTagLength: TAG_LENGTH });
  cipher.setAAD(buildAad(headerBytes, index, final));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const bodyLength = 1 + NONCE_LENGTH + ciphertext.byteLength + TAG_LENGTH;
  const record = new Uint8Array(4 + bodyLength);
  record.set(encodeUint32BE(bodyLength), 0);
  record[4] = final ? FLAG_FINAL : 0;
  record.set(nonce, 5);
  record.set(ciphertext, 5 + NONCE_LENGTH);
  record.set(tag, 5 + NONCE_LENGTH + ciphertext.byteLength);
  return record;
}

async function* encryptGenerator(
  source: AsyncSource,
  header: EncryptedBackupHeader,
  password: string,
  options: EncryptOptions,
): AsyncGenerator<Uint8Array> {
  const key = await deriveKey(password, header.kdfParams);
  const headerBytes = buildHeaderBytes(header);
  yield headerBytes;

  const chunkSize = header.chunkSize;
  const iterator = toAsyncIterable(source)[Symbol.asyncIterator]();
  let pending: Uint8Array = new Uint8Array(0);
  let eof = false;
  let index = 0;

  const pull = async () => {
    if (eof) return;
    const next = await iterator.next();
    if (next.done) {
      eof = true;
      return;
    }
    const value = next.value;
    if (value && value.byteLength) pending = concatBytes(pending, value);
  };

  while (true) {
    while (!eof && pending.byteLength < chunkSize) await pull();
    if (pending.byteLength > chunkSize) {
      const chunk = pending.subarray(0, chunkSize);
      pending = pending.subarray(chunkSize);
      yield encryptRecord(key, headerBytes, index, chunk, false);
      index += 1;
      continue;
    }
    if (pending.byteLength === chunkSize) {
      if (eof) {
        yield encryptRecord(key, headerBytes, index, pending, true);
        break;
      }
      await pull();
      if (pending.byteLength === chunkSize && eof) {
        yield encryptRecord(key, headerBytes, index, pending, true);
        break;
      }
      if (pending.byteLength === chunkSize) {
        // Guard against a source that reported a non-empty chunk with zero bytes.
        yield encryptRecord(key, headerBytes, index, pending, false);
        pending = new Uint8Array(0);
        index += 1;
        continue;
      }
      continue;
    }
    // pending < chunkSize and eof
    yield encryptRecord(key, headerBytes, index, pending, true);
    break;
  }
  void options;
  const closeIterator = iterator.return;
  if (typeof closeIterator === "function") {
    await closeIterator.call(iterator, undefined).catch(() => undefined);
  }
}

function asyncIterableToStream(iterable: AsyncIterable<Uint8Array>): ReadableStream<Uint8Array> {
  const iterator = iterable[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await iterator.next();
        if (next.done) {
          controller.close();
          return;
        }
        controller.enqueue(next.value);
      } catch (error) {
        controller.error(error);
      }
    },
    async cancel() {
      try {
        await iterator.return?.();
      } catch {
        /* ignore */
      }
    },
  });
}

class ByteReader {
  private readonly iterator: AsyncIterator<Uint8Array>;
  private buffer: Uint8Array = new Uint8Array(0);
  private position = 0;
  private done = false;

  constructor(source: AsyncSource) {
    this.iterator = toAsyncIterable(source)[Symbol.asyncIterator]();
  }

  private async fill(): Promise<boolean> {
    while (this.position >= this.buffer.byteLength) {
      if (this.done) return false;
      const next = await this.iterator.next();
      if (next.done) {
        this.done = true;
        this.buffer = new Uint8Array(0);
        this.position = 0;
        return false;
      }
      const value = next.value;
      if (value && value.byteLength) {
        this.buffer = value instanceof Uint8Array ? value : new Uint8Array(value);
        this.position = 0;
      }
    }
    return true;
  }

  async readExact(length: number): Promise<Uint8Array | null> {
    if (length === 0) return new Uint8Array(0);
    const out = new Uint8Array(length);
    let written = 0;
    while (written < length) {
      if (!(await this.fill())) return null;
      const available = this.buffer.byteLength - this.position;
      const take = Math.min(available, length - written);
      out.set(this.buffer.subarray(this.position, this.position + take), written);
      this.position += take;
      written += take;
    }
    return out;
  }

  async hasMore(): Promise<boolean> {
    return await this.fill();
  }

  async close(): Promise<void> {
    const closeIterator = this.iterator.return;
    if (typeof closeIterator === "function") {
      await closeIterator.call(this.iterator, undefined).catch(() => undefined);
    }
  }
}

function parseHeader(bytes: Uint8Array): EncryptedBackupHeader {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new StoreError("Invalid encrypted backup header", 400);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new StoreError("Invalid encrypted backup header", 400);
  }
  const header = parsed as Partial<EncryptedBackupHeader>;
  if (header.format !== "archive-chat-encrypted-backup") {
    throw new StoreError("Invalid encrypted backup header", 400);
  }
  if (header.version !== ENCRYPTED_BACKUP_VERSION) {
    throw new StoreError(`Unsupported encrypted backup version: ${String(header.version)}`, 400);
  }
  if (header.cipher !== CIPHER) {
    throw new StoreError(`Unsupported encrypted backup cipher: ${String(header.cipher)}`, 400);
  }
  if (header.kdf !== KDF) {
    throw new StoreError(`Unsupported encrypted backup KDF: ${String(header.kdf)}`, 400);
  }
  const params = header.kdfParams as Partial<ScryptParams> | undefined;
  if (
    !params ||
    !Number.isInteger(params.N) ||
    !Number.isInteger(params.r) ||
    !Number.isInteger(params.p) ||
    !Number.isInteger(params.keyLength) ||
    typeof params.salt !== "string"
  ) {
    throw new StoreError("Invalid encrypted backup KDF parameters", 400);
  }
  const N = params.N as number;
  const r = params.r as number;
  const p = params.p as number;
  if (
    N < 1024 ||
    N > 1 << 20 ||
    (N & (N - 1)) !== 0 ||
    r < 1 ||
    r > 32 ||
    p < 1 ||
    p > 16 ||
    params.keyLength !== KEY_LENGTH
  ) {
    throw new StoreError("Invalid encrypted backup KDF parameters", 400);
  }
  const salt = Buffer.from(params.salt, "base64");
  if (salt.byteLength < 16 || salt.byteLength > 1024) {
    throw new StoreError("Invalid encrypted backup salt", 400);
  }
  if (
    !Number.isInteger(header.chunkSize) ||
    (header.chunkSize as number) < 1 ||
    (header.chunkSize as number) > MAX_CHUNK_BYTES
  ) {
    throw new StoreError("Invalid encrypted backup chunk size", 400);
  }
  return {
    format: "archive-chat-encrypted-backup",
    version: ENCRYPTED_BACKUP_VERSION,
    cipher: CIPHER,
    kdf: KDF,
    kdfParams: { N, r, p, keyLength: KEY_LENGTH, salt: params.salt },
    chunkSize: header.chunkSize as number,
  };
}

async function* decryptGenerator(
  source: AsyncSource,
  password: string,
): AsyncGenerator<Uint8Array> {
  const reader = new ByteReader(source);
  try {
    const prefix = await reader.readExact(9);
    if (!prefix) throw new StoreError("Encrypted backup is truncated", 400);
    for (let i = 0; i < ENCRYPTED_BACKUP_MAGIC.length; i += 1) {
      if (prefix[i] !== ENCRYPTED_BACKUP_MAGIC[i]) {
        throw new StoreError("Not an encrypted ArchiveChat backup", 400);
      }
    }
    const version = prefix[4];
    if (version !== ENCRYPTED_BACKUP_VERSION) {
      throw new StoreError(`Unsupported encrypted backup version: ${version}`, 400);
    }
    const headerLength = decodeUint32BE(prefix.subarray(5, 9));
    if (headerLength < 2 || headerLength > MAX_HEADER_BYTES) {
      throw new StoreError("Invalid encrypted backup header", 400);
    }
    const headerJsonBytes = await reader.readExact(headerLength);
    if (!headerJsonBytes) throw new StoreError("Encrypted backup is truncated", 400);
    const header = parseHeader(headerJsonBytes);
    const headerBytes = concatBytes(prefix, headerJsonBytes);
    const key = await deriveKey(password, header.kdfParams);

    let index = 0;
    let sawFinal = false;
    while (true) {
      const lengthBytes = await reader.readExact(4);
      if (!lengthBytes) {
        if (sawFinal) break;
        throw new StoreError("Encrypted backup is truncated", 400);
      }
      const recordLength = decodeUint32BE(lengthBytes);
      if (recordLength < 1 + NONCE_LENGTH + TAG_LENGTH || recordLength > MAX_CHUNK_BYTES + 1024) {
        throw new StoreError("Invalid encrypted backup chunk", 400);
      }
      const body = await reader.readExact(recordLength);
      if (!body) throw new StoreError("Encrypted backup is truncated", 400);
      const flags = body[0];
      const final = (flags & FLAG_FINAL) === FLAG_FINAL;
      const nonce = body.subarray(1, 1 + NONCE_LENGTH);
      const ciphertextEnd = body.byteLength - TAG_LENGTH;
      const ciphertext = body.subarray(1 + NONCE_LENGTH, ciphertextEnd);
      const tag = body.subarray(ciphertextEnd);
      let plaintext: Buffer;
      try {
        const decipher = createDecipheriv(CIPHER, key, nonce, { authTagLength: TAG_LENGTH });
        decipher.setAAD(buildAad(headerBytes, index, final));
        decipher.setAuthTag(tag);
        plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
      } catch {
        throw new StoreError(
          "Unable to decrypt backup: incorrect password or corrupted data",
          400,
        );
      }
      if (plaintext.byteLength) yield new Uint8Array(plaintext);
      index += 1;
      if (final) {
        sawFinal = true;
        if (await reader.hasMore()) {
          throw new StoreError("Encrypted backup has unexpected trailing data", 400);
        }
        break;
      }
    }
    if (!sawFinal) {
      throw new StoreError("Encrypted backup is truncated", 400);
    }
  } finally {
    await reader.close();
  }
}

/** True when bytes start with the encrypted backup magic header. */
export function isEncryptedBackup(bytes: Uint8Array): boolean {
  if (bytes.byteLength < ENCRYPTED_BACKUP_MAGIC.byteLength) return false;
  for (let i = 0; i < ENCRYPTED_BACKUP_MAGIC.length; i += 1) {
    if (bytes[i] !== ENCRYPTED_BACKUP_MAGIC[i]) return false;
  }
  return true;
}

/** True when the file at path starts with the encrypted backup magic header. */
export function isEncryptedBackupFile(path: string): boolean {
  let fd: number | null = null;
  try {
    fd = openSync(path, "r");
    const buf = new Uint8Array(4);
    const read = readSync(fd, buf, 0, 4, 0);
    if (read < 4) return false;
    return isEncryptedBackup(buf);
  } catch {
    return false;
  } finally {
    if (fd !== null) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
}

export function encryptStream(
  source: AsyncSource,
  password: string,
  options: EncryptOptions = {},
): ReadableStream<Uint8Array> {
  const validated = validateBackupPassword(password);
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  if (!Number.isInteger(chunkSize) || chunkSize < 1 || chunkSize > MAX_CHUNK_BYTES) {
    throw new StoreError("Invalid encrypted backup chunk size", 400);
  }
  const scryptParams = {
    N: options.scrypt?.N ?? DEFAULT_SCRYPT.N,
    r: options.scrypt?.r ?? DEFAULT_SCRYPT.r,
    p: options.scrypt?.p ?? DEFAULT_SCRYPT.p,
  };
  const header: EncryptedBackupHeader = {
    format: "archive-chat-encrypted-backup",
    version: ENCRYPTED_BACKUP_VERSION,
    cipher: CIPHER,
    kdf: KDF,
    kdfParams: {
      N: scryptParams.N,
      r: scryptParams.r,
      p: scryptParams.p,
      keyLength: KEY_LENGTH,
      salt: randomBytes(16).toString("base64"),
    },
    chunkSize,
  };
  return asyncIterableToStream(encryptGenerator(source, header, validated, options));
}

export function decryptStream(
  source: AsyncSource,
  password: string,
): ReadableStream<Uint8Array> {
  const validated = validateBackupPassword(password);
  return asyncIterableToStream(decryptGenerator(source, validated));
}

async function collectStream(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

export async function encryptBytes(
  data: Uint8Array,
  password: string,
  options: EncryptOptions = {},
): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      if (data.byteLength) controller.enqueue(data);
      controller.close();
    },
  });
  return collectStream(encryptStream(source, password, options));
}

export async function decryptBytes(
  data: Uint8Array,
  password: string,
): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      if (data.byteLength) controller.enqueue(data);
      controller.close();
    },
  });
  return collectStream(decryptStream(source, password));
}

async function writeStreamToFile(
  stream: ReadableStream<Uint8Array>,
  outputPath: string,
): Promise<number> {
  const tempPath = `${outputPath}.tmp-${randomBytes(6).toString("hex")}`;
  const fd = openSync(tempPath, "w");
  let closed = false;
  let total = 0;
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value && value.byteLength) {
        writeSync(fd, value);
        total += value.byteLength;
      }
    }
    closeSync(fd);
    closed = true;
    renameSync(tempPath, outputPath);
    return total;
  } catch (error) {
    if (!closed) {
      try {
        closeSync(fd);
      } catch {
        /* ignore */
      }
    }
    try {
      rmSync(tempPath, { force: true });
    } catch {
      /* ignore */
    }
    throw error;
  } finally {
    reader.releaseLock();
  }
}

/** Encrypt a file to a destination file (staged temp file, renamed on success). */
export async function encryptFile(
  inputPath: string,
  outputPath: string,
  password: string,
  options: EncryptOptions = {},
): Promise<{ bytesWritten: number }> {
  const nodeStream = createReadStream(inputPath);
  const stream = encryptStream(
    Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>,
    password,
    options,
  );
  const bytesWritten = await writeStreamToFile(stream, outputPath);
  return { bytesWritten };
}

/** Decrypt a file to a destination file (no partial output on failure). */
export async function decryptFile(
  inputPath: string,
  outputPath: string,
  password: string,
): Promise<{ bytesWritten: number }> {
  const nodeStream = createReadStream(inputPath);
  const stream = decryptStream(
    Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>,
    password,
  );
  const bytesWritten = await writeStreamToFile(stream, outputPath);
  return { bytesWritten };
}

/** Encrypt an existing artifact into a temporary file with a cleanup callback. */
export async function encryptFileToTemp(
  inputPath: string,
  password: string,
  options: EncryptOptions = {},
): Promise<{ filePath: string; cleanup: () => void }> {
  const dir = mkdtempSync(join(tmpdir(), "ocv-encrypt-"));
  const filePath = join(dir, "backup.mbsksacc.enc");
  const cleanup = () => {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  };
  try {
    await encryptFile(inputPath, filePath, password, options);
    return { filePath, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/** Append the encrypted backup extension to an export filename. */
export function encryptedBackupFilename(filename: string): string {
  return filename.endsWith(ENCRYPTED_BACKUP_EXT)
    ? filename
    : `${filename}${ENCRYPTED_BACKUP_EXT}`;
}
