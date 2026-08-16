ALTER TABLE `access_invitation` ADD `locale` text DEFAULT 'en' NOT NULL CONSTRAINT "access_invitation_locale_check" CHECK(`locale` in ('en', 'fr'));--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `locale` text DEFAULT 'en' NOT NULL CONSTRAINT "waitlist_entry_locale_check" CHECK(`locale` in ('en', 'fr'));--> statement-breakpoint
ALTER TABLE `user` ADD `locale` text DEFAULT 'en' NOT NULL CONSTRAINT "user_locale_check" CHECK(`locale` in ('en', 'fr'));
