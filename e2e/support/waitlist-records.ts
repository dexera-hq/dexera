import { createHash, randomBytes, randomUUID } from "node:crypto";

import { executeD1, sql } from "./d1";
import type { FixtureRegistry } from "./fixture-registry";
import type { Locale, WaitlistFixture, WaitlistStatus } from "./record-types";

export class WaitlistRecords {
  #inviterId: string | null = null;

  constructor(private readonly registry: FixtureRegistry) {}

  async createEntry({
    email = this.registry.email("waitlist"),
    locale = "en",
    status = "waiting",
  }: {
    email?: string;
    locale?: Locale;
    status?: WaitlistStatus;
  } = {}): Promise<WaitlistFixture> {
    const id = randomUUID();
    const now = Date.now();
    await executeD1(
      `INSERT INTO waitlist_entry (id, email, status, locale, createdAt, updatedAt, invitedAt, acceptedAt, rejectedAt) VALUES (${sql(id)}, ${sql(email)}, ${sql(status)}, ${sql(locale)}, ${now}, ${now}, ${status === "invited" ? now : "NULL"}, ${status === "accepted" ? now : "NULL"}, ${status === "rejected" ? now : "NULL"})`,
    );
    this.registry.trackEmail(email);
    this.registry.trackWaitlistEntry(id);
    return { id, email, locale, status };
  }

  async createInvitation({
    email = this.registry.email("invited"),
    locale = "en",
  }: { email?: string; locale?: Locale } = {}) {
    const inviterId = await this.#ensureInviter();
    const entry = await this.createEntry({ email, locale, status: "invited" });
    const id = randomUUID();
    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const now = Date.now();
    await executeD1(
      `INSERT INTO access_invitation (id, email, tokenHash, role, locale, waitlistEntryId, invitedByUserId, expiresAt, createdAt) VALUES (${sql(id)}, ${sql(email)}, ${sql(tokenHash)}, 'member', ${sql(locale)}, ${sql(entry.id)}, ${sql(inviterId)}, ${now + 60 * 60 * 1000}, ${now})`,
    );
    this.registry.trackInvitation(id);
    return { id, token, email, locale, waitlistEntryId: entry.id };
  }

  async status(id: string) {
    const rows = await executeD1(`SELECT status FROM waitlist_entry WHERE id = ${sql(id)} LIMIT 1`);
    return rows[0]?.status;
  }

  async find(email: string) {
    const rows = await executeD1(
      `SELECT id, email, status, locale FROM waitlist_entry WHERE email = ${sql(email)} LIMIT 1`,
    );
    return rows[0] ?? null;
  }

  async #ensureInviter() {
    if (this.#inviterId) return this.#inviterId;
    const id = randomUUID();
    const email = this.registry.email("inviter");
    await executeD1(
      `INSERT INTO user (id, name, email, emailVerified, role, accessStatus, locale) VALUES (${sql(id)}, 'E2E Inviter', ${sql(email)}, 1, 'admin', 'active', 'en')`,
    );
    this.#inviterId = id;
    this.registry.trackUser(id);
    return id;
  }
}
