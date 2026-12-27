-- Accounts (account.js). The code that unlocks someone's synced data is stored only encrypted: with keys made
-- from the password, from the recovery code, and from each logged-in browser's cookie. None of those are here.
CREATE TABLE IF NOT EXISTS account (
  id       TEXT PRIMARY KEY,          -- random
  name     TEXT NOT NULL UNIQUE,      -- username in lower case
  shown    TEXT NOT NULL,             -- username as typed
  salt     TEXT NOT NULL,             -- random, for the two hashes below; new with every password
  login    TEXT NOT NULL,             -- salted SHA-256 of the value the browser derives from the password
  pw_wrap  TEXT NOT NULL,             -- the sync code, encrypted with a key from the password
  rec_salt TEXT NOT NULL,
  rec      TEXT NOT NULL,             -- the same two for the recovery code
  rec_wrap TEXT NOT NULL,
  extra    TEXT,                      -- the linked AniList name, encrypted with a key from the sync code
  used     INTEGER NOT NULL           -- day last used (days since 1970), updated at most once a week
);
CREATE INDEX IF NOT EXISTS account_used ON account (used);

-- One row per logged-in browser.
CREATE TABLE IF NOT EXISTS account_session (
  id      TEXT PRIMARY KEY,           -- SHA-256 of the random token in the browser's cookie
  account TEXT NOT NULL,
  wrap    TEXT,                       -- the sync code, encrypted with a key from that token
  used    INTEGER NOT NULL            -- day last used, updated at most once a week
);
CREATE INDEX IF NOT EXISTS account_session_account ON account_session (account);
CREATE INDEX IF NOT EXISTS account_session_used ON account_session (used);

-- Attempts, to limit guessing. Keys are hashes made with the day's random salt, not addresses or names.
CREATE TABLE IF NOT EXISTS account_try (
  id    TEXT PRIMARY KEY,
  n     INTEGER NOT NULL,
  until INTEGER NOT NULL              -- when the count starts over (milliseconds)
);
CREATE INDEX IF NOT EXISTS account_try_until ON account_try (until);

-- New accounts per day, and the salt for account_try.
CREATE TABLE IF NOT EXISTS account_day (
  day  INTEGER PRIMARY KEY,
  n    INTEGER NOT NULL,
  salt TEXT NOT NULL
);
