CREATE TABLE announcements (
  id uuid PRIMARY KEY,
  guild_id text NOT NULL,
  sender_id text NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  audience jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX announcements_by_guild ON announcements(guild_id, created_at DESC);
CREATE TABLE announcement_deliveries (
  announcement_id uuid REFERENCES announcements(id) ON DELETE CASCADE,
  target text NOT NULL,
  outcome text NOT NULL DEFAULT 'unknown' CHECK (outcome IN ('unknown','delivered','failed','skipped')),
  PRIMARY KEY (announcement_id,target)
);
