-- Notifications for new episodes (push.js). One row per browser that turned them on.
CREATE TABLE IF NOT EXISTS push_device (
  n        INTEGER PRIMARY KEY,
  endpoint TEXT NOT NULL UNIQUE,      -- address at the browser's push service
  p256dh   TEXT NOT NULL,             -- the browser's public key, to encrypt for it
  auth     TEXT NOT NULL,             -- the browser's secret: needed to encrypt, and to change or delete this row
  ids      TEXT NOT NULL,             -- AniList ids to announce, as ",21,154587,"
  made     INTEGER NOT NULL,          -- when it was turned on (seconds); episodes from before that aren't announced
  used     INTEGER NOT NULL,          -- day last heard from (days since 1970)
  edits    INTEGER NOT NULL DEFAULT 0,-- changes on that day, to limit them
  upto     INTEGER NOT NULL DEFAULT 0,-- push_episode.seq this browser has been told about
  prev     INTEGER NOT NULL DEFAULT 0,-- what upto was before the latest message, to go back to if sending fails
  tries    INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER                    -- when to try a failed message again (milliseconds)
);
CREATE INDEX IF NOT EXISTS push_retry ON push_device (retry_at) WHERE retry_at IS NOT NULL;

-- Episodes that have aired, the same for everyone. Kept a while so that none is announced twice.
CREATE TABLE IF NOT EXISTS push_episode (
  seq     INTEGER PRIMARY KEY AUTOINCREMENT,
  media   INTEGER NOT NULL,
  episode INTEGER NOT NULL,
  aired   INTEGER NOT NULL,           -- seconds
  UNIQUE (media, episode)
);

-- The key pair that signs messages to push services. Made by the Worker the first time it is needed.
CREATE TABLE IF NOT EXISTS push_key (
  id      INTEGER PRIMARY KEY CHECK (id = 1),
  public  TEXT NOT NULL,
  private TEXT NOT NULL,
  site    TEXT NOT NULL               -- the site's address, given to push services as the contact
);

-- Where the scheduled run has got to. One row.
CREATE TABLE IF NOT EXISTS push_state (
  id       INTEGER PRIMARY KEY CHECK (id = 1),
  lock     INTEGER NOT NULL DEFAULT 0,-- a run is busy until then (milliseconds)
  checked  INTEGER NOT NULL DEFAULT 0,-- AniList was asked about everything that aired up to here (seconds)
  check_at INTEGER NOT NULL DEFAULT 0,-- when to ask again (milliseconds)
  fails    INTEGER NOT NULL DEFAULT 0,-- times in a row AniList didn't answer
  done     INTEGER NOT NULL DEFAULT 0,-- every browser has been told about episodes up to this seq
  aim      INTEGER NOT NULL DEFAULT 0,-- the seq being worked towards
  pos      INTEGER NOT NULL DEFAULT 0,-- the last push_device.n dealt with on the way there
  day      INTEGER NOT NULL DEFAULT 0,
  added    INTEGER NOT NULL DEFAULT 0,-- new browsers on that day
  swept    INTEGER NOT NULL DEFAULT 0 -- day old rows were last removed
);
INSERT OR IGNORE INTO push_state (id) VALUES (1);
