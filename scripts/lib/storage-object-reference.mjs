import { failStorageContract } from "./storage-contract-error.mjs";
import { contentHash } from "./storage-hash.mjs";

const KIND_PREFIXES = {
  source_raw: "v1/source/raw",
  source_audit: "v1/source/audit",
  normalized_batch: "v1/normalized",
  batch_manifest: "v1/manifests",
};

function expectedObjectKey(reference) {
  const prefix = KIND_PREFIXES[reference.object_kind];
  if (prefix === undefined) {
    failStorageContract("INVALID_OBJECT_REFERENCE");
  }
  const timestamp = Date.parse(reference.created_at);
  if (!Number.isFinite(timestamp)) {
    failStorageContract("INVALID_OBJECT_REFERENCE");
  }
  const date = reference.created_at.slice(0, 10).replaceAll("-", "/");
  return `${prefix}/${date}/${reference.content_hash.slice("sha256:".length)}`;
}

export function validateObjectReference(reference, bytes) {
  if (
    reference.id !== `object:${reference.content_hash}` ||
    reference.supersedes === reference.id
  ) {
    failStorageContract("INVALID_OBJECT_REFERENCE");
  }
  if (reference.key !== expectedObjectKey(reference)) {
    failStorageContract("INVALID_PATH");
  }
  if (bytes !== undefined) {
    const storedBytes = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (
      reference.byte_length !== storedBytes.byteLength ||
      reference.content_hash !== contentHash(storedBytes)
    ) {
      failStorageContract("HASH_MISMATCH");
    }
  }
  return reference;
}

export function validateImmutableWrites(writes) {
  const stored = new Map();
  for (const write of writes) {
    const bytes = Buffer.isBuffer(write.bytes) ? write.bytes : Buffer.from(write.bytes);
    const previous = stored.get(write.reference.key);
    if (previous !== undefined && !previous.equals(bytes)) {
      failStorageContract("IMMUTABLE_OVERWRITE");
    }
    validateObjectReference(write.reference, bytes);
    stored.set(write.reference.key, bytes);
  }
  return writes;
}
