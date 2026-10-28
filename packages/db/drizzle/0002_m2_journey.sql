CREATE TABLE `note_photos` (
	`note_id` text NOT NULL,
	`photo_record_id` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`owner_id` text,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	PRIMARY KEY(`note_id`, `photo_record_id`),
	FOREIGN KEY (`note_id`) REFERENCES `notes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`photo_record_id`) REFERENCES `photo_records`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `note_photos_photo` ON `note_photos` (`photo_record_id`);--> statement-breakpoint
CREATE TABLE `track_points` (
	`trip_id` text NOT NULL,
	`t` integer NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`accuracy` real,
	`altitude` real,
	`speed` real,
	PRIMARY KEY(`trip_id`, `t`),
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `trip_suggestions` (
	`id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`start_at` integer NOT NULL,
	`end_at` integer NOT NULL,
	`trip_id` text,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `trip_suggestions_status` ON `trip_suggestions` (`status`);--> statement-breakpoint
ALTER TABLE `events` ADD `order_index` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `day` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `events` ADD `manual` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `events_trip_order` ON `events` (`trip_id`,`order_index`);--> statement-breakpoint
CREATE INDEX `events_poi` ON `events` (`poi_id`);--> statement-breakpoint
ALTER TABLE `notes` ADD `media_thumb_ref` text;--> statement-breakpoint
ALTER TABLE `notes` ADD `duration_ms` integer;--> statement-breakpoint
ALTER TABLE `notes` ADD `transcript` text;--> statement-breakpoint
ALTER TABLE `notes` ADD `transcript_lang` text;--> statement-breakpoint
ALTER TABLE `notes` ADD `on_site` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `notes` ADD `check_in_distance_m` real;--> statement-breakpoint
ALTER TABLE `notes` ADD `poi_source` text;--> statement-breakpoint
ALTER TABLE `notes` ADD `poi_match_pending` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `notes` ADD `location_source` text;--> statement-breakpoint
ALTER TABLE `notes` ADD `location_accuracy_m` real;--> statement-breakpoint
ALTER TABLE `notes` ADD `trip_source` text;--> statement-breakpoint
ALTER TABLE `notes` ADD `excluded_trip_id` text REFERENCES trips(id);--> statement-breakpoint
ALTER TABLE `notes` ADD `event_id` text REFERENCES events(id);--> statement-breakpoint
ALTER TABLE `notes` ADD `storage_state` text DEFAULT 'localOnly' NOT NULL;--> statement-breakpoint
CREATE INDEX `notes_created` ON `notes` (`created_at`);--> statement-breakpoint
CREATE INDEX `notes_poi` ON `notes` (`poi_id`);--> statement-breakpoint
CREATE INDEX `notes_event` ON `notes` (`event_id`);--> statement-breakpoint
CREATE INDEX `notes_poi_pending` ON `notes` (`poi_match_pending`) WHERE "notes"."poi_match_pending" = 1 AND "notes"."deleted_at" IS NULL;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `trip_id` text REFERENCES trips(id);--> statement-breakpoint
ALTER TABLE `photo_records` ADD `trip_source` text;--> statement-breakpoint
ALTER TABLE `photo_records` ADD `excluded_trip_id` text REFERENCES trips(id);--> statement-breakpoint
ALTER TABLE `photo_records` ADD `poi_id` text REFERENCES pois(id);--> statement-breakpoint
ALTER TABLE `photo_records` ADD `poi_source` text;--> statement-breakpoint
CREATE INDEX `photo_records_trip` ON `photo_records` (`trip_id`,`taken_at`);--> statement-breakpoint
CREATE INDEX `photo_records_poi` ON `photo_records` (`poi_id`);--> statement-breakpoint
ALTER TABLE `pois` ADD `subtitle` text;--> statement-breakpoint
ALTER TABLE `pois` ADD `search_text` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `pois` ADD `search_pinyin` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `pois` ADD `search_initials` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `pois` ADD `search_kana` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `pois` ADD `search_romaji` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `pois` ADD `cached_at` integer;--> statement-breakpoint
ALTER TABLE `pois` ADD `last_used_at` integer;--> statement-breakpoint
CREATE INDEX `pois_lat_lng` ON `pois` (`lat`,`lng`);--> statement-breakpoint
CREATE INDEX `pois_last_used` ON `pois` (`last_used_at`);--> statement-breakpoint
ALTER TABLE `trips` ADD `auto_add_photos` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `trips` ADD `auto_poi` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `trips` ADD `record_track` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `trips` ADD `planned_places` text;--> statement-breakpoint
CREATE INDEX `trips_start` ON `trips` (`start_at`);