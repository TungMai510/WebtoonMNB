ALTER TABLE chapter_comments
  ADD COLUMN is_pinned INTEGER NOT NULL DEFAULT 0 CHECK (is_pinned IN (0, 1));

CREATE INDEX IF NOT EXISTS idx_chapter_comments_pinned
  ON chapter_comments (chapter_id, is_pinned, created_at);

CREATE UNIQUE INDEX IF NOT EXISTS idx_chapter_comments_one_pinned_root
  ON chapter_comments (chapter_id)
  WHERE is_pinned = 1 AND parent_id IS NULL;
