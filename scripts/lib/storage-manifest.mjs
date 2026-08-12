import { createHash } from "node:crypto";

export const STORAGE_ERROR_CODES = [
  "HASH_MISMATCH",
  "IMMUTABLE_OVERWRITE",
  "INVALID_OBJECT_REFERENCE",
  "INVALID_PATH",
  "LINEAGE_INVALID",
  "MANIFEST_ID_INVALID",
  "RAW_STORAGE_PROHIBITED",
  "RETENTION_EXPIRED",
  "SUPERSESSION_INVALID",
];

const KIND_PREFIXES = {
  source_raw: "v1/source/raw",
  source_audit: "v1/source/audit",
  normalized_batch: "v1/normalized",
  batch_manifest: "v1/manifests",
};

export class StorageContractError extends Error {
  constructor(code) {
    super(`Storage contract validation failed: ${code}`);
    this.name = "StorageContractError";
    this.code = code;
  }
}

function fail(code) {
  throw new StorageContractError(code);
}

function canonicalValue(value) {
  if (Array.isArray(value)) {
    return value.map(canonicalValue);
  }
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalValue(value[key])]),
    );
  }
  return value;
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalValue(value));
}

export function contentHash(bytes) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

export function deriveManifestId(manifest) {
  const identity = structuredClone(manifest);
  delete identity.id;
  return `manifest:${contentHash(canonicalJson(identity))}`;
}

function expectedObjectKey(reference) {
  const prefix = KIND_PREFIXES[reference.object_kind];
  if (prefix === undefined) {
    fail("INVALID_OBJECT_REFERENCE");
  }
  const timestamp = Date.parse(reference.created_at);
  if (!Number.isFinite(timestamp)) {
    fail("INVALID_OBJECT_REFERENCE");
  }
  const date = reference.created_at.slice(0, 10).replaceAll("-", "/");
  return `${prefix}/${date}/${reference.content_hash.slice("sha256:".length)}`;
}

export function validateObjectReference(reference, bytes) {
  if (
    reference.id !== `object:${reference.content_hash}` ||
    reference.supersedes === reference.id
  ) {
    fail("INVALID_OBJECT_REFERENCE");
  }
  if (reference.key !== expectedObjectKey(reference)) {
    fail("INVALID_PATH");
  }
  if (bytes !== undefined) {
    const storedBytes = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
    if (
      reference.byte_length !== storedBytes.byteLength ||
      reference.content_hash !== contentHash(storedBytes)
    ) {
      fail("HASH_MISMATCH");
    }
  }
  return reference;
}

function hasStorageProhibition(licensing) {
  return (
    licensing.state === "restricted" && licensing.restrictions.includes("storage_not_permitted")
  );
}

export function validateManifestSemantics(manifest) {
  if (manifest.id !== deriveManifestId(manifest)) {
    fail("MANIFEST_ID_INVALID");
  }
  validateObjectReference(manifest.source.object);
  validateObjectReference(manifest.normalized.object);

  const source = manifest.source;
  const normalized = manifest.normalized;
  if (
    manifest.source_batch_id !== source.source_batch_id ||
    manifest.source_batch_id !== normalized.source_batch_id ||
    manifest.created_at !== normalized.normalized_at ||
    source.source_id !== source.object.source_id ||
    source.source_id !== normalized.object.source_id ||
    source.licensing.state !== source.object.licensing_state ||
    source.licensing.state !== normalized.object.licensing_state ||
    (source.representation === "raw_payload" && source.object.object_kind !== "source_raw") ||
    (source.representation === "audit_record" && source.object.object_kind !== "source_audit") ||
    normalized.object.object_kind !== "normalized_batch" ||
    Date.parse(source.object.created_at) > Date.parse(manifest.created_at) ||
    Date.parse(normalized.object.created_at) > Date.parse(manifest.created_at)
  ) {
    fail("LINEAGE_INVALID");
  }
  if (source.representation === "raw_payload" && hasStorageProhibition(source.licensing)) {
    fail("RAW_STORAGE_PROHIBITED");
  }
  if (
    source.retention.state === "expires_at" &&
    Date.parse(source.retention.expires_at) <= Date.parse(manifest.created_at)
  ) {
    fail("RETENTION_EXPIRED");
  }
  if (
    (manifest.revision === 1 && manifest.supersedes !== undefined) ||
    (manifest.revision > 1 && manifest.supersedes === undefined) ||
    manifest.supersedes === manifest.id
  ) {
    fail("SUPERSESSION_INVALID");
  }
  return manifest;
}

export function validateManifestChain(manifests) {
  const byId = new Map();
  for (const manifest of manifests) {
    if (byId.has(manifest.id)) {
      fail("SUPERSESSION_INVALID");
    }
    byId.set(manifest.id, manifest);
  }

  for (const manifest of manifests) {
    const visited = new Set();
    let current = manifest;
    while (current?.supersedes !== undefined && byId.has(current.supersedes)) {
      if (visited.has(current.id)) {
        fail("SUPERSESSION_INVALID");
      }
      visited.add(current.id);
      current = byId.get(current.supersedes);
    }
  }

  for (const manifest of manifests) {
    validateManifestSemantics(manifest);
  }

  const revisionsBySourceBatch = new Map();
  for (const manifest of manifests) {
    const revisions = revisionsBySourceBatch.get(manifest.source_batch_id) ?? [];
    revisions.push(manifest.revision);
    revisionsBySourceBatch.set(manifest.source_batch_id, revisions);
  }
  for (const revisions of revisionsBySourceBatch.values()) {
    revisions.sort((left, right) => left - right);
    if (revisions.some((revision, index) => revision !== index + 1)) {
      fail("SUPERSESSION_INVALID");
    }
  }

  const successors = new Set();
  for (const manifest of manifests) {
    if (manifest.revision === 1) {
      continue;
    }
    const predecessor = byId.get(manifest.supersedes);
    if (
      predecessor === undefined ||
      predecessor.id === manifest.id ||
      predecessor.source_batch_id !== manifest.source_batch_id ||
      predecessor.revision + 1 !== manifest.revision ||
      successors.has(predecessor.id)
    ) {
      fail("SUPERSESSION_INVALID");
    }
    successors.add(predecessor.id);

    for (const artifactName of ["source", "normalized"]) {
      const previous = predecessor[artifactName].object;
      const current = manifest[artifactName].object;
      if (current.id !== previous.id && current.supersedes !== previous.id) {
        fail("SUPERSESSION_INVALID");
      }
    }
    if (
      manifest.source.object.id === predecessor.source.object.id &&
      manifest.normalized.object.id === predecessor.normalized.object.id
    ) {
      fail("SUPERSESSION_INVALID");
    }
  }
  return manifests;
}

export function validateImmutableWrites(writes) {
  const stored = new Map();
  for (const write of writes) {
    const bytes = Buffer.isBuffer(write.bytes) ? write.bytes : Buffer.from(write.bytes);
    const previous = stored.get(write.reference.key);
    if (previous !== undefined && !previous.equals(bytes)) {
      fail("IMMUTABLE_OVERWRITE");
    }
    validateObjectReference(write.reference, bytes);
    stored.set(write.reference.key, bytes);
  }
  return writes;
}
