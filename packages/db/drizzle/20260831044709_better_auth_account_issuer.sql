PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_account` (
	`id` text PRIMARY KEY NOT NULL,
	`issuer` text NOT NULL,
	`accountId` text NOT NULL,
	`providerId` text NOT NULL,
	`userId` text NOT NULL,
	`accessToken` text,
	`refreshToken` text,
	`idToken` text,
	`accessTokenExpiresAt` integer,
	`refreshTokenExpiresAt` integer,
	`scope` text,
	`password` text,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_account`(
	`id`,
	`issuer`,
	`accountId`,
	`providerId`,
	`userId`,
	`accessToken`,
	`refreshToken`,
	`idToken`,
	`accessTokenExpiresAt`,
	`refreshTokenExpiresAt`,
	`scope`,
	`password`,
	`createdAt`,
	`updatedAt`
)
SELECT
	`id`,
	CASE `providerId`
		WHEN 'credential' THEN 'local:credential'
		WHEN 'google' THEN 'https://accounts.google.com'
	END,
	`accountId`,
	`providerId`,
	`userId`,
	`accessToken`,
	`refreshToken`,
	`idToken`,
	`accessTokenExpiresAt`,
	`refreshTokenExpiresAt`,
	`scope`,
	`password`,
	`createdAt`,
	`updatedAt`
FROM `account`;--> statement-breakpoint
DROP TABLE `account`;--> statement-breakpoint
ALTER TABLE `__new_account` RENAME TO `account`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `account_user_idx` ON `account` (`userId`);--> statement-breakpoint
CREATE UNIQUE INDEX `account_issuer_account_unique` ON `account` (`issuer`,`accountId`);
