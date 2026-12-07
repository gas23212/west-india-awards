ALTER TABLE settings ADD COLUMN custom_nominations TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
CREATE TABLE suggestions (
  id INTEGER PRIMARY KEY,
  voter TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('candidate', 'nomination')),
  nomination TEXT NOT NULL,
  title TEXT NOT NULL,
  name_key TEXT NOT NULL,
  UNIQUE (voter, kind, nomination, name_key)
);
