CREATE TABLE `privacy_zones` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'other' NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`radius_m` real NOT NULL,
	`owner_id` text,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE INDEX `privacy_zones_updated` ON `privacy_zones` (`updated_at`);--> statement-breakpoint
ALTER TABLE `photo_records` ADD `replica_state` text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `replica_quality` text;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `replica_bytes` integer;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `replica_error` text;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `replica_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `public_location` text;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `public_heading` integer;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `public_time` text;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `public_device` integer;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `public_size` text;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `published_at` integer;--> statement-breakpoint
CREATE INDEX `photo_records_storage_state` ON `photo_records` (`storage_state`);--> statement-breakpoint
CREATE INDEX `photo_records_updated` ON `photo_records` (`updated_at`);--> statement-breakpoint
CREATE INDEX `photo_records_replica_queue` ON `photo_records` (`replica_state`,`updated_at`) WHERE "photo_records"."replica_state" NOT IN ('none', 'uploaded');