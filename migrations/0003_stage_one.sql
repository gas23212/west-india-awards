ALTER TABLE settings ADD COLUMN maintenance INTEGER NOT NULL DEFAULT 0 CHECK (maintenance IN (0, 1));
ALTER TABLE selection_ballots ADD COLUMN voter_label TEXT NOT NULL DEFAULT '';
CREATE TABLE login_codes (
  code_hash TEXT PRIMARY KEY NOT NULL,
  challenge TEXT NOT NULL,
  session TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX login_codes_expires ON login_codes (expires);
