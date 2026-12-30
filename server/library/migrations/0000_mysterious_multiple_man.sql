CREATE TABLE `assets` (
	`sha256` text PRIMARY KEY NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`ext` text NOT NULL,
	`name` text,
	`storage_path` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`pack_id` text NOT NULL,
	`session_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer,
	`data_json` text NOT NULL,
	`vendor_meta_json` text,
	FOREIGN KEY (`pack_id`) REFERENCES `packs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `events_pack_id_idx` ON `events` (`pack_id`);--> statement-breakpoint
CREATE INDEX `events_session_id_idx` ON `events` (`session_id`);--> statement-breakpoint
CREATE TABLE `messages` (
	`id` text PRIMARY KEY NOT NULL,
	`pack_id` text NOT NULL,
	`session_id` text NOT NULL,
	`parent_id` text,
	`ordinal` integer NOT NULL,
	`role` text,
	`kind` text NOT NULL,
	`model_id` text,
	`provider_id` text,
	`agent` text,
	`usage_json` text,
	`created_at` integer,
	`updated_at` integer,
	`vendor_meta_json` text,
	FOREIGN KEY (`pack_id`) REFERENCES `packs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `messages_pack_id_idx` ON `messages` (`pack_id`);--> statement-breakpoint
CREATE INDEX `messages_session_id_idx` ON `messages` (`session_id`);--> statement-breakpoint
CREATE INDEX `messages_parent_id_idx` ON `messages` (`parent_id`);--> statement-breakpoint
CREATE TABLE `packs` (
	`id` text PRIMARY KEY NOT NULL,
	`hash` text NOT NULL,
	`filename` text NOT NULL,
	`profile` text NOT NULL,
	`container` text NOT NULL,
	`format_version` integer NOT NULL,
	`schema_version` integer NOT NULL,
	`scope` text NOT NULL,
	`vendors_json` text NOT NULL,
	`project_count` integer DEFAULT 0 NOT NULL,
	`session_count` integer DEFAULT 0 NOT NULL,
	`message_count` integer DEFAULT 0 NOT NULL,
	`event_count` integer DEFAULT 0 NOT NULL,
	`asset_count` integer DEFAULT 0 NOT NULL,
	`byte_size` integer DEFAULT 0 NOT NULL,
	`imported_at` text NOT NULL,
	`source_meta_json` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `packs_hash_unique` ON `packs` (`hash`);--> statement-breakpoint
CREATE TABLE `parts` (
	`id` text PRIMARY KEY NOT NULL,
	`pack_id` text NOT NULL,
	`message_id` text NOT NULL,
	`session_id` text NOT NULL,
	`ordinal` integer NOT NULL,
	`type` text NOT NULL,
	`text_content` text,
	`tool_call_id` text,
	`tool_name` text,
	`asset_sha256` text,
	`data_json` text NOT NULL,
	FOREIGN KEY (`pack_id`) REFERENCES `packs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`message_id`) REFERENCES `messages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `parts_pack_id_idx` ON `parts` (`pack_id`);--> statement-breakpoint
CREATE INDEX `parts_message_id_idx` ON `parts` (`message_id`);--> statement-breakpoint
CREATE INDEX `parts_session_id_idx` ON `parts` (`session_id`);--> statement-breakpoint
CREATE INDEX `parts_asset_sha256_idx` ON `parts` (`asset_sha256`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`pack_id` text NOT NULL,
	`vendor_project_id` text NOT NULL,
	`name` text NOT NULL,
	`worktree` text NOT NULL,
	`icon_color` text,
	`created_at` integer,
	`updated_at` integer,
	`vendor_meta_json` text,
	FOREIGN KEY (`pack_id`) REFERENCES `packs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `projects_pack_id_idx` ON `projects` (`pack_id`);--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`pack_id` text NOT NULL,
	`project_id` text,
	`parent_id` text,
	`parent_call_id` text,
	`relation` text,
	`title` text,
	`summary` text,
	`directory` text,
	`status` text,
	`vendor` text NOT NULL,
	`source_path` text,
	`created_at` integer,
	`updated_at` integer,
	`vendor_meta_json` text,
	FOREIGN KEY (`pack_id`) REFERENCES `packs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `sessions_pack_id_idx` ON `sessions` (`pack_id`);--> statement-breakpoint
CREATE INDEX `sessions_project_id_idx` ON `sessions` (`project_id`);--> statement-breakpoint
CREATE INDEX `sessions_parent_id_idx` ON `sessions` (`parent_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`updated_at` text NOT NULL
);
