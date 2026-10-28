-- Custom SQL migration (drizzle-kit generate --custom): drizzle cannot express FTS5 tables or triggers.
-- Full-text index over the search columns of `pois`. It is a regular (not external-content) FTS5
-- table keyed by `poi_id`, because `pois` has a text primary key and its implicit rowid is not stable.
-- Query: SELECT p.* FROM pois_fts f JOIN pois p ON p.id = f.poi_id WHERE pois_fts MATCH ? AND p.deleted_at IS NULL ORDER BY rank
CREATE VIRTUAL TABLE `pois_fts` USING fts5(
	`poi_id` UNINDEXED,
	`search_text`,
	`search_pinyin`,
	`search_initials`,
	`search_kana`,
	`search_romaji`,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '1 2 3'
);
--> statement-breakpoint
CREATE TRIGGER `pois_fts_insert` AFTER INSERT ON `pois` BEGIN
	INSERT INTO `pois_fts` (`poi_id`, `search_text`, `search_pinyin`, `search_initials`, `search_kana`, `search_romaji`)
	VALUES (new.`id`, new.`search_text`, new.`search_pinyin`, new.`search_initials`, new.`search_kana`, new.`search_romaji`);
END;
--> statement-breakpoint
CREATE TRIGGER `pois_fts_update` AFTER UPDATE OF `search_text`, `search_pinyin`, `search_initials`, `search_kana`, `search_romaji` ON `pois` BEGIN
	DELETE FROM `pois_fts` WHERE `poi_id` = old.`id`;
	INSERT INTO `pois_fts` (`poi_id`, `search_text`, `search_pinyin`, `search_initials`, `search_kana`, `search_romaji`)
	VALUES (new.`id`, new.`search_text`, new.`search_pinyin`, new.`search_initials`, new.`search_kana`, new.`search_romaji`);
END;
--> statement-breakpoint
CREATE TRIGGER `pois_fts_delete` AFTER DELETE ON `pois` BEGIN
	DELETE FROM `pois_fts` WHERE `poi_id` = old.`id`;
END;
