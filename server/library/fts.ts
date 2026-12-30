import type { Database } from "bun:sqlite";

const FTS_BOOTSTRAP_SQL = `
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

CREATE TRIGGER IF NOT EXISTS projects_fts_ai AFTER INSERT ON projects BEGIN
  INSERT INTO projects_fts (project_id, pack_id, name, worktree)
  VALUES (new.id, new.pack_id, COALESCE(new.name, ''), COALESCE(new.worktree, ''));
END;

CREATE TRIGGER IF NOT EXISTS projects_fts_ad AFTER DELETE ON projects BEGIN
  DELETE FROM projects_fts WHERE project_id = old.id;
END;

CREATE TRIGGER IF NOT EXISTS projects_fts_au AFTER UPDATE ON projects BEGIN
  DELETE FROM projects_fts WHERE project_id = old.id;
  INSERT INTO projects_fts (project_id, pack_id, name, worktree)
  VALUES (new.id, new.pack_id, COALESCE(new.name, ''), COALESCE(new.worktree, ''));
END;

CREATE TRIGGER IF NOT EXISTS sessions_fts_ai AFTER INSERT ON sessions BEGIN
  INSERT INTO sessions_fts (session_id, pack_id, title, summary, directory)
  VALUES (
    new.id,
    new.pack_id,
    COALESCE(new.title, ''),
    COALESCE(new.summary, ''),
    COALESCE(new.directory, '')
  );
END;

CREATE TRIGGER IF NOT EXISTS sessions_fts_ad AFTER DELETE ON sessions BEGIN
  DELETE FROM sessions_fts WHERE session_id = old.id;
END;

CREATE TRIGGER IF NOT EXISTS sessions_fts_au AFTER UPDATE ON sessions BEGIN
  DELETE FROM sessions_fts WHERE session_id = old.id;
  INSERT INTO sessions_fts (session_id, pack_id, title, summary, directory)
  VALUES (
    new.id,
    new.pack_id,
    COALESCE(new.title, ''),
    COALESCE(new.summary, ''),
    COALESCE(new.directory, '')
  );
END;

CREATE TRIGGER IF NOT EXISTS parts_fts_ai AFTER INSERT ON parts
WHEN new.text_content IS NOT NULL AND new.text_content != '' BEGIN
  INSERT INTO messages_fts (part_id, message_id, session_id, pack_id, role, text_content)
  VALUES (
    new.id,
    new.message_id,
    new.session_id,
    new.pack_id,
    COALESCE((SELECT role FROM messages WHERE id = new.message_id), ''),
    new.text_content
  );
END;

CREATE TRIGGER IF NOT EXISTS parts_fts_ad AFTER DELETE ON parts BEGIN
  DELETE FROM messages_fts WHERE part_id = old.id;
END;

CREATE TRIGGER IF NOT EXISTS parts_fts_au AFTER UPDATE ON parts BEGIN
  DELETE FROM messages_fts WHERE part_id = old.id;
  INSERT INTO messages_fts (part_id, message_id, session_id, pack_id, role, text_content)
  SELECT
    new.id,
    new.message_id,
    new.session_id,
    new.pack_id,
    COALESCE((SELECT role FROM messages WHERE id = new.message_id), ''),
    new.text_content
  WHERE new.text_content IS NOT NULL AND new.text_content != '';
END;

CREATE TRIGGER IF NOT EXISTS messages_fts_au_role AFTER UPDATE OF role ON messages
WHEN old.role IS NOT new.role BEGIN
  DELETE FROM messages_fts WHERE message_id = new.id;
  INSERT INTO messages_fts (part_id, message_id, session_id, pack_id, role, text_content)
  SELECT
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

export function ensureFtsTables(sqlite: Database): void {
  sqlite.exec(FTS_BOOTSTRAP_SQL);
}

export function deletePackFtsEntries(sqlite: Database, packId: string): void {
  sqlite.query("DELETE FROM projects_fts WHERE pack_id = ?").run(packId);
  sqlite.query("DELETE FROM sessions_fts WHERE pack_id = ?").run(packId);
  sqlite.query("DELETE FROM messages_fts WHERE pack_id = ?").run(packId);
}

export function escapeFtsQuery(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const tokens = trimmed
    .split(/\s+/)
    .map((token) => token.replace(/[\0"]/g, "").trim())
    .filter((token) => token.length > 0 && /[\p{L}\p{N}_]/u.test(token));

  if (!tokens.length) return "";
  return tokens.map((token) => `"${token}"`).join(" ");
}
