CREATE TABLE `archive_marks` (
	`kind` text NOT NULL,
	`ref` text NOT NULL,
	`created_at` text NOT NULL,
	PRIMARY KEY(`kind`, `ref`)
);
--> statement-breakpoint
CREATE TABLE `session_stats` (
	`session_id` text PRIMARY KEY NOT NULL,
	`captured_at` text NOT NULL,
	`prompt_count` integer DEFAULT 0 NOT NULL,
	`user_message_count` integer DEFAULT 0 NOT NULL,
	`assistant_message_count` integer DEFAULT 0 NOT NULL,
	`message_count` integer DEFAULT 0 NOT NULL,
	`total_words` integer DEFAULT 0 NOT NULL,
	`estimated_tokens` integer DEFAULT 0 NOT NULL,
	`thinking_words` integer DEFAULT 0 NOT NULL,
	`thinking_tokens` integer DEFAULT 0 NOT NULL,
	`thinking_events` integer DEFAULT 0 NOT NULL,
	`tool_call_count` integer DEFAULT 0 NOT NULL,
	`tool_call_words` integer DEFAULT 0 NOT NULL,
	`tool_call_tokens` integer DEFAULT 0 NOT NULL,
	`tool_result_words` integer DEFAULT 0 NOT NULL,
	`tool_result_tokens` integer DEFAULT 0 NOT NULL,
	`loop_count` integer DEFAULT 0 NOT NULL,
	`models_json` text DEFAULT '{}' NOT NULL,
	`providers_json` text DEFAULT '{}' NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `session_activity` (
	`session_id` text NOT NULL,
	`day` text NOT NULL,
	`messages` integer DEFAULT 0 NOT NULL,
	`prompts` integer DEFAULT 0 NOT NULL,
	`words` integer DEFAULT 0 NOT NULL,
	`estimated_tokens` integer DEFAULT 0 NOT NULL,
	`thinking_words` integer DEFAULT 0 NOT NULL,
	`thinking_tokens` integer DEFAULT 0 NOT NULL,
	`thinking_events` integer DEFAULT 0 NOT NULL,
	`tool_call_count` integer DEFAULT 0 NOT NULL,
	`tool_call_words` integer DEFAULT 0 NOT NULL,
	`tool_call_tokens` integer DEFAULT 0 NOT NULL,
	`tool_result_words` integer DEFAULT 0 NOT NULL,
	`tool_result_tokens` integer DEFAULT 0 NOT NULL,
	`loop_count` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`session_id`, `day`),
	FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `session_activity_day_idx` ON `session_activity` (`day`);
