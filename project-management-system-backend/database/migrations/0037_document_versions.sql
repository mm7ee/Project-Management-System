-- Document versions, for the audit trail (2026-11-30, docs/DECISIONS.md "Every document keeps its versions").
--
--   1. documents gains:
--      - revision: 1, 2, 3 … each time a new version of the file (or link) replaces the last. Kept apart from
--        `version`, which is a lifecycle deliverable's own numbering (BRS v2) and stays as it is.
--      - content_id: where the current version's bytes are in document_chunks (NULL: the document's id, as before).
--      - sha256: the current file's SHA-256, so anyone can prove a downloaded file is the one recorded.
--      - version_note: what changed in the current version, as its uploader wrote it.
--      - removed_by: who removes it, written just before the row goes, for the history.
--   2. document_versions: one row each time a document is added, replaced by a new version, or removed, with who,
--      when, its name, size, SHA-256 and where its bytes are. Written only by the database's triggers (the app may only
--      read it), and never changed or deleted, except with its whole organisation (as the audit log).
--   3. The bytes of every version are kept, including after a document is removed: document_chunks no longer cascades
--      from documents, and the retention clean-up keeps any part a version still points to.
--   4. What already exists becomes version 1 of each document, with its SHA-256 worked out from its bytes.
--
-- Reverse: down/0037_document_versions.sql.

-- 1. The document's current version.
ALTER TABLE documents
  ADD COLUMN revision     INTEGER NOT NULL DEFAULT 1 CHECK (revision > 0),
  ADD COLUMN content_id   TEXT,
  ADD COLUMN sha256       TEXT CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  ADD COLUMN version_note TEXT CHECK (version_note IS NULL OR length(version_note) <= 500),
  ADD COLUMN removed_by   TEXT;

-- 3. A version's bytes outlive the document row (its history points at them).
DO $$
DECLARE c TEXT;
BEGIN
  FOR c IN
    SELECT con.conname FROM pg_constraint con
    WHERE con.conrelid = 'document_chunks'::regclass AND con.contype = 'f' AND con.confrelid = 'documents'::regclass
  LOOP
    EXECUTE format('ALTER TABLE document_chunks DROP CONSTRAINT %I', c);
  END LOOP;
END $$;

-- 2. The history.
CREATE TABLE document_versions (
  organization_id TEXT NOT NULL DEFAULT NULLIF(current_setting('app.org_id', true), ''),
  workspace_id    TEXT NOT NULL DEFAULT NULLIF(current_setting('app.workspace_id', true), ''),
  id              BIGSERIAL PRIMARY KEY,
  document_id     TEXT NOT NULL,          -- the document (which may since have been removed)
  system_id       TEXT NOT NULL,
  work_item_id    TEXT,                   -- an attachment's work item
  revision        INTEGER NOT NULL,
  event           TEXT NOT NULL CHECK (event IN ('added', 'replaced', 'removed')),
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL,
  url             TEXT,
  mime            TEXT,
  size            BIGINT,
  sha256          TEXT,
  content_id      TEXT,                   -- this version's bytes in document_chunks (files)
  deliverable_key TEXT,
  stage_code      TEXT,
  note            TEXT,
  by_id           TEXT,                   -- NULL: done by the system (a project or work item removed with it)
  at              TEXT NOT NULL,
  CONSTRAINT document_versions_ws FOREIGN KEY (organization_id, workspace_id) REFERENCES workspaces (organization_id, id) ON DELETE CASCADE
);
CREATE INDEX document_versions_doc ON document_versions (workspace_id, document_id, id);
CREATE INDEX document_versions_project ON document_versions (workspace_id, system_id, id);
CREATE INDEX document_versions_content ON document_versions (content_id) WHERE content_id IS NOT NULL;
ALTER TABLE document_versions ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant ON document_versions FOR SELECT TO pulse_app
  USING (organization_id = current_setting('app.org_id', true) AND workspace_id = current_setting('app.workspace_id', true));
-- Read only for the app; the triggers below write it as the owner.
REVOKE ALL ON document_versions FROM pulse_app;
GRANT SELECT ON document_versions TO pulse_app;
REVOKE ALL ON SEQUENCE document_versions_id_seq FROM pulse_app;

-- Never changed or deleted, except with its whole organisation (tenancy_purge_organization sets app.purge_org).
CREATE FUNCTION document_versions_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND OLD.organization_id = current_setting('app.purge_org', true) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Document history is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER document_versions_append_only BEFORE UPDATE OR DELETE ON document_versions FOR EACH ROW EXECUTE FUNCTION document_versions_append_only();
CREATE FUNCTION document_versions_no_truncate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Document history is append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
CREATE TRIGGER document_versions_no_truncate BEFORE TRUNCATE ON document_versions FOR EACH STATEMENT EXECUTE FUNCTION document_versions_no_truncate();

-- The triggers that write it: every way a document is added, replaced or removed, whatever the code path (an upload,
-- a written document submitted, an attachment, a project or work item removed with its documents).
CREATE FUNCTION documents_history() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE d documents;
BEGIN
  d := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  -- Deleting a whole organisation (tenancy_purge_organization) takes its history with it: nothing to record.
  IF d.organization_id = current_setting('app.purge_org', true) THEN
    RETURN NULL;
  END IF;
  INSERT INTO document_versions (organization_id, workspace_id, document_id, system_id, work_item_id, revision, event, name, kind, url, mime, size,
                                 sha256, content_id, deliverable_key, stage_code, note, by_id, at)
  VALUES (
    d.organization_id, d.workspace_id, d.id, d.system_id, d.work_item_id, d.revision,
    CASE TG_OP WHEN 'INSERT' THEN 'added' WHEN 'UPDATE' THEN 'replaced' ELSE 'removed' END,
    d.name, d.kind, d.url, d.mime, d.size, d.sha256, CASE WHEN d.kind = 'file' THEN COALESCE(d.content_id, d.id) END,
    d.deliverable_key, d.stage_code, CASE WHEN TG_OP = 'DELETE' THEN NULL ELSE d.version_note END,
    CASE WHEN TG_OP = 'DELETE' THEN d.removed_by ELSE d.uploaded_by END,
    CASE WHEN TG_OP = 'DELETE' THEN to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ELSE d.uploaded_at END
  );
  RETURN NULL;
END $$;
CREATE TRIGGER documents_history_added AFTER INSERT ON documents FOR EACH ROW EXECUTE FUNCTION documents_history();
-- A new version is a new revision; marking a deliverable, locking or other changes aren't versions.
CREATE TRIGGER documents_history_replaced AFTER UPDATE OF revision ON documents FOR EACH ROW
  WHEN (NEW.revision > OLD.revision) EXECUTE FUNCTION documents_history();
CREATE TRIGGER documents_history_removed AFTER DELETE ON documents FOR EACH ROW EXECUTE FUNCTION documents_history();

-- 4. What exists now is version 1 of each document, fingerprinted from its bytes.
UPDATE documents d SET sha256 = s.h
FROM (SELECT doc_id, encode(sha256(string_agg(data, ''::bytea ORDER BY seq)), 'hex') AS h FROM document_chunks GROUP BY doc_id) s
WHERE s.doc_id = d.id AND d.kind = 'file';
INSERT INTO document_versions (organization_id, workspace_id, document_id, system_id, work_item_id, revision, event, name, kind, url, mime, size,
                               sha256, content_id, deliverable_key, stage_code, note, by_id, at)
SELECT organization_id, workspace_id, id, system_id, work_item_id, 1, 'added', name, kind, url, mime, size,
       sha256, CASE WHEN kind = 'file' THEN id END, deliverable_key, stage_code, NULL, uploaded_by, uploaded_at
FROM documents;
