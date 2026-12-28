CREATE TABLE `meta` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `search_docs` (
	`id` integer PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`ref_id` text NOT NULL,
	`workspace_id` text NOT NULL,
	`parent_id` text,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `search_docs_ref_uq` ON `search_docs` (`kind`,`ref_id`);--> statement-breakpoint
-- Full-text search: search_docs holds the text, search_fts indexes it (external content).
CREATE VIRTUAL TABLE `search_fts` USING fts5(title, body, content='search_docs', content_rowid='id', tokenize='unicode61 remove_diacritics 2', prefix='2 3');
--> statement-breakpoint
CREATE TRIGGER `search_docs_ai` AFTER INSERT ON `search_docs` BEGIN
  INSERT INTO search_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
--> statement-breakpoint
CREATE TRIGGER `search_docs_ad` AFTER DELETE ON `search_docs` BEGIN
  INSERT INTO search_fts(search_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
END;
--> statement-breakpoint
CREATE TRIGGER `search_docs_au` AFTER UPDATE ON `search_docs` BEGIN
  INSERT INTO search_fts(search_fts, rowid, title, body) VALUES ('delete', old.id, old.title, old.body);
  INSERT INTO search_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
--> statement-breakpoint
CREATE TRIGGER `groups_search_ai` AFTER INSERT ON `groups` WHEN new.deleted_at IS NULL BEGIN
  INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'group', new.id, new.workspace_id, NULL, new.name, '';
END;
--> statement-breakpoint
CREATE TRIGGER `groups_search_au` AFTER UPDATE OF name, deleted_at ON `groups` BEGIN
  DELETE FROM search_docs WHERE kind = 'group' AND ref_id = old.id;
  INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'group', new.id, new.workspace_id, NULL, new.name, '' WHERE new.deleted_at IS NULL;
END;
--> statement-breakpoint
CREATE TRIGGER `groups_search_ad` AFTER DELETE ON `groups` BEGIN
  DELETE FROM search_docs WHERE kind = 'group' AND ref_id = old.id;
END;
--> statement-breakpoint
INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'group', groups.id, groups.workspace_id, NULL, groups.name, '' FROM `groups` WHERE groups.deleted_at IS NULL;
--> statement-breakpoint
CREATE TRIGGER `tasks_search_ai` AFTER INSERT ON `tasks` WHEN new.deleted_at IS NULL BEGIN
  INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'task', new.id, new.workspace_id, NULL, new.title, coalesce(new.notes, '');
END;
--> statement-breakpoint
CREATE TRIGGER `tasks_search_au` AFTER UPDATE OF title, notes, deleted_at ON `tasks` BEGIN
  DELETE FROM search_docs WHERE kind = 'task' AND ref_id = old.id;
  INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'task', new.id, new.workspace_id, NULL, new.title, coalesce(new.notes, '') WHERE new.deleted_at IS NULL;
END;
--> statement-breakpoint
CREATE TRIGGER `tasks_search_ad` AFTER DELETE ON `tasks` BEGIN
  DELETE FROM search_docs WHERE kind = 'task' AND ref_id = old.id;
END;
--> statement-breakpoint
INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'task', tasks.id, tasks.workspace_id, NULL, tasks.title, coalesce(tasks.notes, '') FROM `tasks` WHERE tasks.deleted_at IS NULL;
--> statement-breakpoint
CREATE TRIGGER `lists_search_ai` AFTER INSERT ON `lists` WHEN new.deleted_at IS NULL BEGIN
  INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'list', new.id, new.workspace_id, NULL, new.title, '';
END;
--> statement-breakpoint
CREATE TRIGGER `lists_search_au` AFTER UPDATE OF title, deleted_at ON `lists` BEGIN
  DELETE FROM search_docs WHERE kind = 'list' AND ref_id = old.id;
  INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'list', new.id, new.workspace_id, NULL, new.title, '' WHERE new.deleted_at IS NULL;
END;
--> statement-breakpoint
CREATE TRIGGER `lists_search_ad` AFTER DELETE ON `lists` BEGIN
  DELETE FROM search_docs WHERE kind = 'list' AND ref_id = old.id;
END;
--> statement-breakpoint
INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'list', lists.id, lists.workspace_id, NULL, lists.title, '' FROM `lists` WHERE lists.deleted_at IS NULL;
--> statement-breakpoint
CREATE TRIGGER `list_items_search_ai` AFTER INSERT ON `list_items` WHEN new.deleted_at IS NULL BEGIN
  INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'item', new.id, new.workspace_id, new.list_id, new.text, '';
END;
--> statement-breakpoint
CREATE TRIGGER `list_items_search_au` AFTER UPDATE OF text, deleted_at ON `list_items` BEGIN
  DELETE FROM search_docs WHERE kind = 'item' AND ref_id = old.id;
  INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'item', new.id, new.workspace_id, new.list_id, new.text, '' WHERE new.deleted_at IS NULL;
END;
--> statement-breakpoint
CREATE TRIGGER `list_items_search_ad` AFTER DELETE ON `list_items` BEGIN
  DELETE FROM search_docs WHERE kind = 'item' AND ref_id = old.id;
END;
--> statement-breakpoint
INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'item', list_items.id, list_items.workspace_id, list_items.list_id, list_items.text, '' FROM `list_items` WHERE list_items.deleted_at IS NULL;
--> statement-breakpoint
CREATE TRIGGER `events_search_ai` AFTER INSERT ON `events` WHEN new.deleted_at IS NULL BEGIN
  INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'event', new.id, new.workspace_id, NULL, new.title, trim(coalesce(new.location, '') || ' ' || coalesce(new.notes, ''));
END;
--> statement-breakpoint
CREATE TRIGGER `events_search_au` AFTER UPDATE OF title, location, notes, deleted_at ON `events` BEGIN
  DELETE FROM search_docs WHERE kind = 'event' AND ref_id = old.id;
  INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'event', new.id, new.workspace_id, NULL, new.title, trim(coalesce(new.location, '') || ' ' || coalesce(new.notes, '')) WHERE new.deleted_at IS NULL;
END;
--> statement-breakpoint
CREATE TRIGGER `events_search_ad` AFTER DELETE ON `events` BEGIN
  DELETE FROM search_docs WHERE kind = 'event' AND ref_id = old.id;
END;
--> statement-breakpoint
INSERT INTO search_docs(kind, ref_id, workspace_id, parent_id, title, body) SELECT 'event', events.id, events.workspace_id, NULL, events.title, trim(coalesce(events.location, '') || ' ' || coalesce(events.notes, '')) FROM `events` WHERE events.deleted_at IS NULL;
--> statement-breakpoint
INSERT INTO `meta` (`key`, `value`) VALUES ('sync_epoch', lower(hex(randomblob(6))));
