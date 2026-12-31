import { ContainerRegistry } from "../core/registry";
import {
  CanonicalExporter,
  createExporter,
  decodeDataUri,
  MbsksaccExporter,
} from "./canonical";
import { createImporter, MbsksaccImporter } from "./importer";
import {
  buildManifest,
  DEFAULT_ARCHIVE_LIMITS,
  detectContainerByMagic,
  getManifestJsonSchema,
  ManifestAssetIndexSchema,
  ManifestProjectIndexSchema,
  ManifestSchema,
  ManifestSessionIndexSchema,
  MBSKSACC_EXT,
  MBSKSACC_MIME,
  resolveArchiveLimits,
  validateEntryPath,
  validateManifest,
  XZ_MAGIC,
  ZIP_MAGIC,
  type BuildManifestInput,
} from "./manifest";
import {
  buildTar,
  compressXz,
  decompressXz,
  decompressXzWasm,
  parseTar,
  TarXzContainerCodec,
} from "./tar-xz-codec";
import { ZipContainerCodec } from "./zip-codec";

export function createDefaultContainerRegistry(): ContainerRegistry {
  const registry = new ContainerRegistry();
  registry.register(new ZipContainerCodec());
  registry.register(new TarXzContainerCodec());
  return registry;
}

export {
  buildManifest,
  buildTar,
  CanonicalExporter,
  compressXz,
  createExporter,
  createImporter,
  decodeDataUri,
  decompressXz,
  decompressXzWasm,
  DEFAULT_ARCHIVE_LIMITS,
  detectContainerByMagic,
  getManifestJsonSchema,
  ManifestAssetIndexSchema,
  ManifestProjectIndexSchema,
  ManifestSchema,
  ManifestSessionIndexSchema,
  MBSKSACC_EXT,
  MBSKSACC_MIME,
  MbsksaccExporter,
  MbsksaccImporter,
  parseTar,
  resolveArchiveLimits,
  TarXzContainerCodec,
  validateEntryPath,
  validateManifest,
  XZ_MAGIC,
  ZIP_MAGIC,
  ZipContainerCodec,
  type BuildManifestInput,
};
export * from "./encrypted-backup";
