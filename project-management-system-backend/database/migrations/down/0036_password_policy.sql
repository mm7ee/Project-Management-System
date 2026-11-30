-- Reverses 0036: drops when each password was last changed. Organisations' password policies stay in org_settings
-- (unused without it, harmless); delete them with: DELETE FROM org_settings WHERE key = 'password_policy';
ALTER TABLE accounts DROP COLUMN IF EXISTS password_changed_at;
UPDATE accounts SET must_change_password = 0 WHERE must_change_password = 3;
