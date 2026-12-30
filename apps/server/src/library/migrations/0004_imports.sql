CREATE TABLE `imports` (
	`id` text PRIMARY KEY NOT NULL,
	`source_id` text,
	`vendor` text NOT NULL,
	`mode` text NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`started_at` text,
	`completed_at` text,
	`job_id` text,
	`pack_id` text,
	`total_count` integer DEFAULT 0 NOT NULL,
	`imported_count` integer DEFAULT 0 NOT NULL,
	`failed_count` integer DEFAULT 0 NOT NULL,
	`skipped_count` integer DEFAULT 0 NOT NULL,
	`attempt_count` integer DEFAULT 1 NOT NULL,
	`options_json` text DEFAULT '{}' NOT NULL,
	`error_json` text,
	`result_json` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `imports_status_idx` ON `imports` (`status`);--> statement-breakpoint
CREATE INDEX `imports_pack_id_idx` ON `imports` (`pack_id`);--> statement-breakpoint
ALTER TABLE `packs` ADD `import_id` text;--> statement-breakpoint
CREATE INDEX `packs_import_id_idx` ON `packs` (`import_id`);--> statement-breakpoint
ALTER TABLE `sessions` ADD `import_id` text;--> statement-breakpoint
CREATE INDEX `sessions_import_id_idx` ON `sessions` (`import_id`);
