INSERT INTO `waitlist_entry` (
	`id`,
	`email`,
	`status`,
	`locale`,
	`createdAt`,
	`updatedAt`,
	`invitedAt`,
	`acceptedAt`,
	`rejectedAt`,
	`actedByUserId`
)
SELECT
	'invitation-' || `latest`.`id`,
	`latest`.`email`,
	CASE
		WHEN `latest`.`usedAt` IS NOT NULL THEN 'accepted'
		WHEN `latest`.`revokedAt` IS NOT NULL THEN 'waiting'
		ELSE 'invited'
	END,
	`latest`.`locale`,
	`latest`.`createdAt`,
	`latest`.`createdAt`,
	CASE WHEN `latest`.`revokedAt` IS NULL THEN `latest`.`createdAt` ELSE NULL END,
	`latest`.`usedAt`,
	NULL,
	`latest`.`invitedByUserId`
FROM `access_invitation` AS `latest`
WHERE `latest`.`waitlistEntryId` IS NULL
	AND NOT EXISTS (
		SELECT 1
		FROM `waitlist_entry`
		WHERE `waitlist_entry`.`email` = `latest`.`email`
	)
	AND NOT EXISTS (
		SELECT 1
		FROM `access_invitation` AS `newer`
		WHERE `newer`.`waitlistEntryId` IS NULL
			AND `newer`.`email` = `latest`.`email`
			AND (
				`newer`.`createdAt` > `latest`.`createdAt`
				OR (
					`newer`.`createdAt` = `latest`.`createdAt`
					AND `newer`.`id` > `latest`.`id`
				)
			)
	);
--> statement-breakpoint
UPDATE `waitlist_entry`
SET
	`status` = 'accepted',
	`updatedAt` = (unixepoch() * 1000),
	`invitedAt` = (
		SELECT `redeemed`.`createdAt`
		FROM `access_invitation` AS `redeemed`
		WHERE `redeemed`.`waitlistEntryId` IS NULL
			AND `redeemed`.`email` = `waitlist_entry`.`email`
			AND `redeemed`.`usedAt` IS NOT NULL
		ORDER BY `redeemed`.`usedAt` DESC, `redeemed`.`createdAt` DESC, `redeemed`.`id` DESC
		LIMIT 1
	),
	`acceptedAt` = (
		SELECT `redeemed`.`usedAt`
		FROM `access_invitation` AS `redeemed`
		WHERE `redeemed`.`waitlistEntryId` IS NULL
			AND `redeemed`.`email` = `waitlist_entry`.`email`
			AND `redeemed`.`usedAt` IS NOT NULL
		ORDER BY `redeemed`.`usedAt` DESC, `redeemed`.`createdAt` DESC, `redeemed`.`id` DESC
		LIMIT 1
	),
	`rejectedAt` = NULL,
	`actedByUserId` = (
		SELECT `redeemed`.`invitedByUserId`
		FROM `access_invitation` AS `redeemed`
		WHERE `redeemed`.`waitlistEntryId` IS NULL
			AND `redeemed`.`email` = `waitlist_entry`.`email`
			AND `redeemed`.`usedAt` IS NOT NULL
		ORDER BY `redeemed`.`usedAt` DESC, `redeemed`.`createdAt` DESC, `redeemed`.`id` DESC
		LIMIT 1
	)
WHERE `status` <> 'accepted'
	AND EXISTS (
		SELECT 1
		FROM `access_invitation` AS `redeemed`
		WHERE `redeemed`.`waitlistEntryId` IS NULL
			AND `redeemed`.`email` = `waitlist_entry`.`email`
			AND `redeemed`.`usedAt` IS NOT NULL
	);
--> statement-breakpoint
UPDATE `waitlist_entry`
SET
	`status` = 'invited',
	`updatedAt` = (unixepoch() * 1000),
	`invitedAt` = (
		SELECT `active`.`createdAt`
		FROM `access_invitation` AS `active`
		WHERE `active`.`waitlistEntryId` IS NULL
			AND `active`.`email` = `waitlist_entry`.`email`
			AND `active`.`usedAt` IS NULL
			AND `active`.`revokedAt` IS NULL
		ORDER BY `active`.`createdAt` DESC, `active`.`id` DESC
		LIMIT 1
	),
	`acceptedAt` = NULL,
	`rejectedAt` = NULL,
	`actedByUserId` = (
		SELECT `active`.`invitedByUserId`
		FROM `access_invitation` AS `active`
		WHERE `active`.`waitlistEntryId` IS NULL
			AND `active`.`email` = `waitlist_entry`.`email`
			AND `active`.`usedAt` IS NULL
			AND `active`.`revokedAt` IS NULL
		ORDER BY `active`.`createdAt` DESC, `active`.`id` DESC
		LIMIT 1
	)
WHERE `status` <> 'accepted'
	AND EXISTS (
		SELECT 1
		FROM `access_invitation` AS `active`
		WHERE `active`.`waitlistEntryId` IS NULL
			AND `active`.`email` = `waitlist_entry`.`email`
			AND `active`.`usedAt` IS NULL
			AND `active`.`revokedAt` IS NULL
	);
--> statement-breakpoint
UPDATE `access_invitation`
SET `waitlistEntryId` = (
	SELECT `waitlist_entry`.`id`
	FROM `waitlist_entry`
	WHERE `waitlist_entry`.`email` = `access_invitation`.`email`
)
WHERE `waitlistEntryId` IS NULL
	AND EXISTS (
		SELECT 1
		FROM `waitlist_entry`
		WHERE `waitlist_entry`.`email` = `access_invitation`.`email`
	);
