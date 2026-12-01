-- Organisations managed from Settings (2026-12-01, docs/DECISIONS.md "Chosen Omnicontact people manage organisations
-- from Settings"). The platform's owner (Omnicontact, the organisation that ran PMS before multi-tenancy) may give some
-- of its people "Can manage organisations": they create organisations and configure them from Settings → Platform,
-- with the same reach as a Platform Administrator (nothing inside another organisation).
--   organizations.platform_owner     the owner organisation (exactly one: Omnicontact, from tenancy_legacy)
--   accounts.platform_operator       1: may manage organisations. Only ever in the owner organisation (a trigger).
--   organizations.max_people         the most active people it may have; NULL: no limit
--   organizations.max_workspaces     the most active workspaces it may have; NULL: no limit
--   organizations.navi_enabled       0: Navi is off for it, whatever its own administrators choose
--   organizations.navi_models        a JSON array of the model ids it may use; NULL: any the platform offers
-- The app's role can read these (its own organisation's row) but not change them: they are set by the owner, through
-- Settings → Platform or the platform console. The limits are checked by the database too, so no path (an
-- invitation, a CSV import, reactivating someone) gets round them.
--
-- Reverse: down/0038_organisation_operators.sql.

ALTER TABLE organizations
  ADD COLUMN platform_owner INTEGER NOT NULL DEFAULT 0 CHECK (platform_owner IN (0, 1)),
  ADD COLUMN max_people     INTEGER CHECK (max_people IS NULL OR max_people BETWEEN 1 AND 100000),
  ADD COLUMN max_workspaces INTEGER CHECK (max_workspaces IS NULL OR max_workspaces BETWEEN 1 AND 1000),
  ADD COLUMN navi_enabled   INTEGER NOT NULL DEFAULT 1 CHECK (navi_enabled IN (0, 1)),
  ADD COLUMN navi_models    TEXT CHECK (navi_models IS NULL OR (navi_models ~ '^\[.*\]$' AND length(navi_models) <= 4000));
CREATE UNIQUE INDEX organizations_one_owner ON organizations (platform_owner) WHERE platform_owner = 1;
UPDATE organizations SET platform_owner = 1 WHERE id = (SELECT organization_id FROM tenancy_legacy);

ALTER TABLE accounts ADD COLUMN platform_operator INTEGER NOT NULL DEFAULT 0 CHECK (platform_operator IN (0, 1));

-- "Can manage organisations" only in the owner organisation, whoever writes it.
CREATE FUNCTION tenancy_platform_operator_check() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  IF NEW.platform_operator = 1 AND NOT EXISTS (SELECT 1 FROM organizations WHERE id = NEW.organization_id AND platform_owner = 1) THEN
    RAISE EXCEPTION 'Only the platform owner''s people can manage organisations' USING ERRCODE = 'check_violation', HINT = 'platform_operator';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER platform_operator_owner_only
  BEFORE INSERT OR UPDATE OF platform_operator, organization_id ON accounts
  FOR EACH ROW EXECUTE FUNCTION tenancy_platform_operator_check();

-- The limits. Checked as the owner, so the count is the whole organisation's.
CREATE FUNCTION tenancy_people_limit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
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
CREATE TRIGGER organisation_people_limit
  BEFORE INSERT OR UPDATE OF deactivated_at, organization_id ON accounts
  FOR EACH ROW EXECUTE FUNCTION tenancy_people_limit();

CREATE FUNCTION tenancy_workspaces_limit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cap INTEGER;
BEGIN
  IF NEW.status <> 'active' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'active' AND OLD.organization_id = NEW.organization_id THEN RETURN NEW; END IF;
  SELECT max_workspaces INTO cap FROM organizations WHERE id = NEW.organization_id;
  IF cap IS NOT NULL AND (SELECT count(*) FROM workspaces WHERE organization_id = NEW.organization_id AND status = 'active' AND id <> NEW.id) >= cap THEN
    RAISE EXCEPTION 'Organisation limit reached: % workspaces', cap USING ERRCODE = 'check_violation', HINT = 'organisation_limit';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER organisation_workspaces_limit
  BEFORE INSERT OR UPDATE OF status, organization_id ON workspaces
  FOR EACH ROW EXECUTE FUNCTION tenancy_workspaces_limit();

-- Who may manage organisations is part of what the app reads about a person.
CREATE OR REPLACE VIEW users WITH (security_invoker = true) AS
SELECT a.id, a.username, a.name, a.title, a.email, a.phone, COALESCE(m.role, a.role) AS role, a.project_id, a.password_hash, a.prefs,
       a.must_change_password, a.mfa_secret, a.mfa_pending, a.mfa_last_step, a.mfa_enabled_at, a.locked_until, a.locked_at,
       a.organization_id, a.org_admin, a.deactivated_at, a.platform_operator
FROM accounts a
LEFT JOIN workspace_members m ON m.user_id = a.id AND m.workspace_id = NULLIF(current_setting('app.workspace_id', true), '');
