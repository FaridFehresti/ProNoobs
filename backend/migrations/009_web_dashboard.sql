CREATE TABLE web_sessions (
  token_hash text PRIMARY KEY,
  identity jsonb NOT NULL,
  access_token text NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX web_sessions_expiry ON web_sessions (expires_at);

CREATE TABLE web_discord_jobs (
  id uuid PRIMARY KEY,
  guild text NOT NULL,
  actor text NOT NULL,
  kind text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','running','delivered','failed','unconfirmed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  detail text
);
CREATE INDEX web_discord_jobs_pending ON web_discord_jobs (created_at) WHERE status = 'pending';
