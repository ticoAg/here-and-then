CREATE TABLE `blogs` (
	`id` text PRIMARY KEY NOT NULL,
	`trip_id` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`cover_photo_id` text,
	`trip_summary` text,
	`doc` text NOT NULL,
	`generated_at` integer,
	`storage_state` text DEFAULT 'localOnly' NOT NULL,
	`public_location` text,
	`public_heading` integer,
	`public_time` text,
	`public_device` integer,
	`public_size` text,
	`published_at` integer,
	`cloud_synced_at` integer,
	`owner_id` text,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `blogs_trip` ON `blogs` (`trip_id`,`updated_at`);--> statement-breakpoint
CREATE INDEX `blogs_updated` ON `blogs` (`updated_at`);