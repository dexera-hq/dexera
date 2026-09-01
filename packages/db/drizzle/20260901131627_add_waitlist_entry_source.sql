PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_waitlist_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`source` text DEFAULT 'public_waitlist' NOT NULL,
	`locale` text DEFAULT 'en' NOT NULL,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`invitedAt` integer,
	`acceptedAt` integer,
	`rejectedAt` integer,
	`actedByUserId` text,
	FOREIGN KEY (`actedByUserId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "waitlist_entry_status_check" CHECK("__new_waitlist_entry"."status" in ('waiting', 'invited', 'accepted', 'rejected')),
	CONSTRAINT "waitlist_entry_source_check" CHECK("__new_waitlist_entry"."source" in ('public_waitlist', 'direct_invitation')),
	CONSTRAINT "waitlist_entry_locale_check" CHECK("__new_waitlist_entry"."locale" in ('en', 'fr'))
);
--> statement-breakpoint
INSERT INTO `__new_waitlist_entry`("id", "email", "status", "source", "locale", "createdAt", "updatedAt", "invitedAt", "acceptedAt", "rejectedAt", "actedByUserId") SELECT "id", "email", "status", 'public_waitlist', "locale", "createdAt", "updatedAt", "invitedAt", "acceptedAt", "rejectedAt", "actedByUserId" FROM `waitlist_entry`;--> statement-breakpoint
DROP TABLE `waitlist_entry`;--> statement-breakpoint
ALTER TABLE `__new_waitlist_entry` RENAME TO `waitlist_entry`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `waitlist_entry_email_unique` ON `waitlist_entry` (`email`);--> statement-breakpoint
CREATE INDEX `waitlist_entry_status_created_idx` ON `waitlist_entry` (`status`,`createdAt`);--> statement-breakpoint
UPDATE `waitlist_entry`
SET `source` = 'direct_invitation'
WHERE EXISTS (
	SELECT 1
	FROM `access_audit_event`
	WHERE `access_audit_event`.`targetEmail` = `waitlist_entry`.`email`
		AND `access_audit_event`.`action` = 'invitation.created'
);
