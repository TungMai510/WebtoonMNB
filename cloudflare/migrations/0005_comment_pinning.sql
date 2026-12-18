ALTER TABLE chapter_comments
  ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1));

CREATE INDEX IF NOT EXISTS idx_chapter_comments_pinned
  ON chapter_comments (chapter_id, is_pinned, created_at);
