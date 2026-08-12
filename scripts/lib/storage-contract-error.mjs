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

export class StorageContractError extends Error {
  constructor(code) {
    super(`Storage contract validation failed: ${code}`);
    this.name = "StorageContractError";
    this.code = code;
  }
}

export function failStorageContract(code) {
  throw new StorageContractError(code);
}
