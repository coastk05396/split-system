CREATE TABLE offers (
  post_id INTEGER PRIMARY KEY NOT NULL,
  brand TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  is_bogo INTEGER NOT NULL DEFAULT 0,
  image_url TEXT NOT NULL DEFAULT '',
  run_date TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX offers_dates_idx ON offers (start_date, end_date);
--> statement-breakpoint
CREATE TABLE offers_runs (
  id INTEGER PRIMARY KEY NOT NULL,
  run_date TEXT NOT NULL,
  completed_at INTEGER NOT NULL
);
