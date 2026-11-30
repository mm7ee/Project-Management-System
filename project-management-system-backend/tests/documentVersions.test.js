// Document versions, the audit trail (migration 0037), through the real Worker on PGlite (or the Neon dev branch with
// PMS_DB=dev): every upload, new version and removal is in a history the app can't change, each file version keeps its
// SHA-256 and its bytes, a removed document's history stays for those who manage projects or read the audit trail,
// and a signed-off version can't be replaced.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth.js";
import { purgeDueOrganizations } from "../src/platform.js";
import { testBackend, testDatabase, workerClient } from "./helpers/worker.js";

const url = testDatabase();
const tag = Date.now().toString(36);
const SLOW = url === "pglite" ? 120_000 : 900_000;
const PASSWORD = "Versions-Test-Pass-47!";
const sha = (/** @type {string} */ s) => createHash("sha256").update(s).digest("hex");

describe("document versions", () => {
  /** @type {Awaited<ReturnType<typeof testBackend>>} */ let backend;
  /** @type {any} */ let db;
  /** @type {ReturnType<typeof workerClient>} */ let api;
  const org = { id: `zzdv${tag}`, code: `zz-dv-${tag}` };
  const ws = `${org.id}-ws`;
  // ada: administrator; tom: a developer on the project; mia: a manager who isn't on it.
  const people = { ada: { orgAdmin: 1, role: "admin" }, tom: { orgAdmin: 0, role: "developer" }, mia: { orgAdmin: 0, role: "manager" } };
  const id = (/** @type {string} */ p) => `${p}-${tag}`;
  /** @type {Record<string, string>} */ const cookie = {};
  const as = (/** @type {string} */ who, /** @type {string} */ path, /** @type {{ method?: string; body?: unknown; form?: FormData }} */ o = {}) => api.call(path, { ...o, cookie: cookie[who] });
  const fileForm = (/** @type {string} */ text, /** @type {string} */ name, /** @type {string} */ note = "") => {
    const f = new FormData();
    f.append("file", new File([text], name, { type: "text/plain" }));
    if (note) f.append("note", note);
    return f;
  };
  let systemId = "";
  let docId = "";
  const V1 = `Requirements, first draft ${tag}`;
  const V2 = `Requirements, after the client's review ${tag}`;

  beforeAll(async () => {
    backend = await testBackend(url);
    db = backend.sql;
    const [{ organization_id: source }] = await db`SELECT organization_id FROM tenancy_legacy`;
    const now = new Date().toISOString();
    const hash = await hashPassword(PASSWORD);
    await db.begin(async (/** @type {any} */ tx) => {
      await tx`INSERT INTO organizations (id, name, code, status, created_at, updated_at) VALUES (${org.id}, ${`Org ${org.code}`}, ${org.code}, 'active', ${now}, ${now})`;
      await tx`SELECT tenancy_seed_organization(${org.id}, ${source})`;
      await tx`INSERT INTO workspaces (id, organization_id, name, key, created_at, updated_at) VALUES (${ws}, ${org.id}, 'Projects', 'PRJ', ${now}, ${now})`;
      for (const [p, d] of Object.entries(people)) {
        await tx`INSERT INTO accounts (id, username, name, role, password_hash, organization_id, org_admin, email)
                 VALUES (${id(p)}, ${id(p)}, ${p}, ${d.role}, ${hash}, ${org.id}, ${d.orgAdmin}, ${`${p}-${tag}@example.test`})`;
        await tx`INSERT INTO workspace_members (organization_id, workspace_id, user_id, role, joined_at) VALUES (${org.id}, ${ws}, ${id(p)}, ${d.role}, ${now})`;
      }
    });
    api = workerClient(backend);
    for (const p of Object.keys(people)) cookie[p] = await api.signIn(id(p), PASSWORD);
    const p = await as("ada", "/api/systems", { method: "POST", body: { name: `Payroll ${tag}`, startedAt: "2026-11-01", key: "DOCV", lead: id("tom"), status: "WIP" } });
    expect(p.status, JSON.stringify(p.data)).toBe(201);
    systemId = p.data.id;
  }, SLOW);

  afterAll(async () => {
    if (!db) return;
    await db`UPDATE organizations SET status = 'archived', delete_after = '2000-01-01T00:00:00.000Z' WHERE id = ${org.id}`;
    await purgeDueOrganizations(backend.root);
    await backend.close();
  }, SLOW);

  it("an upload is version 1, fingerprinted, and the download says so", async () => {
    const r = await as("tom", `/api/systems/${systemId}/documents`, { method: "POST", form: fileForm(V1, "BRS.txt") });
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    docId = r.data.id;
    const [v] = await db`SELECT revision, event, sha256, by_id, content_id FROM document_versions WHERE document_id = ${docId}`;
    expect(v).toMatchObject({ revision: 1, event: "added", sha256: sha(V1), by_id: id("tom"), content_id: docId });
    const dl = await as("tom", `/api/documents/${docId}?download`);
    expect(dl.data).toBe(V1);
    expect(dl.headers.get("x-content-sha256")).toBe(sha(V1));
    expect(dl.headers.get("x-document-revision")).toBe("1");
  }, SLOW);

  it("a new version keeps the old one; the same file again is refused; someone not on the project can't add one", async () => {
    expect((await as("mia", `/api/documents/${docId}/versions`, { method: "POST", form: fileForm(V2, "BRS v2.txt") })).status).toBe(403);
    const r = await as("tom", `/api/documents/${docId}/versions`, { method: "POST", form: fileForm(V2, "BRS v2.txt", "After the client's review") });
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    expect(r.data.revision).toBe(2);
    expect((await as("tom", `/api/documents/${docId}/versions`, { method: "POST", form: fileForm(V2, "again.txt") })).status).toBe(409);
    // A different kind of file is a different document.
    expect((await as("tom", `/api/documents/${docId}/versions`, { method: "POST", form: fileForm("other", "BRS.pdf") })).data.code).toBe("version_type");
    // The current one is the new file; the name stays the document's.
    const cur = await as("tom", `/api/documents/${docId}?download`);
    expect(cur.data).toBe(V2);
    expect(cur.headers.get("x-document-revision")).toBe("2");
    const list = await as("mia", `/api/documents/${docId}/versions`);
    expect(list.status).toBe(200);
    expect(list.data.document).toMatchObject({ name: "BRS.txt", revision: 2 });
    expect(list.data.versions.map((/** @type {any} */ v) => [v.revision, v.event, v.byName, v.note ?? null])).toEqual([
      [2, "replaced", "tom", "After the client's review"],
      [1, "added", "tom", null],
    ]);
    // Version 1, with its own name and fingerprint.
    const old = await as("mia", `/api/document-versions/${list.data.versions[1].id}`);
    expect(old.data).toBe(V1);
    expect(old.headers.get("x-content-sha256")).toBe(sha(V1));
    expect(old.headers.get("content-disposition")).toContain(encodeURIComponent("BRS (v1).txt"));
    const [{ action }] = await db`SELECT action FROM activity WHERE action = 'document_version_added' AND target = ${systemId}`;
    expect(action).toBe("document_version_added");
  }, SLOW);

  it("removing a document keeps its history and its files, for those who manage projects or read the audit trail", async () => {
    const versions = (await as("tom", `/api/documents/${docId}/versions`)).data.versions;
    expect((await as("tom", `/api/documents/${docId}`, { method: "DELETE" })).status).toBe(200);
    expect((await as("tom", `/api/documents/${docId}/versions`)).status).toBe(404);
    const history = await as("ada", `/api/systems/${systemId}/document-history`);
    expect(history.status).toBe(200);
    expect(history.data.versions.filter((/** @type {any} */ v) => v.documentId === docId).map((/** @type {any} */ v) => [v.revision, v.event, v.byName])).toEqual([
      [2, "removed", "tom"],
      [2, "replaced", "tom"],
      [1, "added", "tom"],
    ]);
    expect((await as("ada", `/api/document-versions/${versions[1].id}`)).data).toBe(V1);
    // A developer doesn't read removed documents, nor the project's whole history.
    expect((await as("tom", `/api/document-versions/${versions[1].id}`)).status).toBe(404);
    expect((await as("tom", `/api/systems/${systemId}/document-history`)).status).toBe(403);
  }, SLOW);

  it("a signed-off version can't be replaced, and the history refuses changes", async () => {
    const r = await as("tom", `/api/systems/${systemId}/documents`, { method: "POST", form: fileForm("Signed BSS", "BSS.txt") });
    await db`UPDATE documents SET locked_at = ${new Date().toISOString()}, locked_by = ${id("ada")} WHERE id = ${r.data.id}`;
    expect((await as("tom", `/api/documents/${r.data.id}/versions`, { method: "POST", form: fileForm("Changed BSS", "BSS.txt") })).status).toBe(409);
    await expect(db`UPDATE document_versions SET name = 'Tampered' WHERE document_id = ${r.data.id}`).rejects.toThrow(/append-only/);
    await expect(db`DELETE FROM document_versions WHERE document_id = ${r.data.id}`).rejects.toThrow(/append-only/);
  }, SLOW);
});
