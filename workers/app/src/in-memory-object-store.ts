import type { R2ObjectReference } from "../../../contracts/generated/typescript/contracts";
import type { ImmutableObjectReference, ImmutableObjectStore } from "./persistence-types";
import { PersistenceError } from "./persistence-types";
import { bytesEqual, verifyBytes } from "./storage-identity";

export class InMemoryImmutableObjectStore implements ImmutableObjectStore {
  readonly operationLog: string[];
  readonly objects = new Map<string, Uint8Array>();
  private writeCount = 0;
  private failingWrite?: { at: number; error: PersistenceError };
  private failRead = false;

  constructor(operationLog: string[] = []) {
    this.operationLog = operationLog;
  }

  failWriteAt(
    at: number,
    code:
      | "HASH_MISMATCH"
      | "IMMUTABLE_OVERWRITE"
      | "OBJECT_STORE_UNAVAILABLE" = "OBJECT_STORE_UNAVAILABLE",
  ): void {
    this.failingWrite = {
      at,
      error: new PersistenceError(
        code,
        code === "OBJECT_STORE_UNAVAILABLE" ? "retryable" : "permanent",
      ),
    };
  }

  failNextRead(): void {
    this.failRead = true;
  }

  corrupt(key: string, bytes: Uint8Array): void {
    this.objects.set(key, new Uint8Array(bytes));
  }

  async write({
    reference,
    bytes,
  }: {
    reference: R2ObjectReference;
    bytes: Uint8Array;
  }): Promise<"created" | "matched"> {
    this.writeCount += 1;
    this.operationLog.push(`object:write:${reference.object_kind}`);
    if (this.failingWrite?.at === this.writeCount) {
      throw this.failingWrite.error;
    }
    await verifyBytes(reference, bytes);
    const existing = this.objects.get(reference.key);
    if (existing !== undefined) {
      await verifyBytes(reference, existing);
      if (!bytesEqual(existing, bytes)) {
        throw new PersistenceError("IMMUTABLE_OVERWRITE", "permanent");
      }
      return "matched";
    }
    this.objects.set(reference.key, new Uint8Array(bytes));
    return "created";
  }

  async read(reference: ImmutableObjectReference): Promise<Uint8Array | undefined> {
    await Promise.resolve();
    this.operationLog.push("object:read");
    if (this.failRead) {
      this.failRead = false;
      throw new PersistenceError("OBJECT_STORE_UNAVAILABLE", "retryable");
    }
    const bytes = this.objects.get(reference.key);
    return bytes === undefined ? undefined : new Uint8Array(bytes);
  }
}
