CREATE TABLE IF NOT EXISTS chapter_comments (
  id TEXT PRIMARY KEY,
  chapter_id TEXT NOT NULL REFERENCES chapters(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 40),
  content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 1000),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chapter_comments_chapter_created
  ON chapter_comments (chapter_id, created_at);

CREATE TABLE IF NOT EXISTS comment_rate_limits (
  ip_hash TEXT PRIMARY KEY,
  window_started_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_comment_rate_limits_window
  ON comment_rate_limits (window_started_at);
