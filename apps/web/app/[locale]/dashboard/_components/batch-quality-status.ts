import type { ProviderBatchValidationReceipt } from "../../../../../../contracts/generated/typescript/contracts";

type QualityStatus =
  "complete" | "rejected" | "unavailable" | "marketClosed" | "empty" | "stale" | "partial";

function getQualityStatus(receipt: ProviderBatchValidationReceipt): QualityStatus {
  if (receipt.validation !== "accepted") {
    return "rejected";
  }
  if (receipt.availability === "unavailable") {
    return "unavailable";
  }
  if (receipt.availability === "market_closed") {
    return "marketClosed";
  }
  if (receipt.completeness === "empty") {
    return "empty";
  }
  if (receipt.freshness === "stale" || receipt.freshness === "delayed") {
    return "stale";
  }
  if (
    receipt.completeness === "partial" ||
    receipt.counts.covered_instruments !== receipt.counts.expected_instruments ||
    receipt.counts.findings > 0
  ) {
    return "partial";
  }
  return receipt.freshness === "fresh" ? "complete" : "partial";
}

export { getQualityStatus };
export type { QualityStatus };
