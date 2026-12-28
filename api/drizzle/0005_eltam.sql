DROP TABLE `login_events`;--> statement-breakpoint
DROP TABLE `login_guard`;--> statement-breakpoint
DROP TABLE `sessions`;--> statement-breakpoint
ALTER TABLE `users` ADD `eltam_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `users_eltam_id_uq` ON `users` (`eltam_id`);--> statement-breakpoint
-- Eltam checks PINs now. The old hashes are emptied, and the column goes in a later change.
UPDATE `users` SET `pin_hash` = '';
