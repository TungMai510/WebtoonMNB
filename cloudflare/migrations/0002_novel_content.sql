ALTER TABLE comics ADD COLUMN type TEXT NOT NULL DEFAULT 'comic' CHECK (type IN ('comic', 'novel'));
ALTER TABLE chapters ADD COLUMN content_html TEXT NOT NULL DEFAULT '';
