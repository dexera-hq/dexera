import type { R2ObjectReference } from "../../../contracts/generated/typescript/contracts";
import type { ImmutableObjectReference, ImmutableObjectStore } from "./persistence-types";
import { PersistenceError } from "./persistence-types";
import { bytesEqual, verifyBytes } from "./storage-identity";

export class R2ImmutableObjectStore implements ImmutableObjectStore {
  constructor(private readonly bucket: R2Bucket) {}

  async write({
    reference,
    bytes,
  }: {
    reference: R2ObjectReference;
    bytes: Uint8Array;
  }): Promise<"created" | "matched"> {
    await verifyBytes(reference, bytes);
    try {
      const created = await this.bucket.put(reference.key, bytes, {
        onlyIf: new Headers({ "if-none-match": "*" }),
        httpMetadata: {
          contentType: reference.content_type,
          ...(reference.encoding === "identity" ? {} : { contentEncoding: reference.encoding }),
        },
        sha256: reference.content_hash.slice("sha256:".length),
      });
      if (created !== null) {
        return "created";
      }
      const existing = await this.bucket.get(reference.key);
      if (existing === null) {
        throw new PersistenceError("OBJECT_STORE_UNAVAILABLE", "retryable");
      }
      const existingBytes = await existing.bytes();
      await verifyBytes(reference, existingBytes);
      if (!bytesEqual(existingBytes, bytes)) {
        throw new PersistenceError("IMMUTABLE_OVERWRITE", "permanent");
      }
      return "matched";
    } catch (error) {
      if (error instanceof PersistenceError) {
        throw error;
      }
      throw new PersistenceError("OBJECT_STORE_UNAVAILABLE", "retryable");
    }
  }

  async read(reference: ImmutableObjectReference): Promise<Uint8Array | undefined> {
    try {
      return await (await this.bucket.get(reference.key))?.bytes();
    } catch {
      throw new PersistenceError("OBJECT_STORE_UNAVAILABLE", "retryable");
    }
  }
}
