CREATE TABLE `blog_stops` (
	`blog_id` text NOT NULL,
	`ord` integer NOT NULL,
	`day` integer NOT NULL,
	`provider` text NOT NULL,
	`provider_id` text NOT NULL,
	`name` text NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`kind` text,
	`on_site` integer DEFAULT false NOT NULL,
	PRIMARY KEY(`blog_id`, `ord`),
	FOREIGN KEY (`blog_id`) REFERENCES `blogs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `blog_stops_place` ON `blog_stops` (`provider`,`provider_id`);--> statement-breakpoint
CREATE TABLE `blogs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`title` text NOT NULL,
	`cover_photo_id` text,
	`trip_summary` text NOT NULL,
	`doc` text NOT NULL,
	`generated_at` integer,
	`storage_state` text NOT NULL,
	`public_location` text,
	`public_heading` integer,
	`public_time` text,
	`public_device` integer,
	`public_size` text,
	`published_at` integer,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	`pub_visible` integer DEFAULT false NOT NULL,
	`pub_min_lat` real,
	`pub_min_lng` real,
	`pub_max_lat` real,
	`pub_max_lng` real,
	`pub_published_at` integer,
	`server_seq` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `blogs_owner_seq` ON `blogs` (`owner_id`,`server_seq`);--> statement-breakpoint
CREATE INDEX `blogs_public_published` ON `blogs` (`pub_visible`,`pub_published_at`);--> statement-breakpoint
CREATE INDEX `blogs_public_box` ON `blogs` (`pub_visible`,`pub_min_lat`,`pub_max_lat`);--> statement-breakpoint
CREATE INDEX `blogs_owner_public` ON `blogs` (`owner_id`,`pub_visible`,`pub_published_at`);--> statement-breakpoint
CREATE TABLE `comments` (
	`id` text PRIMARY KEY NOT NULL,
	`blog_id` text NOT NULL,
	`author_id` text NOT NULL,
	`body` text NOT NULL,
	`created_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`blog_id`) REFERENCES `blogs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `comments_blog_created` ON `comments` (`blog_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `comments_author` ON `comments` (`author_id`);--> statement-breakpoint
CREATE TABLE `favorites` (
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`target` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `kind`, `target`),
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `favorites_target` ON `favorites` (`kind`,`target`);--> statement-breakpoint
CREATE INDEX `favorites_user_created` ON `favorites` (`user_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `follows` (
	`follower_id` text NOT NULL,
	`followee_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`follower_id`, `followee_id`),
	FOREIGN KEY (`follower_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`followee_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `follows_followee` ON `follows` (`followee_id`);--> statement-breakpoint
CREATE TABLE `places` (
	`provider` text NOT NULL,
	`provider_id` text NOT NULL,
	`names` text NOT NULL,
	`lat` real NOT NULL,
	`lng` real NOT NULL,
	`kind` text,
	`subtitle` text,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`provider`, `provider_id`)
);
--> statement-breakpoint
CREATE INDEX `places_lat_lng` ON `places` (`lat`,`lng`);