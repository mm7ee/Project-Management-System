-- Notifications about a person open on that person (2026-12-01, docs/UPGRADE-LOG.md "Notifications open what they're
-- about"). An administrator's "forgot their password" and "account is locked" notifications now link to
-- Settings → Users on that person, ready to act: view:users:<id>:reset and view:users:<id>:unlock. The ones already
-- sent linked to the whole list (view:users); they get the new links too. Who each is about is in its dedupe key:
-- pwreset:<id>:<day> and locked:<id>:<until>.
--
-- Reverse: down/0040_notification_links.sql.

UPDATE notifications SET link = 'view:users:' || split_part(dedupe, ':', 2) || ':reset'
WHERE kind = 'account_locked' AND link = 'view:users' AND dedupe LIKE 'pwreset:%' AND split_part(dedupe, ':', 2) <> '';

UPDATE notifications SET link = 'view:users:' || split_part(dedupe, ':', 2) || ':unlock'
WHERE kind = 'account_locked' AND link = 'view:users' AND dedupe LIKE 'locked:%' AND split_part(dedupe, ':', 2) <> '';
