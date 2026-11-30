-- Reverses 0037: drops the document history and its triggers. Older versions' bytes stay in document_chunks until the
-- retention clean-up removes parts no document points to. The cascade from documents isn't restored.
DROP TRIGGER IF EXISTS documents_history_added ON documents;
DROP TRIGGER IF EXISTS documents_history_replaced ON documents;
DROP TRIGGER IF EXISTS documents_history_removed ON documents;
DROP FUNCTION IF EXISTS documents_history();
DROP TABLE IF EXISTS document_versions;
DROP FUNCTION IF EXISTS document_versions_append_only();
DROP FUNCTION IF EXISTS document_versions_no_truncate();
ALTER TABLE documents DROP COLUMN IF EXISTS revision, DROP COLUMN IF EXISTS content_id, DROP COLUMN IF EXISTS sha256,
  DROP COLUMN IF EXISTS version_note, DROP COLUMN IF EXISTS removed_by;
