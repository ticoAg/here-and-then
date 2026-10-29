CREATE TABLE `received_photos` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL,
	`item_id` text NOT NULL,
	`sender_name` text NOT NULL,
	`received_at` integer NOT NULL,
	`file_path` text NOT NULL,
	`original_name` text,
	`width` integer NOT NULL,
	`height` integer NOT NULL,
	`bytes` integer NOT NULL,
	`mime` text NOT NULL,
	`taken_at` integer,
	`taken_offset_min` integer,
	`lat` real,
	`lng` real,
	`heading_deg` real,
	`saved_to_library_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `received_photos_item` ON `received_photos` (`session_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `received_photos_received` ON `received_photos` (`received_at`);