-- Clearing notifications (2026-12-10, docs/UPGRADE-LOG.md "Clear notifications"). A person can clear one notification,
-- or all of them, from the panel. Cleared ones are hidden, not deleted: the row keeps its dedupe key, so a digest or
-- alert already sent isn't sent again (digest.js looks the key up), and retention removes it with the rest.
--
-- Reverse: down/0042_notification_cleared.sql.

ALTER TABLE notifications ADD COLUMN cleared_at TEXT;
