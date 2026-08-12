import { failStorageContract } from "./storage-contract-error.mjs";
import { canonicalJson, deriveManifestId } from "./storage-hash.mjs";
import { validateObjectReference } from "./storage-object-reference.mjs";

function hasStorageProhibition(licensing) {
  return (
    licensing.state === "restricted" && licensing.restrictions.includes("storage_not_permitted")
  );
}

export function validateManifestSemantics(manifest) {
  if (manifest.id !== deriveManifestId(manifest)) {
    failStorageContract("MANIFEST_ID_INVALID");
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
    failStorageContract("LINEAGE_INVALID");
  }
  if (source.representation === "raw_payload" && hasStorageProhibition(source.licensing)) {
    failStorageContract("RAW_STORAGE_PROHIBITED");
  }
  if (
    source.retention.state === "expires_at" &&
    Date.parse(source.retention.expires_at) <= Date.parse(manifest.created_at)
  ) {
    failStorageContract("RETENTION_EXPIRED");
  }
  if (
    (manifest.revision === 1 && manifest.supersedes !== undefined) ||
    (manifest.revision > 1 && manifest.supersedes === undefined) ||
    manifest.supersedes === manifest.id
  ) {
    failStorageContract("SUPERSESSION_INVALID");
  }
  return manifest;
}

function indexManifests(manifests) {
  const byId = new Map();
  for (const manifest of manifests) {
    if (byId.has(manifest.id)) {
      failStorageContract("SUPERSESSION_INVALID");
    }
    byId.set(manifest.id, manifest);
  }
  return byId;
}

function validateNoCycles(manifests, byId) {
  for (const manifest of manifests) {
    const visited = new Set();
    let current = manifest;
    while (current?.supersedes !== undefined && byId.has(current.supersedes)) {
      if (visited.has(current.id)) {
        failStorageContract("SUPERSESSION_INVALID");
      }
      visited.add(current.id);
      current = byId.get(current.supersedes);
    }
  }
}

function validateConsecutiveRevisions(manifests) {
  const revisionsBySourceBatch = new Map();
  for (const manifest of manifests) {
    const revisions = revisionsBySourceBatch.get(manifest.source_batch_id) ?? [];
    revisions.push(manifest.revision);
    revisionsBySourceBatch.set(manifest.source_batch_id, revisions);
  }
  for (const revisions of revisionsBySourceBatch.values()) {
    revisions.sort((left, right) => left - right);
    if (revisions.some((revision, index) => revision !== index + 1)) {
      failStorageContract("SUPERSESSION_INVALID");
    }
  }
}

function validateSuccessor(manifest, predecessor, successors) {
  if (
    predecessor === undefined ||
    predecessor.id === manifest.id ||
    predecessor.source_batch_id !== manifest.source_batch_id ||
    predecessor.revision + 1 !== manifest.revision ||
    successors.has(predecessor.id)
  ) {
    failStorageContract("SUPERSESSION_INVALID");
  }
  successors.add(predecessor.id);

  for (const artifactName of ["source", "normalized"]) {
    const previous = predecessor[artifactName].object;
    const current = manifest[artifactName].object;
    const reusesIdentity = current.id === previous.id;
    if (
      (reusesIdentity && canonicalJson(current) !== canonicalJson(previous)) ||
      (!reusesIdentity && current.supersedes !== previous.id)
    ) {
      failStorageContract("SUPERSESSION_INVALID");
    }
  }
  if (
    manifest.source.object.id === predecessor.source.object.id &&
    manifest.normalized.object.id === predecessor.normalized.object.id
  ) {
    failStorageContract("SUPERSESSION_INVALID");
  }
}

export function validateManifestChain(manifests) {
  const byId = indexManifests(manifests);
  validateNoCycles(manifests, byId);
  manifests.forEach(validateManifestSemantics);
  validateConsecutiveRevisions(manifests);

  const successors = new Set();
  for (const manifest of manifests) {
    if (manifest.revision > 1) {
      validateSuccessor(manifest, byId.get(manifest.supersedes), successors);
    }
  }
  return manifests;
}
