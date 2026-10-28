CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `scan_runs` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`trigger` text NOT NULL,
	`status` text NOT NULL,
	`started_at` integer NOT NULL,
	`finished_at` integer NOT NULL,
	`added_count` integer DEFAULT 0 NOT NULL,
	`removed_count` integer DEFAULT 0 NOT NULL,
	`changed_count` integer DEFAULT 0 NOT NULL,
	`error` text
);
--> statement-breakpoint
CREATE INDEX `scan_runs_finished` ON `scan_runs` (`finished_at`);--> statement-breakpoint
ALTER TABLE `photo_records` ADD `fingerprint` text;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `corrected_place_name` text;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `heading_reviewed` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `photo_records_source_status` ON `photo_records` (`data_source_id`,`source_status`);--> statement-breakpoint
ALTER TABLE `sources` ADD `grant_ref` text;--> statement-breakpoint
ALTER TABLE `sources` ADD `display_path` text;--> statement-breakpoint
ALTER TABLE `sources` ADD `access_state` text DEFAULT 'ok' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `sources_grant_ref` ON `sources` (`grant_ref`);