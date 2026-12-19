ALTER TABLE comics ADD COLUMN display_order INTEGER NOT NULL DEFAULT 0;

UPDATE comics
SET display_order = (
  SELECT COUNT(*)
  FROM comics AS earlier
  WHERE earlier.created_at > comics.created_at
     OR (earlier.created_at = comics.created_at AND earlier.id < comics.id)
);
