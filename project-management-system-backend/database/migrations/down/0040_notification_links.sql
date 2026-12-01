-- Reverses 0040: those notifications link to the whole Users list again.
UPDATE notifications SET link = 'view:users' WHERE kind = 'account_locked' AND link LIKE 'view:users:%';
