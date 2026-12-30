PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_projects` (
	`id` text PRIMARY KEY NOT NULL,
	`pack_id` text,
	`vendor_project_id` text NOT NULL,
	`logical_id` text,
	`name` text NOT NULL,
	`worktree` text NOT NULL,
	`icon_color` text,
	`created_at` integer,
	`updated_at` integer,
	`vendor_meta_json` text,
	`adapter` text,
	`source_id` text,
	`provenance_json` text,
	`metadata_json` text,
	FOREIGN KEY (`pack_id`) REFERENCES `packs`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_projects`("id", "pack_id", "vendor_project_id", "logical_id", "name", "worktree", "icon_color", "created_at", "updated_at", "vendor_meta_json", "adapter", "source_id", "provenance_json", "metadata_json") SELECT "id", "pack_id", "vendor_project_id", "logical_id", "name", "worktree", "icon_color", "created_at", "updated_at", "vendor_meta_json", "adapter", "source_id", "provenance_json", "metadata_json" FROM `projects`;
--> statement-breakpoint
CREATE TABLE `__sessions_project_backup` AS SELECT `id`, `project_id` FROM `sessions` WHERE `project_id` IS NOT NULL;
--> statement-breakpoint
DROP TABLE `projects`;
--> statement-breakpoint
ALTER TABLE `__new_projects` RENAME TO `projects`;
--> statement-breakpoint
UPDATE `sessions` SET `project_id` = (SELECT `project_id` FROM `__sessions_project_backup` WHERE `id` = `sessions`.`id`) WHERE `id` IN (SELECT `id` FROM `__sessions_project_backup`);
--> statement-breakpoint
DROP TABLE `__sessions_project_backup`;
--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `projects_pack_id_idx` ON `projects` (`pack_id`);--> statement-breakpoint
CREATE INDEX `projects_logical_id_idx` ON `projects` (`logical_id`);--> statement-breakpoint
CREATE VIRTUAL TABLE IF NOT EXISTS `projects_fts` USING fts5(
  project_id UNINDEXED,
  pack_id UNINDEXED,
  name,
  worktree
);
--> statement-breakpoint
DELETE FROM `projects_fts`;
--> statement-breakpoint
INSERT INTO `projects_fts` (`project_id`, `pack_id`, `name`, `worktree`) SELECT `id`, `pack_id`, COALESCE(`name`, ''), COALESCE(`worktree`, '') FROM `projects`;
