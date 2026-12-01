import {
  type AccountId,
  type AuditEntry,
  type AuditId,
  isAuditLog,
  isPlatformPerson,
  isReport,
  isReportDetail,
  isReportPage,
  isStaff,
  type PlatformActionRequest,
  type PlatformPerson,
  type Report,
  type ReportAction,
  type ReportDetail,
  type ReportId,
  type Staff,
} from "@dexera/api-client";
import type { Page } from "@/lib/use-paged";
import { WEB_API } from "@/lib/web-api";
import { webJson, withQuery } from "@/lib/web-client";

export async function fetchReports(
  closed: boolean,
  before: ReportId | undefined,
  signal?: AbortSignal,
): Promise<Page<Report>> {
  const path = withQuery(WEB_API.moderationReports, {
    closed: closed ? "true" : undefined,
    before,
  });
  const { reports, has_more } = await webJson(path, isReportPage, { signal });
  return { items: reports, hasMore: has_more };
}

/** One report. Opening it is recorded. */
export function fetchReport(report: ReportId, signal?: AbortSignal): Promise<ReportDetail> {
  return webJson(WEB_API.moderationReport(report), isReportDetail, { signal });
}

/** Closes or reopens a report, or deletes the message it is about. */
export function handleReport(report: ReportId, action: ReportAction, note = ""): Promise<Report> {
  return webJson(WEB_API.moderationReport(report), isReport, {
    method: "POST",
    json: { action, ...(note.trim() ? { note: note.trim() } : {}) },
  });
}

export function fetchStaff(signal?: AbortSignal): Promise<Staff> {
  return webJson(WEB_API.moderationStaff, isStaff, { signal });
}

export function findPerson(username: string): Promise<PlatformPerson> {
  return webJson(withQuery(WEB_API.moderationPeople, { username }), isPlatformPerson);
}

/** Suspends someone from chat, ends that, or gives them a role. */
export function actOn(person: AccountId, body: PlatformActionRequest): Promise<PlatformPerson> {
  return webJson(WEB_API.moderationPerson(person), isPlatformPerson, {
    method: "POST",
    json: body,
  });
}

/** What staff did, newest first. */
export async function fetchLog(
  before: AuditId | undefined,
  signal?: AbortSignal,
): Promise<Page<AuditEntry>> {
  const path = withQuery(WEB_API.moderationAudit, { before });
  const { entries, has_more } = await webJson(path, isAuditLog, { signal });
  return { items: entries, hasMore: has_more };
}
