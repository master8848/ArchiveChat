ALTER TABLE `packs` ADD `origin` text DEFAULT 'import' NOT NULL;
--> statement-breakpoint
ALTER TABLE `packs` ADD `retention_until` text;
--> statement-breakpoint
ALTER TABLE `packs` ADD `cleanup_json` text;
--> statement-breakpoint
ALTER TABLE `packs` ADD `deleted_at` text;
--> statement-breakpoint
ALTER TABLE `projects` ADD `logical_id` text;
--> statement-breakpoint
ALTER TABLE `projects` ADD `adapter` text;
--> statement-breakpoint
ALTER TABLE `projects` ADD `source_id` text;
--> statement-breakpoint
ALTER TABLE `projects` ADD `provenance_json` text;
--> statement-breakpoint
ALTER TABLE `projects` ADD `metadata_json` text;
--> statement-breakpoint
CREATE INDEX `projects_logical_id_idx` ON `projects` (`logical_id`);
--> statement-breakpoint
ALTER TABLE `sessions` ADD `logical_id` text;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `origin_vendor_session_id` text;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `origin_vendor_project_id` text;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `adapter` text;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `source_id` text;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `provenance_json` text;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `lifecycle` text DEFAULT 'imported' NOT NULL;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `hidden_at` integer;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `trashed_at` integer;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `purged_at` integer;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `evicted_at` integer;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `starred` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `pinned` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `imported_at` text;
--> statement-breakpoint
CREATE INDEX `sessions_logical_id_idx` ON `sessions` (`logical_id`);
--> statement-breakpoint
CREATE TABLE `tags` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `color` text,
  `created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_name_unique` ON `tags` (`name`);
--> statement-breakpoint
CREATE TABLE `session_tags` (
  `tag_id` text NOT NULL,
  `logical_session_id` text NOT NULL,
  `created_at` text NOT NULL,
  PRIMARY KEY(`tag_id`, `logical_session_id`),
  FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `session_tags_logical_idx` ON `session_tags` (`logical_session_id`);
--> statement-breakpoint
CREATE TABLE `session_metadata` (
  `logical_session_id` text PRIMARY KEY NOT NULL,
  `starred` integer DEFAULT 0 NOT NULL,
  `pinned` integer DEFAULT 0 NOT NULL,
  `hidden` integer DEFAULT 0 NOT NULL,
  `trashed` integer DEFAULT 0 NOT NULL,
  `lifecycle` text DEFAULT 'imported' NOT NULL,
  `note` text,
  `provenance_json` text DEFAULT '{}' NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `cleanup_presets` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `description` text DEFAULT '' NOT NULL,
  `version` integer DEFAULT 1 NOT NULL,
  `rules_json` text NOT NULL,
  `builtin` integer DEFAULT 0 NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `cleanup_transforms` (
  `id` text PRIMARY KEY NOT NULL,
  `preset_id` text NOT NULL,
  `preset_version` integer DEFAULT 1 NOT NULL,
  `pack_id` text,
  `source_hash` text NOT NULL,
  `summary_json` text NOT NULL,
  `scope_json` text DEFAULT '{}' NOT NULL,
  `applied_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `cleanup_transforms_preset_idx` ON `cleanup_transforms` (`preset_id`);
--> statement-breakpoint
CREATE TABLE `collection_policies` (
  `id` text PRIMARY KEY NOT NULL,
  `name` text NOT NULL,
  `rules_json` text NOT NULL,
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `jobs` (
  `id` text PRIMARY KEY NOT NULL,
  `type` text NOT NULL,
  `status` text NOT NULL,
  `progress` integer DEFAULT 0 NOT NULL,
  `total` integer DEFAULT 0 NOT NULL,
  `message` text DEFAULT '' NOT NULL,
  `error` text,
  `payload_json` text DEFAULT '{}' NOT NULL,
  `result_json` text,
  `created_at` text NOT NULL,
  `started_at` text,
  `updated_at` text NOT NULL,
  `completed_at` text,
  `canceled_at` text
);
--> statement-breakpoint
CREATE INDEX `jobs_status_idx` ON `jobs` (`status`);
--> statement-breakpoint
CREATE TABLE `eviction_audits` (
  `id` text PRIMARY KEY NOT NULL,
  `source_id` text NOT NULL,
  `adapter` text NOT NULL,
  `vendor` text NOT NULL,
  `session_ids_json` text NOT NULL,
  `counts_json` text DEFAULT '{}' NOT NULL,
  `manifest_hash` text,
  `backup_pack_id` text,
  `target_pack_id` text,
  `status` text NOT NULL,
  `error` text,
  `results_json` text DEFAULT '{}' NOT NULL,
  `started_at` text NOT NULL,
  `completed_at` text
);
--> statement-breakpoint
CREATE TABLE `pack_retention` (
  `id` text PRIMARY KEY NOT NULL,
  `pack_id` text NOT NULL,
  `kind` text NOT NULL DEFAULT 'import',
  `retain_until` text,
  `status` text NOT NULL DEFAULT 'active',
  `created_at` text NOT NULL,
  `updated_at` text NOT NULL
);
