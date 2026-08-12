import type {
  BatchManifest,
  R2ObjectKind,
  R2ObjectReference,
} from "../../../contracts/generated/typescript/contracts";
import { SCHEMA_VERSION } from "../../../contracts/generated/typescript/contracts";
import { PersistenceError } from "./persistence-types";

const encoder = new TextEncoder();
const CANONICAL_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const CONTENT_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;

const KIND_PREFIXES: Record<R2ObjectKind, string> = {
  source_raw: "v1/source/raw",
  source_audit: "v1/source/audit",
  normalized_batch: "v1/normalized",
  batch_manifest: "v1/manifests",
};

function canonicalValue(value: unknown, seen: Set<object>): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new PersistenceError("VALIDATION_INVALID", "permanent");
    }
    seen.add(value);
    const result = value.map((item) => canonicalValue(item, seen));
    seen.delete(value);
    return result;
  }
  if (typeof value === "object") {
    if (seen.has(value)) {
      throw new PersistenceError("VALIDATION_INVALID", "permanent");
    }
    seen.add(value);
    const record = value as Record<string, unknown>;
    const result: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const item = record[key];
      if (item === undefined) {
        throw new PersistenceError("VALIDATION_INVALID", "permanent");
      }
      result[key] = canonicalValue(item, seen);
    }
    seen.delete(value);
    return result;
  }
  throw new PersistenceError("VALIDATION_INVALID", "permanent");
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value, new Set()));
}

export function canonicalJsonBytes(value: unknown): Uint8Array {
  return encoder.encode(canonicalJson(value));
}

export async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function bytesEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.byteLength !== right.byteLength) {
    return false;
  }
  return left.every((byte, index) => byte === right[index]);
}

export async function verifyBytes(
  reference: Pick<R2ObjectReference, "byte_length" | "content_hash" | "id">,
  bytes: Uint8Array,
): Promise<void> {
  const digest = await sha256(bytes);
  if (
    reference.byte_length !== bytes.byteLength ||
    reference.content_hash !== `sha256:${digest}` ||
    reference.id !== `object:sha256:${digest}`
  ) {
    throw new PersistenceError("HASH_MISMATCH", "permanent");
  }
}

export function assertCanonicalTimestamp(timestamp: string): void {
  if (
    !CANONICAL_TIMESTAMP.test(timestamp) ||
    !Number.isFinite(Date.parse(timestamp)) ||
    new Date(timestamp).toISOString() !== timestamp
  ) {
    throw new PersistenceError("VALIDATION_INVALID", "permanent");
  }
}

export interface ObjectReferenceInput {
  bytes: Uint8Array;
  contentType: string;
  createdAt: string;
  encoding: R2ObjectReference["encoding"];
  kind: R2ObjectKind;
  licensingState: R2ObjectReference["licensing_state"];
  sourceId: string;
  supersedes?: string;
}

export async function createObjectReference(
  input: ObjectReferenceInput,
): Promise<R2ObjectReference> {
  assertCanonicalTimestamp(input.createdAt);
  if (!CONTENT_TYPE.test(input.contentType)) {
    throw new PersistenceError("VALIDATION_INVALID", "permanent");
  }
  const digest = await sha256(input.bytes);
  const date = input.createdAt.slice(0, 10).replaceAll("-", "/");
  return {
    id: `object:sha256:${digest}`,
    schema_version: SCHEMA_VERSION,
    layout_version: "v1",
    bucket_jurisdiction: "eu",
    object_kind: input.kind,
    key: `${KIND_PREFIXES[input.kind]}/${date}/${digest}`,
    content_type: input.contentType,
    encoding: input.encoding,
    byte_length: input.bytes.byteLength,
    content_hash: `sha256:${digest}`,
    created_at: input.createdAt,
    source_id: input.sourceId,
    licensing_state: input.licensingState,
    ...(input.supersedes === undefined ? {} : { supersedes: input.supersedes }),
  };
}

export async function deriveManifestId(manifest: Omit<BatchManifest, "id">): Promise<string> {
  return `manifest:sha256:${await sha256(canonicalJsonBytes(manifest))}`;
}
