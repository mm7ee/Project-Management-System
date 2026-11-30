-- Each organisation's own password policy (2026-11-30, docs/DECISIONS.md "The organisation sets its password and
-- sign-in policy"). The policy itself is an organisation setting (org_settings, key "password_policy"), so it needs no
-- table. What expiry needs is when each person last chose their password:
--   accounts.password_changed_at: set whenever someone chooses their own password (changing it, a reset link, an
--   invitation). Filled in here from the last time each password was replaced (password_history keeps when the
--   outgoing one stopped), else from now, so turning expiry on later gives everyone a full period before it applies.
-- must_change_password gains a third reason, 3: the password has expired (1: set by an administrator, 2: no longer
-- meets the policy).
--
-- Reverse: down/0036_password_policy.sql.

ALTER TABLE accounts ADD COLUMN password_changed_at TEXT;
UPDATE accounts a SET password_changed_at = COALESCE(
  (SELECT max(h.changed_at) FROM password_history h WHERE h.user_id = a.id),
  to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
);
