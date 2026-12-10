-- Reverses 0042: cleared notifications show again.
ALTER TABLE notifications DROP COLUMN cleared_at;
