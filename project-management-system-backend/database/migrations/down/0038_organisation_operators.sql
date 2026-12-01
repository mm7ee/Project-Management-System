-- Reverses 0038: nobody manages organisations from Settings, and organisations lose their limits and Navi settings.
CREATE OR REPLACE VIEW users WITH (security_invoker = true) AS
SELECT a.id, a.username, a.name, a.title, a.email, a.phone, COALESCE(m.role, a.role) AS role, a.project_id, a.password_hash, a.prefs,
       a.must_change_password, a.mfa_secret, a.mfa_pending, a.mfa_last_step, a.mfa_enabled_at, a.locked_until, a.locked_at,
       a.organization_id, a.org_admin, a.deactivated_at
FROM accounts a
LEFT JOIN workspace_members m ON m.user_id = a.id AND m.workspace_id = NULLIF(current_setting('app.workspace_id', true), '');
DROP TRIGGER IF EXISTS organisation_workspaces_limit ON workspaces;
DROP TRIGGER IF EXISTS organisation_people_limit ON accounts;
DROP TRIGGER IF EXISTS platform_operator_owner_only ON accounts;
DROP FUNCTION IF EXISTS tenancy_workspaces_limit();
DROP FUNCTION IF EXISTS tenancy_people_limit();
DROP FUNCTION IF EXISTS tenancy_platform_operator_check();
ALTER TABLE accounts DROP COLUMN IF EXISTS platform_operator;
DROP INDEX IF EXISTS organizations_one_owner;
ALTER TABLE organizations
  DROP COLUMN IF EXISTS navi_models,
  DROP COLUMN IF EXISTS navi_enabled,
  DROP COLUMN IF EXISTS max_workspaces,
  DROP COLUMN IF EXISTS max_people,
  DROP COLUMN IF EXISTS platform_owner;
