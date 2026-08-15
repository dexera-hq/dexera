CREATE TABLE `access_audit_event` (
	`id` text PRIMARY KEY NOT NULL,
	`actorUserId` text,
	`targetUserId` text,
	`targetEmail` text NOT NULL,
	`action` text NOT NULL,
	`role` text,
	`metadata` text,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`actorUserId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`targetUserId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `access_audit_target_idx` ON `access_audit_event` (`targetEmail`,`createdAt`);--> statement-breakpoint
CREATE TABLE `access_invitation` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`tokenHash` text NOT NULL,
	`role` text DEFAULT 'member' NOT NULL,
	`waitlistEntryId` text,
	`invitedByUserId` text NOT NULL,
	`expiresAt` integer NOT NULL,
	`usedAt` integer,
	`revokedAt` integer,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`waitlistEntryId`) REFERENCES `waitlist_entry`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`invitedByUserId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `access_invitation_token_hash_unique` ON `access_invitation` (`tokenHash`);--> statement-breakpoint
CREATE INDEX `access_invitation_email_idx` ON `access_invitation` (`email`);--> statement-breakpoint
CREATE TABLE `waitlist_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`invitedAt` integer,
	`acceptedAt` integer,
	`rejectedAt` integer,
	`actedByUserId` text,
	FOREIGN KEY (`actedByUserId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `waitlist_entry_email_unique` ON `waitlist_entry` (`email`);--> statement-breakpoint
CREATE INDEX `waitlist_entry_status_created_idx` ON `waitlist_entry` (`status`,`createdAt`);