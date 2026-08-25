import { type APIRequestContext, request as playwrightRequest } from "@playwright/test";
import { z } from "zod";

import { executeD1, sql } from "./d1";
import { apiOrigin, webOrigin } from "./environment";
import type { FixtureRegistry } from "./fixture-registry";
import {
  type AccessRole,
  type AccessStatus,
  type Locale,
  testPassword,
  type UserFixture,
} from "./record-types";
import type { WaitlistRecords } from "./waitlist-records";

type StorageState = Awaited<ReturnType<APIRequestContext["storageState"]>>;

export class UserRecords {
  constructor(
    private readonly request: APIRequestContext,
    private readonly registry: FixtureRegistry,
    private readonly waitlist: WaitlistRecords,
  ) {}

  private clientIp() {
    return `2001:db8:${this.registry.namespace.slice(0, 4)}:${this.registry.namespace.slice(4)}::`;
  }

  async create({
    email = this.registry.email("user"),
    locale = "en",
    name = "E2E User",
    role = "member",
    status = "active",
  }: {
    email?: string;
    locale?: Locale;
    name?: string;
    role?: AccessRole;
    status?: AccessStatus;
  } = {}): Promise<UserFixture> {
    const invitation = await this.waitlist.createInvitation({ email, locale });
    const response = await this.request.post(`${apiOrigin}/api/auth/sign-up/email`, {
      headers: {
        "cf-connecting-ip": this.clientIp(),
        origin: webOrigin,
        "x-dexera-invite-token": invitation.token,
        "x-turnstile-token": "e2e-turnstile-token",
      },
      data: {
        callbackURL: `${webOrigin}/${locale}/verify-email`,
        email,
        locale,
        name,
        password: testPassword,
      },
    });
    if (!response.ok()) {
      throw new Error(`Could not create E2E user (${response.status()}): ${await response.text()}`);
    }
    const rows = await executeD1(`SELECT id FROM user WHERE email = ${sql(email)}`);
    const id = rows[0]?.id;
    const parsedId = z.string().safeParse(id);
    if (!parsedId.success) throw new Error("Created E2E user was not persisted");
    this.registry.trackEmail(email);
    this.registry.trackUser(parsedId.data);
    if (role !== "member" || status !== "active") {
      await executeD1(
        `UPDATE user SET role = ${sql(role)}, accessStatus = ${sql(status)} WHERE id = ${sql(parsedId.data)}`,
      );
    }
    return { id: parsedId.data, email, name, password: testPassword, role, status };
  }

  async signIn(user: Pick<UserFixture, "email" | "password">): Promise<StorageState> {
    const context = await playwrightRequest.newContext({
      baseURL: apiOrigin,
      extraHTTPHeaders: { "cf-connecting-ip": this.clientIp(), origin: webOrigin },
    });
    try {
      const response = await context.post("/api/auth/sign-in/email", {
        data: {
          callbackURL: `${webOrigin}/en/verify-email`,
          email: user.email,
          password: user.password,
          rememberMe: true,
        },
      });
      if (!response.ok()) {
        throw new Error(
          `Could not create E2E session (${response.status()}): ${await response.text()}`,
        );
      }
      return await context.storageState();
    } finally {
      await context.dispose();
    }
  }

  async updateAccess(id: string, status: AccessStatus) {
    await executeD1(
      `UPDATE user SET accessStatus = ${sql(status)}, updatedAt = ${Date.now()} WHERE id = ${sql(id)}`,
    );
  }
}
