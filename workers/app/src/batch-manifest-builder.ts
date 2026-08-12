import type {
  BatchManifest,
  NormalizedProviderBatch,
  R2ObjectReference,
  SourceBatchArtifact,
} from "../../../contracts/generated/typescript/contracts";
import { SCHEMA_VERSION } from "../../../contracts/generated/typescript/contracts";
import type { PersistenceBundle } from "./batch-persistence-support";
import type { SourceRepresentationInput } from "./persistence-types";
import { PersistenceError } from "./persistence-types";
import {
  assertCanonicalTimestamp,
  canonicalJson,
  canonicalJsonBytes,
  createObjectReference,
  deriveManifestId,
} from "./storage-identity";

const AUDIT_PROFILE_ID = /^audit-profile:[a-z0-9][a-z0-9:.-]*$/;

function assertSource(batch: NormalizedProviderBatch, source: SourceRepresentationInput): void {
  if (source.retention.state === "expires_at") {
    assertCanonicalTimestamp(source.retention.expires_at);
  }
  if (
    source.bytes.byteLength === 0 ||
    Date.parse(source.createdAt) > Date.parse(batch.normalized_at) ||
    (source.retention.state === "expires_at" &&
      Date.parse(source.retention.expires_at) <= Date.parse(batch.normalized_at))
  ) {
    throw new PersistenceError("VALIDATION_INVALID", "permanent");
  }
  if (
    source.representation === "raw_payload" &&
    batch.licensing.state === "restricted" &&
    batch.licensing.restrictions.includes("storage_not_permitted")
  ) {
    throw new PersistenceError("RAW_STORAGE_PROHIBITED", "permanent");
  }
  if (source.representation === "audit_record" && !AUDIT_PROFILE_ID.test(source.auditProfileId)) {
    throw new PersistenceError("VALIDATION_INVALID", "permanent");
  }
}

function sourceArtifact(
  batch: NormalizedProviderBatch,
  source: SourceRepresentationInput,
  object: R2ObjectReference,
): SourceBatchArtifact {
  const base = {
    source_id: batch.source.source_id,
    source_batch_id: batch.source.source_batch_id,
    licensing: batch.licensing,
    retention: source.retention,
    object,
  };
  return source.representation === "raw_payload"
    ? { representation: "raw_payload", ...base }
    : {
        representation: "audit_record",
        audit_profile_id: source.auditProfileId,
        ...base,
      };
}

function correctionReference(
  candidate: R2ObjectReference,
  previous?: R2ObjectReference,
): R2ObjectReference {
  if (previous === undefined) {
    return candidate;
  }
  if (candidate.id === previous.id) {
    const previousIdentity = structuredClone(previous);
    delete previousIdentity.supersedes;
    if (canonicalJson(candidate) !== canonicalJson(previousIdentity)) {
      throw new PersistenceError("SUPERSESSION_INVALID", "permanent");
    }
    return structuredClone(previous);
  }
  return { ...candidate, supersedes: previous.id };
}

export async function createPersistenceBundle(
  batch: NormalizedProviderBatch,
  source: SourceRepresentationInput,
  predecessor?: BatchManifest,
): Promise<PersistenceBundle> {
  assertSource(batch, source);
  const sourceCandidate = await createObjectReference({
    bytes: source.bytes,
    contentType: source.contentType,
    createdAt: source.createdAt,
    encoding: source.encoding,
    kind: source.representation === "raw_payload" ? "source_raw" : "source_audit",
    licensingState: batch.licensing.state,
    sourceId: batch.source.source_id,
  });
  const normalizedBytes = canonicalJsonBytes(batch);
  const normalizedCandidate = await createObjectReference({
    bytes: normalizedBytes,
    contentType: "application/json",
    createdAt: batch.normalized_at,
    encoding: "identity",
    kind: "normalized_batch",
    licensingState: batch.licensing.state,
    sourceId: batch.source.source_id,
  });
  const sourceObject = correctionReference(sourceCandidate, predecessor?.source.object);
  const normalizedObject = correctionReference(normalizedCandidate, predecessor?.normalized.object);
  if (
    sourceObject.id === predecessor?.source.object.id &&
    normalizedObject.id === predecessor.normalized.object.id
  ) {
    throw new PersistenceError("SUPERSESSION_INVALID", "permanent");
  }

  const identity: Omit<BatchManifest, "id"> = {
    schema_version: SCHEMA_VERSION,
    layout_version: "v1",
    source_batch_id: batch.source.source_batch_id,
    revision: (predecessor?.revision ?? 0) + 1,
    created_at: batch.normalized_at,
    source: sourceArtifact(batch, source, sourceObject),
    normalized: {
      batch_id: batch.id,
      source_reference_id: batch.source.id,
      source_batch_id: batch.source.source_batch_id,
      normalized_at: batch.normalized_at,
      object: normalizedObject,
    },
    ...(predecessor === undefined ? {} : { supersedes: predecessor.id }),
  };
  const manifest: BatchManifest = { id: await deriveManifestId(identity), ...identity };
  const manifestBytes = canonicalJsonBytes(manifest);
  const manifestObject = await createObjectReference({
    bytes: manifestBytes,
    contentType: "application/json",
    createdAt: manifest.created_at,
    encoding: "identity",
    kind: "batch_manifest",
    licensingState: batch.licensing.state,
    sourceId: batch.source.source_id,
  });
  return {
    manifest,
    manifestBytes,
    manifestObject,
    normalizedBytes,
    sourceBytes: new Uint8Array(source.bytes),
  };
}
