import {
  type AccountId,
  type AuditLog,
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
  type ReportPage,
  type RoomId,
  type Staff,
} from "@dexera/api-client";
import { WEB_API } from "@/lib/web-api";
import { webEmpty, webJson, withQuery } from "@/lib/web-client";

export function fetchReports(
  closed: boolean,
  before: number | undefined,
  signal?: AbortSignal,
): Promise<ReportPage> {
  const path = withQuery(WEB_API.moderationReports, {
    closed: closed ? "true" : undefined,
    before,
  });
  return webJson(path, isReportPage, { signal });
}

/** One report. Opening it is recorded. */
export function fetchReport(report: number, signal?: AbortSignal): Promise<ReportDetail> {
  return webJson(WEB_API.moderationReport(report), isReportDetail, { signal });
}

/** Closes or reopens a report, or deletes the message it is about. */
export function handleReport(report: number, action: ReportAction, note = ""): Promise<Report> {
  return webJson(WEB_API.moderationReport(report), isReport, {
    method: "POST",
    json: { action, note },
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

/** Deletes a public room with everything in it. */
export function deleteRoom(room: RoomId): Promise<void> {
  return webEmpty(WEB_API.chatRoom(room), { method: "DELETE" });
}

export function fetchLog(before: number | undefined, signal?: AbortSignal): Promise<AuditLog> {
  return webJson(withQuery(WEB_API.moderationAudit, { before }), isAuditLog, {
    signal,
  });
}
