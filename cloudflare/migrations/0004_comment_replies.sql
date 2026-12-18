ALTER TABLE chapter_comments ADD COLUMN parent_id TEXT REFERENCES chapter_comments(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_chapter_comments_parent
  ON chapter_comments (parent_id);