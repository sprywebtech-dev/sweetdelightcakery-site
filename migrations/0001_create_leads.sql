-- Every order inquiry is saved here (D1 database "sweetdelightcakery-leads").
-- Apply with: npm run db:migrate   (not by pasting into the dashboard console, which leaves it unrecorded)
CREATE TABLE IF NOT EXISTS leads (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  created_at    INTEGER NOT NULL,          -- Unix timestamp (seconds)
  form_name     TEXT,
  first_name    TEXT,
  last_name     TEXT,
  home_phone    TEXT,
  cell_phone    TEXT,
  email         TEXT NOT NULL,
  pickup_date   TEXT,                      -- YYYY-MM-DD
  event_type    TEXT,
  guests        TEXT,
  dessert_type  TEXT,
  budget        TEXT,
  event_details TEXT,
  terms         TEXT,
  photos        TEXT,                      -- JSON array of R2 keys
  page_url      TEXT,
  ip            TEXT,
  email_sent    INTEGER NOT NULL DEFAULT 0 -- 1 = Brevo accepted the email
);
CREATE INDEX IF NOT EXISTS idx_leads_ip_created ON leads (ip, created_at);
