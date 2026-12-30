ALTER TABLE `saved_lists` ADD `parent_id` text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `saved_lists_parent_idx` ON `saved_lists` (`parent_id`);
