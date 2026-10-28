CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`trip_id` text NOT NULL,
	`poi_id` text,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`center_lat` real,
	`center_lng` real,
	`owner_id` text,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`poi_id`) REFERENCES `pois`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `events_trip_start` ON `events` (`trip_id`,`start_at`);--> statement-breakpoint
CREATE TABLE `notes` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`body` text,
	`media_ref` text,
	`check_in` integer DEFAULT false NOT NULL,
	`poi_id` text,
	`trip_id` text,
	`lat` real,
	`lng` real,
	`created_at` integer NOT NULL,
	`owner_id` text,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`poi_id`) REFERENCES `pois`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `notes_trip_created` ON `notes` (`trip_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `photo_records` (
	`id` text PRIMARY KEY NOT NULL,
	`data_source_id` text NOT NULL,
	`source_kind` text NOT NULL,
	`source_id` text NOT NULL,
	`source_status` text DEFAULT 'available' NOT NULL,
	`lat` real,
	`lng` real,
	`heading_deg` real,
	`taken_at` integer,
	`taken_offset_min` integer,
	`make` text,
	`model` text,
	`focal_length_mm` real,
	`width` integer,
	`height` integer,
	`orientation` integer,
	`corrected_lat` real,
	`corrected_lng` real,
	`corrected_heading_deg` real,
	`storage_state` text DEFAULT 'localOnly' NOT NULL,
	`event_id` text,
	`owner_id` text,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`data_source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`event_id`) REFERENCES `events`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `photo_records_source_key` ON `photo_records` (`source_kind`,`source_id`);--> statement-breakpoint
CREATE INDEX `photo_records_taken_at` ON `photo_records` (`taken_at`);--> statement-breakpoint
CREATE INDEX `photo_records_event` ON `photo_records` (`event_id`);--> statement-breakpoint
CREATE TABLE `pois` (
	`id` text PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`provider_id` text NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`type` text,
	`names` text NOT NULL,
	`owner_id` text,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pois_provider_key` ON `pois` (`provider`,`provider_id`);--> statement-breakpoint
CREATE TABLE `sources` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`scan_cursor` text,
	`last_scanned_at` integer,
	`owner_id` text,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE TABLE `trips` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`start_at` integer,
	`end_at` integer,
	`default_visibility` text DEFAULT 'localOnly' NOT NULL,
	`status` text DEFAULT 'created' NOT NULL,
	`owner_id` text,
	`updated_at` integer NOT NULL,
	`deleted_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `trips_one_active` ON `trips` (`status`) WHERE "trips"."status" = 'active' AND "trips"."deleted_at" IS NULL;