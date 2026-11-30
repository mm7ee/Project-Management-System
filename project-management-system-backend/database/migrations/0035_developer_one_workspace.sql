-- A developer works in one workspace (2026-11-30, docs/DECISIONS.md "Developers work in one workspace").
--
--   1. Everyone who is a developer in some workspace and a member of more than one is brought down to one:
--      the workspace where they lead or are assigned to projects. When that is more than one workspace, or none,
--      they keep the first (by the workspace order) and the audit entry says it was a guess, for an
--      administrator to check. Their sessions in the workspaces they leave end with the membership (the sessions'
--      foreign key); projects, work and history stay as they were.
--   2. Each membership removed is in the organisation's audit log, as "System (migration 0035)".
--   3. From now on the database refuses a developer membership beside any other, and any other membership beside
--      a developer one, however it is made. Checked at the end of each transaction, so replacing someone's
--      memberships in one go (leave one workspace, join another) works.
--
-- Reverse: down/0035_developer_one_workspace.sql drops the rule. The memberships removed aren't put back (the audit
-- log lists them).

DO $$
DECLARE
  p RECORD;
  keep TEXT;
  worked INTEGER;
  gone RECORD;
BEGIN
  FOR p IN
    SELECT m.organization_id, m.user_id, a.name
    FROM workspace_members m JOIN accounts a ON a.id = m.user_id
    GROUP BY m.organization_id, m.user_id, a.name
    HAVING count(*) > 1 AND bool_or(m.role = 'developer')
  LOOP
    -- The workspaces where they work on projects: as the lead, or assigned.
    SELECT count(DISTINCT s.workspace_id) INTO worked
    FROM systems s JOIN workspace_members m ON m.workspace_id = s.workspace_id AND m.user_id = p.user_id
    WHERE (s.data::jsonb ->> 'lead') = p.user_id
       OR EXISTS (SELECT 1 FROM assignments x WHERE x.system_id = s.id AND x.user_id = p.user_id);
    IF worked = 1 THEN
      SELECT s.workspace_id INTO keep
      FROM systems s JOIN workspace_members m ON m.workspace_id = s.workspace_id AND m.user_id = p.user_id
      WHERE (s.data::jsonb ->> 'lead') = p.user_id
         OR EXISTS (SELECT 1 FROM assignments x WHERE x.system_id = s.id AND x.user_id = p.user_id)
      LIMIT 1;
    ELSE
      SELECT m.workspace_id INTO keep
      FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = p.user_id
      ORDER BY (w.status = 'active') DESC, w.position, w.name
      LIMIT 1;
    END IF;
    FOR gone IN
      SELECT m.workspace_id, m.role, w.name AS workspace FROM workspace_members m JOIN workspaces w ON w.id = m.workspace_id
      WHERE m.user_id = p.user_id AND m.workspace_id <> keep
    LOOP
      DELETE FROM workspace_members WHERE user_id = p.user_id AND workspace_id = gone.workspace_id;
      INSERT INTO audit_log (organization_id, workspace_id, at, actor_id, actor, action, target_type, target_id, before, after, ip)
      VALUES (
        p.organization_id, gone.workspace_id, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), NULL,
        'System (migration 0035)', 'member_removed', 'membership', p.user_id,
        json_build_object('name', p.name, 'role', gone.role, 'workspace', gone.workspace)::text,
        json_build_object(
          'reason', 'A developer works in one workspace',
          'kept', (SELECT name FROM workspaces WHERE id = keep),
          'chosen', CASE WHEN worked = 1 THEN 'where their projects are' ELSE 'the first workspace: check it (projects in ' || worked || ' workspaces)' END
        )::text,
        NULL
      );
    END LOOP;
  END LOOP;
END $$;

-- The rule, checked as the owner so it sees every workspace's memberships (the app's role sees only one).
CREATE FUNCTION tenancy_developer_one_workspace() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF (SELECT count(*) > 1 AND bool_or(role = 'developer') FROM workspace_members WHERE user_id = NEW.user_id) THEN
    RAISE EXCEPTION 'A developer works in one workspace only' USING ERRCODE = 'check_violation', HINT = 'developer_one_workspace';
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER developer_one_workspace
  AFTER INSERT OR UPDATE OF role, user_id ON workspace_members
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION tenancy_developer_one_workspace();
