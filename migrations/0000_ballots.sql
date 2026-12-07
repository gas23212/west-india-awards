CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  phase TEXT NOT NULL CHECK (phase IN ('draft', 'open', 'closed')),
  extras TEXT NOT NULL,
  candidates TEXT NOT NULL
);
--> statement-breakpoint
INSERT INTO settings (id, phase, extras, candidates)
VALUES (1, 'draft', '["phrase","comeback","discovery","duo","project","legend"]', '{}');
--> statement-breakpoint
CREATE TABLE ballots (
  voter TEXT NOT NULL,
  nomination TEXT NOT NULL,
  candidates TEXT NOT NULL,
  PRIMARY KEY (voter, nomination)
);
