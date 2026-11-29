-- Ask AI, phase (g) (docs/assistant-plan.md): conversations that stay, and memory.
--   1. ai_threads / ai_messages: each person's conversations in a workspace, kept until they delete them or for
--      180 days after the last message (src/retention.js). A thread can be pinned, renamed, or shared with named
--      members of the workspace, but only with people who can see every work item its answers drew on (checked
--      when sharing: `touched` keeps those keys).
--   2. ai_memories: what a person asked Ask AI to remember about how they work ("I report to the steering committee
--      on Mondays"), only once they've turned memory on (their preferences), editable, never secrets or other
--      people's details (checked when saved). The person's own, across the organisation's workspaces.
-- Reverse: migrations/down/0034_ai_threads_memory.down.sql.
CREATE TABLE ai_threads (
  organization_id TEXT NOT NULL DEFAULT NULLIF(current_setting('app.org_id', true), ''),
  workspace_id    TEXT NOT NULL DEFAULT NULLIF(current_setting('app.workspace_id', true), ''),
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  title           TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  pinned          INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
  shared_with     TEXT NOT NULL DEFAULT '[]' CHECK (left(shared_with, 1) = '['),
  context         TEXT NOT NULL DEFAULT '{}' CHECK (left(context, 1) = '{'),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX ai_threads_user ON ai_threads (workspace_id, user_id, updated_at);

CREATE TABLE ai_messages (
  organization_id TEXT NOT NULL DEFAULT NULLIF(current_setting('app.org_id', true), ''),
  workspace_id    TEXT NOT NULL DEFAULT NULLIF(current_setting('app.workspace_id', true), ''),
  id              BIGSERIAL PRIMARY KEY,
  thread_id       TEXT NOT NULL REFERENCES ai_threads (id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content         TEXT NOT NULL CHECK (length(content) <= 20000),
  payload         TEXT NOT NULL DEFAULT '{}' CHECK (left(payload, 1) = '{' AND length(payload) <= 300000),
  touched         TEXT NOT NULL DEFAULT '[]' CHECK (left(touched, 1) = '['),
  run_id          TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX ai_messages_thread ON ai_messages (thread_id, id);

CREATE TABLE ai_memories (
  organization_id TEXT NOT NULL DEFAULT NULLIF(current_setting('app.org_id', true), ''),
  id              TEXT PRIMARY KEY,
  user_id         TEXT NOT NULL,
  text            TEXT NOT NULL CHECK (length(text) BETWEEN 1 AND 300),
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
);
CREATE INDEX ai_memories_user ON ai_memories (organization_id, user_id);

-- Threads: the workspace's rows (each person sees their own and those shared with them: checked in src/threads.js).
ALTER TABLE ai_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_messages ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON ai_threads TO pulse_app USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true) AND organization_id = current_setting('app.org_id', true));
CREATE POLICY tenant ON ai_messages TO pulse_app USING (workspace_id = current_setting('app.workspace_id', true))
  WITH CHECK (workspace_id = current_setting('app.workspace_id', true) AND organization_id = current_setting('app.org_id', true));
-- Memories: the organisation's rows (a person's own across its workspaces).
ALTER TABLE ai_memories ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON ai_memories TO pulse_app USING (organization_id = current_setting('app.org_id', true)) WITH CHECK (organization_id = current_setting('app.org_id', true));
REVOKE ALL ON ai_threads, ai_messages, ai_memories FROM pulse_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_threads TO pulse_app;
GRANT SELECT, INSERT, DELETE ON ai_messages TO pulse_app;
GRANT USAGE ON SEQUENCE ai_messages_id_seq TO pulse_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ai_memories TO pulse_app;
