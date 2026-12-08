-- Reverses 0041: platform managers no longer sign in to other organisations. Their linked accounts are deactivated
-- (kept, with everything they did) and lose the link.
UPDATE accounts SET deactivated_at = COALESCE(deactivated_at, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) WHERE operator_home IS NOT NULL;
-- A view can't lose a column in place: it is made again as 0038 left it, with its defaults, writes and grants.
DROP VIEW users;
CREATE VIEW users WITH (security_invoker = true) AS
SELECT a.id, a.username, a.name, a.title, a.email, a.phone, COALESCE(m.role, a.role) AS role, a.project_id, a.password_hash, a.prefs,
       a.must_change_password, a.mfa_secret, a.mfa_pending, a.mfa_last_step, a.mfa_enabled_at, a.locked_until, a.locked_at,
       a.organization_id, a.org_admin, a.deactivated_at, a.platform_operator
FROM accounts a
LEFT JOIN workspace_members m ON m.user_id = a.id AND m.workspace_id = NULLIF(current_setting('app.workspace_id', true), '');
ALTER VIEW users ALTER COLUMN title SET DEFAULT '';
ALTER VIEW users ALTER COLUMN prefs SET DEFAULT '{}';
ALTER VIEW users ALTER COLUMN must_change_password SET DEFAULT 0;
ALTER VIEW users ALTER COLUMN mfa_last_step SET DEFAULT 0;
ALTER VIEW users ALTER COLUMN org_admin SET DEFAULT 0;
ALTER VIEW users ALTER COLUMN organization_id SET DEFAULT NULLIF(current_setting('app.org_id', true), '');
CREATE TRIGGER users_write INSTEAD OF INSERT OR UPDATE OR DELETE ON users FOR EACH ROW EXECUTE FUNCTION users_write();
GRANT SELECT, INSERT, UPDATE, DELETE ON users TO pulse_app;
CREATE OR REPLACE FUNCTION tenancy_people_limit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cap INTEGER;
BEGIN
  IF NEW.deactivated_at IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.deactivated_at IS NULL AND OLD.organization_id = NEW.organization_id THEN RETURN NEW; END IF;
  SELECT max_people INTO cap FROM organizations WHERE id = NEW.organization_id;
  IF cap IS NOT NULL AND (SELECT count(*) FROM accounts WHERE organization_id = NEW.organization_id AND deactivated_at IS NULL AND id <> NEW.id) >= cap THEN
    RAISE EXCEPTION 'Organisation limit reached: % people', cap USING ERRCODE = 'check_violation', HINT = 'organisation_limit';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS operator_link_check ON accounts;
DROP FUNCTION IF EXISTS tenancy_operator_link_check();
DROP INDEX IF EXISTS accounts_one_operator_link;
ALTER TABLE accounts DROP COLUMN IF EXISTS operator_home;
ALTER TABLE mfa_challenges DROP COLUMN IF EXISTS operator_org;
