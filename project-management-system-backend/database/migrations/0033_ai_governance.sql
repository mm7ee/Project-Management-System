-- Ask AI, phase (f) (docs/assistant-plan.md): an organisation's control over Ask AI.
--   1. ai_settings: one row per organisation (none means the defaults): Ask AI on or off (the kill switch), whether
--      data may go to providers outside Cloudflare (off by default), models switched off, which roles may use which
--      models, monthly budgets (tokens or US dollars, for the organisation and per person; a warning at 80%), and
--      the rate limit (20 questions in 10 minutes by default).
--   2. ai_runs: one row per request (who, which model, which skill and tools, tokens, cost, time, outcome), for the
--      budgets and the usage dashboard. The question isn't kept.
--   3. ai_feedback: thumbs up or down on an answer, with a reason, for the dashboard and the evaluation.
-- All three are the organisation's (row-level security by organisation, so budgets add up across its workspaces)
-- and go with it (tenancy_purge_organization deletes every table with organization_id).
-- Reverse: migrations/down/0033_ai_governance.down.sql.
CREATE TABLE ai_settings (
  organization_id  TEXT PRIMARY KEY DEFAULT NULLIF(current_setting('app.org_id', true), ''),
  enabled          INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
  allow_external   INTEGER NOT NULL DEFAULT 0 CHECK (allow_external IN (0, 1)),
  models_off       TEXT NOT NULL DEFAULT '[]' CHECK (left(models_off, 1) = '['),
  role_models      TEXT NOT NULL DEFAULT '{}' CHECK (left(role_models, 1) = '{'),
  org_tokens       BIGINT CHECK (org_tokens IS NULL OR org_tokens > 0),
  org_cost         NUMERIC(12, 2) CHECK (org_cost IS NULL OR org_cost > 0),
  user_tokens      BIGINT CHECK (user_tokens IS NULL OR user_tokens > 0),
  user_cost        NUMERIC(12, 2) CHECK (user_cost IS NULL OR user_cost > 0),
  rate_limit       INTEGER NOT NULL DEFAULT 20 CHECK (rate_limit BETWEEN 1 AND 1000),
  rate_minutes     INTEGER NOT NULL DEFAULT 10 CHECK (rate_minutes BETWEEN 1 AND 1440),
  warned           TEXT NOT NULL DEFAULT '{}' CHECK (left(warned, 1) = '{'),
  updated_by       TEXT,
  updated_at       TEXT
);

CREATE TABLE ai_runs (
  organization_id TEXT NOT NULL DEFAULT NULLIF(current_setting('app.org_id', true), ''),
  workspace_id    TEXT DEFAULT NULLIF(current_setting('app.workspace_id', true), ''),
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  at              TEXT NOT NULL,
  model           TEXT,
  pick            TEXT,
  slot            TEXT,
  skill           TEXT,
  tools           TEXT NOT NULL DEFAULT '[]' CHECK (left(tools, 1) = '['),
  calls           INTEGER NOT NULL DEFAULT 0,
  tokens_in       INTEGER NOT NULL DEFAULT 0,
  tokens_out      INTEGER NOT NULL DEFAULT 0,
  cost            NUMERIC(12, 6),
  ms              INTEGER,
  outcome         TEXT NOT NULL CHECK (outcome IN ('answered', 'failed', 'timed_out')),
  compare         INTEGER NOT NULL DEFAULT 0 CHECK (compare IN (0, 1))
);
CREATE INDEX ai_runs_org_at ON ai_runs (organization_id, at);
CREATE INDEX ai_runs_user_at ON ai_runs (organization_id, user_id, at);

CREATE TABLE ai_feedback (
  organization_id TEXT NOT NULL DEFAULT NULLIF(current_setting('app.org_id', true), ''),
  run_id          TEXT NOT NULL REFERENCES ai_runs (id) ON DELETE CASCADE,
  user_id         TEXT NOT NULL,
  rating          INTEGER NOT NULL CHECK (rating IN (-1, 1)),
  reason          TEXT CHECK (reason IS NULL OR length(reason) <= 500),
  at              TEXT NOT NULL,
  PRIMARY KEY (run_id, user_id)
);

-- The organisation's own rows, from whichever of its workspaces.
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_settings', 'ai_runs', 'ai_feedback'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant ON %I TO pulse_app USING (organization_id = current_setting(''app.org_id'', true)) WITH CHECK (organization_id = current_setting(''app.org_id'', true))', t);
  END LOOP;
END $$;
-- Runs and feedback are a record: the app adds them, never changes or removes them (feedback can be replaced).
REVOKE ALL ON ai_settings, ai_runs, ai_feedback FROM pulse_app;
GRANT SELECT, INSERT, UPDATE ON ai_settings TO pulse_app;
GRANT SELECT, INSERT ON ai_runs TO pulse_app;
GRANT SELECT, INSERT, UPDATE ON ai_feedback TO pulse_app;
