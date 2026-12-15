-- Done / ignored marks of the coastline issues, shared by all editors.
-- issue_id is the pipeline id (type:way ids[:node ids]): the same in each new pmtiles.
CREATE TABLE IF NOT EXISTS marks (
  issue_id TEXT PRIMARY KEY,
  status   TEXT NOT NULL CHECK (status IN ('done', 'ignored')),
  type     TEXT NOT NULL DEFAULT '',
  lon      REAL,
  lat      REAL,
  note     TEXT NOT NULL DEFAULT '',
  ohm_user TEXT NOT NULL,
  at       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS marks_status ON marks (status);
CREATE INDEX IF NOT EXISTS marks_at ON marks (at);
