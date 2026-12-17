-- What visitors do on the site, one row per action, for the site's own admin dashboard.
-- Written by the Worker's /api/event; read by the (private) admin dashboard.
-- No IP addresses: place comes from Cloudflare's country / region / city guess.
CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  ts INTEGER NOT NULL,        -- milliseconds since 1970, UTC
  visitor TEXT NOT NULL,      -- random ID this browser keeps (the free-search one)
  session TEXT,               -- random ID per browser tab session
  uid TEXT,                   -- Firebase user id, when signed in
  email TEXT,                 -- when signed in
  event TEXT NOT NULL,        -- e.g. page_view, search, category_toggle
  detail TEXT,                -- small JSON object, depends on the event
  path TEXT,
  referrer TEXT,              -- host of the page that linked here (page_view only)
  country TEXT,
  region TEXT,
  city TEXT,
  device TEXT,                -- phone, tablet or desktop
  browser TEXT,
  os TEXT
);
CREATE INDEX events_ts ON events (ts);
CREATE INDEX events_visitor_ts ON events (visitor, ts);
CREATE INDEX events_event_ts ON events (event, ts);
CREATE INDEX events_uid ON events (uid) WHERE uid IS NOT NULL;
