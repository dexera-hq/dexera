import { env } from "cloudflare:workers";
import { beforeAll, describe, expect, it } from "vitest";

const constraintAdminId = `constraint-admin-${crypto.randomUUID()}`;

beforeAll(async () => {
  await env.DB.prepare(
    "INSERT INTO user (id, name, email, role, accessStatus, locale) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(
      constraintAdminId,
      "Constraint Admin",
      `${constraintAdminId}@example.com`,
      "admin",
      "active",
      "en",
    )
    .run();
});

describe("database domain constraints", () => {
  it.each([
    {
      name: "user_role_check",
      statement: "INSERT INTO user (id, name, email, role) VALUES (?, 'Invalid Role', ?, 'tester')",
      bindings: () => {
        const id = crypto.randomUUID();
        return [id, `${id}@example.com`];
      },
    },
    {
      name: "user_access_status_check",
      statement:
        "INSERT INTO user (id, name, email, accessStatus) VALUES (?, 'Invalid Access', ?, 'paused')",
      bindings: () => {
        const id = crypto.randomUUID();
        return [id, `${id}@example.com`];
      },
    },
    {
      name: "user_locale_check",
      statement: "INSERT INTO user (id, name, email, locale) VALUES (?, 'Invalid Locale', ?, 'de')",
      bindings: () => {
        const id = crypto.randomUUID();
        return [id, `${id}@example.com`];
      },
    },
    {
      name: "waitlist_entry_status_check",
      statement: "INSERT INTO waitlist_entry (id, email, status) VALUES (?, ?, 'pending')",
      bindings: () => {
        const id = crypto.randomUUID();
        return [id, `${id}@example.com`];
      },
    },
    {
      name: "waitlist_entry_locale_check",
      statement: "INSERT INTO waitlist_entry (id, email, locale) VALUES (?, ?, 'de')",
      bindings: () => {
        const id = crypto.randomUUID();
        return [id, `${id}@example.com`];
      },
    },
    {
      name: "waitlist_entry_source_check",
      statement: "INSERT INTO waitlist_entry (id, email, source) VALUES (?, ?, 'referral')",
      bindings: () => {
        const id = crypto.randomUUID();
        return [id, `${id}@example.com`];
      },
    },
    {
      name: "access_invitation_role_check",
      statement:
        "INSERT INTO access_invitation (id, email, tokenHash, role, invitedByUserId, expiresAt) VALUES (?, ?, ?, 'tester', ?, ?)",
      bindings: () => {
        const id = crypto.randomUUID();
        return [id, `${id}@example.com`, `token-${id}`, constraintAdminId, Date.now() + 60_000];
      },
    },
    {
      name: "access_invitation_locale_check",
      statement:
        "INSERT INTO access_invitation (id, email, tokenHash, locale, invitedByUserId, expiresAt) VALUES (?, ?, ?, 'de', ?, ?)",
      bindings: () => {
        const id = crypto.randomUUID();
        return [id, `${id}@example.com`, `token-${id}`, constraintAdminId, Date.now() + 60_000];
      },
    },
    {
      name: "access_audit_event_action_check",
      statement:
        "INSERT INTO access_audit_event (id, targetEmail, action) VALUES (?, ?, 'unknown')",
      bindings: () => {
        const id = crypto.randomUUID();
        return [id, `${id}@example.com`];
      },
    },
    {
      name: "access_audit_event_role_check",
      statement:
        "INSERT INTO access_audit_event (id, targetEmail, action, role) VALUES (?, ?, 'user.registered', 'tester')",
      bindings: () => {
        const id = crypto.randomUUID();
        return [id, `${id}@example.com`];
      },
    },
  ])("rejects values outside $name", async ({ name, statement, bindings }) => {
    await expect(
      env.DB.prepare(statement)
        .bind(...bindings())
        .run(),
    ).rejects.toThrow(name);
  });
});
