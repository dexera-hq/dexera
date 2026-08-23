import { randomUUID } from "node:crypto";

import { executeD1, sql } from "./d1";

export class FixtureRegistry {
  readonly namespace = randomUUID().slice(0, 8);
  readonly #emails = new Set<string>();
  readonly #userIds = new Set<string>();
  readonly #waitlistIds = new Set<string>();
  readonly #invitationIds = new Set<string>();

  email(label: string) {
    const email = `e2e-${label}-${this.namespace}@example.com`;
    this.trackEmail(email);
    return email;
  }

  trackEmail(email: string) {
    this.#emails.add(email);
  }

  trackUser(id: string) {
    this.#userIds.add(id);
  }

  trackWaitlistEntry(id: string) {
    this.#waitlistIds.add(id);
  }

  trackInvitation(id: string) {
    this.#invitationIds.add(id);
  }

  async cleanup() {
    const emails = [...this.#emails];
    const userIds = [...this.#userIds];
    const waitlistIds = [...this.#waitlistIds];
    const invitationIds = [...this.#invitationIds];
    if (!emails.length && !userIds.length && !waitlistIds.length && !invitationIds.length) return;

    const emailList = emails.map(sql).join(", ") || "NULL";
    const userList = userIds.map(sql).join(", ") || "NULL";
    const waitlistList = waitlistIds.map(sql).join(", ") || "NULL";
    const invitationList = invitationIds.map(sql).join(", ") || "NULL";
    await executeD1(
      [
        `DELETE FROM access_audit_event WHERE targetEmail IN (${emailList}) OR actorUserId IN (${userList}) OR targetUserId IN (${userList})`,
        `DELETE FROM session WHERE userId IN (${userList})`,
        `DELETE FROM account WHERE userId IN (${userList})`,
        `DELETE FROM verification WHERE identifier IN (${emailList})`,
        `DELETE FROM access_invitation WHERE id IN (${invitationList}) OR email IN (${emailList})`,
        `DELETE FROM waitlist_entry WHERE id IN (${waitlistList}) OR email IN (${emailList})`,
        `DELETE FROM user WHERE id IN (${userList}) OR email IN (${emailList})`,
      ].join("; "),
    );
  }
}
