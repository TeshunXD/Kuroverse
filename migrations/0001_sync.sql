-- Sync between devices. One row per sync code.
CREATE TABLE IF NOT EXISTS sync (
  id      TEXT PRIMARY KEY,   -- SHA-256 of the credential the browser derives from its code, in hex
  version INTEGER NOT NULL,   -- goes up by one on every write; a write must name the version it read
  data    TEXT NOT NULL,      -- encrypted in the browser, unreadable here
  used    INTEGER NOT NULL    -- day last used (days since 1970), updated at most once a week
);
CREATE INDEX IF NOT EXISTS sync_used ON sync (used);

-- New codes per day, to stop endless creation.
CREATE TABLE IF NOT EXISTS sync_new (
  day INTEGER PRIMARY KEY,
  n   INTEGER NOT NULL
);
