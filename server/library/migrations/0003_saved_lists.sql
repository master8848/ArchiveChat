CREATE TABLE `saved_lists` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`pinned` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `saved_list_items` (
	`id` text PRIMARY KEY NOT NULL,
	`list_id` text NOT NULL,
	`kind` text NOT NULL,
	`chat_id` text NOT NULL,
	`message_id` text,
	`label` text NOT NULL,
	`added_at` text NOT NULL,
	FOREIGN KEY (`list_id`) REFERENCES `saved_lists`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `saved_list_items_list_idx` ON `saved_list_items` (`list_id`);
--> statement-breakpoint
CREATE TABLE `smart_lists` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`pinned` integer DEFAULT 0 NOT NULL,
	`tokens_json` text DEFAULT '[]' NOT NULL,
	`free_text` text DEFAULT '' NOT NULL,
	`include_cold` integer DEFAULT 0 NOT NULL,
	`tag_match_mode` text DEFAULT 'all' NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
