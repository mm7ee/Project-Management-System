-- Reverses 0035: drops the one-workspace rule for developers. The memberships 0035 removed aren't put back; the
-- organisation's audit log lists each one ("System (migration 0035)").
DROP TRIGGER IF EXISTS developer_one_workspace ON workspace_members;
DROP FUNCTION IF EXISTS tenancy_developer_one_workspace();
