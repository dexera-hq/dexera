PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_access_invitation` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`tokenHash` text NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	`locale` text DEFAULT 'en' NOT NULL,
	`waitlistEntryId` text,
	`invitedByUserId` text NOT NULL,
	`expiresAt` integer NOT NULL,
	`usedAt` integer,
	`revokedAt` integer,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`waitlistEntryId`) REFERENCES `waitlist_entry`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`invitedByUserId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict,
	CONSTRAINT "access_invitation_locale_check" CHECK("__new_access_invitation"."locale" in ('en', 'fr'))
);
--> statement-breakpoint
INSERT INTO `__new_access_invitation`("id", "email", "tokenHash", "role", "locale", "waitlistEntryId", "invitedByUserId", "expiresAt", "usedAt", "revokedAt", "createdAt") SELECT "id", "email", "tokenHash", "role", 'en', "waitlistEntryId", "invitedByUserId", "expiresAt", "usedAt", "revokedAt", "createdAt" FROM `access_invitation`;--> statement-breakpoint
DROP TABLE `access_invitation`;--> statement-breakpoint
ALTER TABLE `__new_access_invitation` RENAME TO `access_invitation`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `access_invitation_token_hash_unique` ON `access_invitation` (`tokenHash`);--> statement-breakpoint
CREATE INDEX `access_invitation_email_idx` ON `access_invitation` (`email`);--> statement-breakpoint
CREATE TABLE `__new_waitlist_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`locale` text DEFAULT 'en' NOT NULL,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`invitedAt` integer,
	`acceptedAt` integer,
	`rejectedAt` integer,
	`actedByUserId` text,
	FOREIGN KEY (`actedByUserId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "waitlist_entry_locale_check" CHECK("__new_waitlist_entry"."locale" in ('en', 'fr'))
);
--> statement-breakpoint
INSERT INTO `__new_waitlist_entry`("id", "email", "status", "locale", "createdAt", "updatedAt", "invitedAt", "acceptedAt", "rejectedAt", "actedByUserId") SELECT "id", "email", "status", 'en', "createdAt", "updatedAt", "invitedAt", "acceptedAt", "rejectedAt", "actedByUserId" FROM `waitlist_entry`;--> statement-breakpoint
DROP TABLE `waitlist_entry`;--> statement-breakpoint
ALTER TABLE `__new_waitlist_entry` RENAME TO `waitlist_entry`;--> statement-breakpoint
CREATE UNIQUE INDEX `waitlist_entry_email_unique` ON `waitlist_entry` (`email`);--> statement-breakpoint
CREATE INDEX `waitlist_entry_status_created_idx` ON `waitlist_entry` (`status`,`createdAt`);--> statement-breakpoint
CREATE TABLE `__new_user` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text NOT NULL,
	`emailVerified` integer DEFAULT false NOT NULL,
	`image` text,
	`role` text DEFAULT 'member' NOT NULL,
	`accessStatus` text DEFAULT 'active' NOT NULL,
	`locale` text DEFAULT 'en' NOT NULL,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	CONSTRAINT "user_locale_check" CHECK("__new_user"."locale" in ('en', 'fr'))
);
--> statement-breakpoint
INSERT INTO `__new_user`("id", "name", "email", "emailVerified", "image", "role", "accessStatus", "locale", "createdAt", "updatedAt") SELECT "id", "name", "email", "emailVerified", "image", "role", "accessStatus", 'en', "createdAt", "updatedAt" FROM `user`;--> statement-breakpoint
DROP TABLE `user`;--> statement-breakpoint
ALTER TABLE `__new_user` RENAME TO `user`;--> statement-breakpoint
CREATE UNIQUE INDEX `user_email_unique` ON `user` (`email`);--> statement-breakpoint
CREATE INDEX `user_role_idx` ON `user` (`role`);
