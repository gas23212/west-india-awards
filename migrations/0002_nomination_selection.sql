ALTER TABLE settings ADD COLUMN selection_phase TEXT NOT NULL DEFAULT 'draft' CHECK (selection_phase IN ('draft', 'open', 'review', 'complete'));
--> statement-breakpoint
ALTER TABLE settings ADD COLUMN selection_pool TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
CREATE TABLE selection_ballots (
  voter TEXT PRIMARY KEY NOT NULL,
  choices TEXT NOT NULL
);
