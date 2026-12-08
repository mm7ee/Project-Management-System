-- Platform managers sign in to any organisation (2026-12-08, docs/DECISIONS.md "Platform managers sign in to any
-- organisation"). A person of the platform's owner with "Manages organisations" (accounts.platform_operator) signs in
-- on any active organisation's own sign-in page with their own username, password and two-step verification. In that
-- organisation they act through a linked account of its own, made at their first sign-in there: an Organisation
-- Administrator in every active workspace, with no password of its own, so the only way in is through the person's
-- home account. Everything they do is theirs in that organisation's audit log; its administrators see the account
-- in Members & roles and may deactivate it.
--   accounts.operator_home        the home account (in the owner organisation) this linked account signs in through
--   mfa_challenges.operator_org   the organisation a platform manager's two-step sign-in is for (their home account
--                                 answers the second step; the session is the linked account's there)
-- The link is checked by the database: it must point to a platform manager of the owner organisation, in another
-- organisation, and there is one linked account per person per organisation. Linked accounts don't count towards the
-- organisation's people limit.
--
-- Reverse: down/0041_operator_signin.sql.

ALTER TABLE accounts ADD COLUMN operator_home TEXT REFERENCES accounts(id) ON DELETE SET NULL;
ALTER TABLE mfa_challenges ADD COLUMN operator_org TEXT REFERENCES organizations(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX accounts_one_operator_link ON accounts (operator_home, organization_id) WHERE operator_home IS NOT NULL;

CREATE FUNCTION tenancy_operator_link_check() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.operator_home IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM accounts h JOIN organizations o ON o.id = h.organization_id AND o.platform_owner = 1
    WHERE h.id = NEW.operator_home AND h.platform_operator = 1 AND h.organization_id <> NEW.organization_id
  ) THEN
    RAISE EXCEPTION 'A linked account must sign in through a platform manager of the owner organisation' USING ERRCODE = 'check_violation', HINT = 'operator_home';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER operator_link_check
  BEFORE INSERT OR UPDATE OF operator_home, organization_id ON accounts
  FOR EACH ROW EXECUTE FUNCTION tenancy_operator_link_check();

-- The people limit, as in 0038, leaving linked accounts out of the count and never refusing one.
CREATE OR REPLACE FUNCTION tenancy_people_limit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cap INTEGER;
BEGIN
  IF NEW.deactivated_at IS NOT NULL OR NEW.operator_home IS NOT NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.deactivated_at IS NULL AND OLD.organization_id = NEW.organization_id THEN RETURN NEW; END IF;
  SELECT max_people INTO cap FROM organizations WHERE id = NEW.organization_id;
  IF cap IS NOT NULL AND (SELECT count(*) FROM accounts WHERE organization_id = NEW.organization_id AND deactivated_at IS NULL AND operator_home IS NULL AND id <> NEW.id) >= cap THEN
    RAISE EXCEPTION 'Organisation limit reached: % people', cap USING ERRCODE = 'check_violation', HINT = 'organisation_limit';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE VIEW users WITH (security_invoker = true) AS
SELECT a.id, a.username, a.name, a.title, a.email, a.phone, COALESCE(m.role, a.role) AS role, a.project_id, a.password_hash, a.prefs,
       a.must_change_password, a.mfa_secret, a.mfa_pending, a.mfa_last_step, a.mfa_enabled_at, a.locked_until, a.locked_at,
       a.organization_id, a.org_admin, a.deactivated_at, a.platform_operator, a.operator_home
FROM accounts a
LEFT JOIN workspace_members m ON m.user_id = a.id AND m.workspace_id = NULLIF(current_setting('app.workspace_id', true), '');
