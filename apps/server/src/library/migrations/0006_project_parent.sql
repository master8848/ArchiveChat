ALTER TABLE `projects` ADD `parent_id` text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `projects_parent_id_idx` ON `projects` (`parent_id`);
