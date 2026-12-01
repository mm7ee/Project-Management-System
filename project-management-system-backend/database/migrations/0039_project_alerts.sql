-- Project alerts (2026-12-01, docs/DECISIONS.md "Project alerts: critical, overdue, on hold"). A project's lead and
-- team are told when it turns critical (its health is Red), goes past its due date, or is put on hold: under the bell,
-- by email (each as they choose), in the project's chat channel and in the Teams channel. Then a reminder each week it
-- stays that way, and a word when it's over. This table remembers which of the three each project is in now, and when
-- it was last told, so nothing is said twice.
--   kind          critical | overdue | on_hold
--   since         when the project went into it
--   last_sent_at  when its people were last told (the start, or the latest weekly reminder)
--
-- Reverse: down/0039_project_alerts.sql.

CREATE TABLE project_alert_state (
  organization_id TEXT NOT NULL DEFAULT NULLIF(current_setting('app.org_id', true), ''),
  workspace_id    TEXT NOT NULL DEFAULT NULLIF(current_setting('app.workspace_id', true), ''),
  system_id       TEXT NOT NULL REFERENCES systems (id) ON DELETE CASCADE,
  kind            TEXT NOT NULL CHECK (kind IN ('critical', 'overdue', 'on_hold')),
  since           TEXT NOT NULL,
  last_sent_at    TEXT NOT NULL,
  PRIMARY KEY (system_id, kind)
);
CREATE INDEX project_alert_state_ws ON project_alert_state (organization_id, workspace_id);

-- A workspace's own rows only.
ALTER TABLE project_alert_state ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON project_alert_state TO pulse_app
  USING (organization_id = current_setting('app.org_id', true) AND workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (organization_id = current_setting('app.org_id', true) AND workspace_id = current_setting('app.workspace_id', true));
GRANT SELECT, INSERT, UPDATE, DELETE ON project_alert_state TO pulse_app;
