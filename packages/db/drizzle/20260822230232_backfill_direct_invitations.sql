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
