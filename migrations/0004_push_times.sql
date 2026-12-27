-- When to announce what, per browser (push.js). Sent by the browser, and used for that browser only.
-- Only adds a table, so it can be run before or after deploying. A row goes when its push_device row does.
CREATE TABLE IF NOT EXISTS push_times (
  n     INTEGER PRIMARY KEY REFERENCES push_device (n) ON DELETE CASCADE,
  times TEXT NOT NULL,                -- episodes to announce, as [[AniList id, episode, air time in seconds], ...]
  known TEXT NOT NULL,                -- { id: [last episode announced, when the show was added (seconds)] }
  due   INTEGER,                      -- when there is next something to send (seconds)
  wait  INTEGER NOT NULL DEFAULT 0,   -- not before this, after a failed message (seconds)
  tries INTEGER NOT NULL DEFAULT 0,   -- failed messages in a row
  rev   INTEGER NOT NULL DEFAULT 0,   -- goes up with every change, so that two at once can't both count
  day   INTEGER NOT NULL DEFAULT 0,
  edits INTEGER NOT NULL DEFAULT 0    -- times the browser changed this on that day, to limit them
);
CREATE INDEX IF NOT EXISTS push_due ON push_times (due) WHERE due IS NOT NULL;
