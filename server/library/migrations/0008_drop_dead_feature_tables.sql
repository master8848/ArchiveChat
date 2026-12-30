DROP TABLE IF EXISTS `cleanup_presets`;
--> statement-breakpoint
DROP TABLE IF EXISTS `cleanup_transforms`;
--> statement-breakpoint
DROP TABLE IF EXISTS `collection_policies`;
--> statement-breakpoint
DROP TABLE IF EXISTS `eviction_audits`;
--> statement-breakpoint
DROP TABLE IF EXISTS `pack_retention`;
--> statement-breakpoint
ALTER TABLE `packs` DROP COLUMN `retention_until`;
--> statement-breakpoint
ALTER TABLE `sessions` DROP COLUMN `evicted_at`;
