import type { Database } from "bun:sqlite";

const FTS_TABLES_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS projects_fts USING fts5(
  project_id UNINDEXED,
  pack_id UNINDEXED,
  name,
  worktree
);

CREATE VIRTUAL TABLE IF NOT EXISTS sessions_fts USING fts5(
  session_id UNINDEXED,
  pack_id UNINDEXED,
  title,
  summary,
  directory
);

CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
  part_id UNINDEXED,
  message_id UNINDEXED,
  session_id UNINDEXED,
  pack_id UNINDEXED,
  role UNINDEXED,
  text_content
);

CREATE TABLE IF NOT EXISTS part_tool_names (
  part_rowid INTEGER PRIMARY KEY,
  tool_name TEXT NOT NULL
);
`;

const FTS_UPGRADE_MARKER = "fts_rowid_alignment_v2";

/**
 * FTS rows are aligned to the rowid of their source row (projects/sessions/
 * parts). That makes every trigger delete/update an O(log n) rowid lookup
 * instead of a full scan over UNINDEXED columns, which caused catastrophic
 * freezes when pruning or deleting large libraries.
 */
const FTS_TRIGGERS_SQL = `
DROP TRIGGER IF EXISTS projects_fts_ai;
DROP TRIGGER IF EXISTS projects_fts_ad;
DROP TRIGGER IF EXISTS projects_fts_au;
DROP TRIGGER IF EXISTS sessions_fts_ai;
DROP TRIGGER IF EXISTS sessions_fts_ad;
DROP TRIGGER IF EXISTS sessions_fts_au;
DROP TRIGGER IF EXISTS parts_fts_ai;
DROP TRIGGER IF EXISTS parts_fts_ad;
DROP TRIGGER IF EXISTS parts_fts_au;
DROP TRIGGER IF EXISTS messages_fts_au_role;

CREATE TRIGGER projects_fts_ai AFTER INSERT ON projects BEGIN
  INSERT INTO projects_fts (project_id, pack_id, name, worktree)
  VALUES (new.id, new.pack_id, COALESCE(new.name, ''), COALESCE(new.worktree, ''));
END;

CREATE TRIGGER projects_fts_ad AFTER DELETE ON projects BEGIN
  DELETE FROM projects_fts WHERE project_id = old.id;
END;

CREATE TRIGGER projects_fts_au AFTER UPDATE ON projects BEGIN
  DELETE FROM projects_fts WHERE project_id = old.id;
  INSERT INTO projects_fts (project_id, pack_id, name, worktree)
  VALUES (new.id, new.pack_id, COALESCE(new.name, ''), COALESCE(new.worktree, ''));
END;

CREATE TRIGGER sessions_fts_ai AFTER INSERT ON sessions BEGIN
  INSERT INTO sessions_fts (rowid, session_id, pack_id, title, summary, directory)
  VALUES (
    new.rowid,
    new.id,
    new.pack_id,
    COALESCE(new.title, ''),
    COALESCE(new.summary, ''),
    COALESCE(new.directory, '')
  );
END;

CREATE TRIGGER sessions_fts_ad AFTER DELETE ON sessions BEGIN
  DELETE FROM sessions_fts WHERE rowid = old.rowid;
END;

CREATE TRIGGER sessions_fts_au AFTER UPDATE ON sessions BEGIN
  DELETE FROM sessions_fts WHERE session_id = old.id;
  INSERT INTO sessions_fts (rowid, session_id, pack_id, title, summary, directory)
  VALUES (
    new.rowid,
    new.id,
    new.pack_id,
    COALESCE(new.title, ''),
    COALESCE(new.summary, ''),
    COALESCE(new.directory, '')
  );
END;

CREATE TRIGGER parts_fts_ai AFTER INSERT ON parts
WHEN new.text_content IS NOT NULL AND new.text_content != '' BEGIN
  INSERT INTO messages_fts (rowid, part_id, message_id, session_id, pack_id, role, text_content)
  VALUES (
    new.rowid,
    new.id,
    new.message_id,
    new.session_id,
    new.pack_id,
    COALESCE((SELECT role FROM messages WHERE id = new.message_id), ''),
    new.text_content
  );
END;

CREATE TRIGGER parts_fts_ad AFTER DELETE ON parts BEGIN
  DELETE FROM messages_fts WHERE rowid = old.rowid;
END;

CREATE TRIGGER parts_fts_au AFTER UPDATE ON parts BEGIN
  DELETE FROM messages_fts WHERE rowid = old.rowid;
  INSERT INTO messages_fts (rowid, part_id, message_id, session_id, pack_id, role, text_content)
  SELECT
    new.rowid,
    new.id,
    new.message_id,
    new.session_id,
    new.pack_id,
    COALESCE((SELECT role FROM messages WHERE id = new.message_id), ''),
    new.text_content
  WHERE new.text_content IS NOT NULL AND new.text_content != '';
END;

CREATE TRIGGER messages_fts_au_role AFTER UPDATE OF role ON messages
WHEN old.role IS NOT new.role BEGIN
  DELETE FROM messages_fts WHERE rowid IN (SELECT rowid FROM parts WHERE message_id = new.id);
  INSERT INTO messages_fts (rowid, part_id, message_id, session_id, pack_id, role, text_content)
  SELECT
    p.rowid,
    p.id,
    p.message_id,
    p.session_id,
    p.pack_id,
    COALESCE(new.role, ''),
    p.text_content
  FROM parts p
  WHERE p.message_id = new.id AND p.text_content IS NOT NULL AND p.text_content != '';
END;
`;

const FTS_REBUILD_SQL = `
DELETE FROM projects_fts;
INSERT INTO projects_fts (project_id, pack_id, name, worktree)
  SELECT id, pack_id, COALESCE(name, ''), COALESCE(worktree, '') FROM projects;

DELETE FROM sessions_fts;
INSERT INTO sessions_fts (rowid, session_id, pack_id, title, summary, directory)
  SELECT rowid, id, pack_id, COALESCE(title, ''), COALESCE(summary, ''), COALESCE(directory, '') FROM sessions;

DELETE FROM messages_fts;
INSERT INTO messages_fts (rowid, part_id, message_id, session_id, pack_id, role, text_content)
  SELECT
    p.rowid,
    p.id,
    p.message_id,
    p.session_id,
    p.pack_id,
    COALESCE((SELECT role FROM messages WHERE id = p.message_id), ''),
    p.text_content
  FROM parts p
  WHERE p.text_content IS NOT NULL AND p.text_content != '';
`;

const PART_TOOL_NAMES_MARKER = "part_tool_names_v1";

const PART_TOOL_NAMES_TRIGGERS_SQL = `
DROP TRIGGER IF EXISTS part_tool_names_ai;
DROP TRIGGER IF EXISTS part_tool_names_ad;
DROP TRIGGER IF EXISTS part_tool_names_au;

CREATE TRIGGER part_tool_names_ai AFTER INSERT ON parts
WHEN new.tool_name IS NOT NULL AND new.tool_name != '' BEGIN
  INSERT INTO part_tool_names (part_rowid, tool_name)
  VALUES (new.rowid, new.tool_name);
END;

CREATE TRIGGER part_tool_names_ad AFTER DELETE ON parts BEGIN
  DELETE FROM part_tool_names WHERE part_rowid = old.rowid;
END;

CREATE TRIGGER part_tool_names_au AFTER UPDATE ON parts BEGIN
  DELETE FROM part_tool_names WHERE part_rowid = old.rowid;
  INSERT INTO part_tool_names (part_rowid, tool_name)
  SELECT new.rowid, new.tool_name
  WHERE new.tool_name IS NOT NULL AND new.tool_name != '';
END;
`;

const PART_TOOL_NAMES_REBUILD_SQL = `
DELETE FROM part_tool_names;
INSERT INTO part_tool_names (part_rowid, tool_name)
  SELECT rowid, tool_name FROM parts WHERE tool_name IS NOT NULL AND tool_name != '';
`;

function hasUpgradeMarker(sqlite: Database, marker = FTS_UPGRADE_MARKER): boolean {
  try {
    const row = sqlite
      .query("SELECT value FROM settings WHERE key = ?")
      .get(marker) as { value?: string } | null;
    return Boolean(row?.value);
  } catch {
    return false;
  }
}

function markUpgraded(sqlite: Database, marker = FTS_UPGRADE_MARKER): void {
  try {
    sqlite
      .query(
        "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      )
      .run(marker, new Date().toISOString(), new Date().toISOString());
  } catch {
    /* settings table may not exist in isolated tests */
  }
}

export function ensureFtsTables(sqlite: Database): void {
  sqlite.exec(FTS_TABLES_SQL);
  let ftsReady = hasUpgradeMarker(sqlite);
  if (ftsReady) {
    // Ensure the triggers exist even if the marker was set on a fresh DB.
    const trigger = sqlite
      .query("SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = 'parts_fts_au'")
      .get() as { sql?: string } | null;
    ftsReady = Boolean(trigger?.sql?.includes("rowid = old.rowid"));
  }
  if (!ftsReady) {
    sqlite.transaction(() => {
      sqlite.exec(FTS_TRIGGERS_SQL);
      sqlite.exec(FTS_REBUILD_SQL);
      markUpgraded(sqlite);
    })();
  }
  if (!hasUpgradeMarker(sqlite, PART_TOOL_NAMES_MARKER)) {
    sqlite.transaction(() => {
      sqlite.exec(PART_TOOL_NAMES_TRIGGERS_SQL);
      sqlite.exec(PART_TOOL_NAMES_REBUILD_SQL);
      markUpgraded(sqlite, PART_TOOL_NAMES_MARKER);
    })();
  }
}

export function deletePackFtsEntries(sqlite: Database, packId: string): void {
  sqlite.query("DELETE FROM projects_fts WHERE pack_id = ?").run(packId);
  sqlite
    .query("DELETE FROM sessions_fts WHERE rowid IN (SELECT rowid FROM sessions WHERE pack_id = ?)")
    .run(packId);
  sqlite
    .query("DELETE FROM messages_fts WHERE rowid IN (SELECT rowid FROM parts WHERE pack_id = ?)")
    .run(packId);
}

export function escapeFtsQuery(raw: string): string {
  return ftsQueryTokens(raw)
    .map((token) => `"${token}"`)
    .join(" ");
}

export function escapeFtsPrefixQuery(raw: string): string {
  return ftsQueryTokens(raw)
    .map((token) => `"${token}"*`)
    .join(" ");
}

function ftsQueryTokens(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  const tokens = trimmed
    .split(/\s+/)
    .map((token) => token.replace(/[\0"]/g, "").trim())
    .filter((token) => token.length > 0 && /[\p{L}\p{N}_]/u.test(token));

  return tokens;
}
