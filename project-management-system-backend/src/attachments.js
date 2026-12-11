// Files attached to a question in the assistant panel: pictures, PDFs, Word and Excel files, text. Nothing is
// stored: each question carries its files, the server reads them for that answer only, and the panel sends them
// again with follow-ups (documents as the text read the first time, so they aren't converted twice).
//   - Documents become text (Workers AI toMarkdown; plain text as it is), clipped, and go to the model as data.
//   - Pictures go to the model as images when it can see them; otherwise toMarkdown describes them in words.
import { HttpError } from "./http";
import { fence, stripSecrets } from "../../project-management-system-frontend/src/data/assistant";
import { ATTACH_LIMITS, attachKind } from "../../project-management-system-frontend/src/data/attachments";

/**
 * @typedef {{ name: string; kind: "image" | "document"; mime: string; bytes?: Uint8Array; dataUrl?: string; text?: string }} Attachment
 * @typedef {{ name: string; kind: "image" | "document"; text?: string; dataUrl?: string; note?: string }} ReadAttachment
 */

/** base64 → bytes, or null when it isn't base64. @param {string} s */
function fromBase64(s) {
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/**
 * The attachments in a request, checked: how many, how big, which kinds.
 * @param {unknown} raw  [{ name, type, data (base64) } | { name, text }]
 * @returns {Attachment[]}
 */
export function parseAttachments(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new HttpError(400, "Attachments must be a list");
  if (raw.length > ATTACH_LIMITS.files) throw new HttpError(400, `Attach up to ${ATTACH_LIMITS.files} files at a time`);
  let total = 0;
  return raw.map((f) => {
    const name = String(f?.name ?? "").trim().replace(/[\r\n<>]/g, " ").slice(0, 120) || "file";
    // A document read earlier in the conversation comes back as its text.
    if (typeof f?.text === "string") {
      total += f.text.length;
      if (total > ATTACH_LIMITS.totalBytes) throw new HttpError(413, "The attachments are too large together");
      return { name, kind: "document", mime: "text/markdown", text: f.text.slice(0, ATTACH_LIMITS.charsPerFile) };
    }
    const mime = String(f?.type ?? "").toLowerCase().slice(0, 120);
    const kind = attachKind(name, mime);
    if (!kind) throw new HttpError(415, `${name}: that kind of file can't be read. Attach a picture, PDF, Word, Excel or text file`);
    const bytes = typeof f?.data === "string" ? fromBase64(f.data.replace(/^data:[^,]*,/, "")) : null;
    if (!bytes || !bytes.length) throw new HttpError(400, `${name}: the file is empty or couldn't be read`);
    if (bytes.length > ATTACH_LIMITS.fileBytes) throw new HttpError(413, `${name} is larger than ${ATTACH_LIMITS.fileBytes / 1024 / 1024} MB`);
    total += bytes.length;
    if (total > ATTACH_LIMITS.totalBytes) throw new HttpError(413, `The attachments are larger than ${ATTACH_LIMITS.totalBytes / 1024 / 1024} MB together`);
    return { name, kind, mime: mime || "application/octet-stream", bytes };
  });
}

/** @param {Uint8Array} bytes */
function toBase64(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Reads the attachments: documents to text, pictures to an image the model can see, or a description of one.
 * Never throws for one file: a file that can't be read says why.
 * @param {Pick<Ai, "toMarkdown">} ai
 * @param {Attachment[]} files
 * @param {{ seesImages: boolean }} o
 * @returns {Promise<ReadAttachment[]>}
 */
export async function readAttachments(ai, files, o) {
  let budget = ATTACH_LIMITS.totalChars;
  /** @type {ReadAttachment[]} */ const out = [];
  for (const f of files) {
    if (f.text !== undefined) {
      const text = f.text.slice(0, Math.max(0, budget));
      budget -= text.length;
      out.push({ name: f.name, kind: "document", text });
      continue;
    }
    const bytes = /** @type {Uint8Array} */ (f.bytes);
    if (f.kind === "image" && o.seesImages) {
      out.push({ name: f.name, kind: "image", dataUrl: `data:${f.mime};base64,${toBase64(bytes)}` });
      continue;
    }
    try {
      let text = "";
      if (f.kind === "document" && (/^(text\/(plain|markdown|csv|x-markdown)|application\/json)$/.test(f.mime) || /\.(txt|md|markdown|csv|json)$/i.test(f.name))) text = new TextDecoder().decode(bytes);
      else {
        if (!ai.toMarkdown) throw new Error("This server can't read files");
        const res = await ai.toMarkdown([{ name: f.name, blob: new Blob([bytes], { type: f.mime }) }]);
        const r = /** @type {any} */ (Array.isArray(res) ? res[0] : res);
        if (!r || r.format === "error") throw new Error(String(r?.error ?? "couldn't be converted"));
        text = String(r.data ?? "");
      }
      text = stripSecrets(text).slice(0, Math.min(ATTACH_LIMITS.charsPerFile, Math.max(0, budget)));
      budget -= text.length;
      out.push({ name: f.name, kind: f.kind, text, ...(text.trim() ? {} : { note: "No text could be found in it (a scan or a picture of text?)" }) });
    } catch (e) {
      console.error("reading an attachment failed", e);
      out.push({ name: f.name, kind: f.kind, text: "", note: "It couldn't be read" });
    }
  }
  return out;
}

/**
 * The question as the model gets it: the files' text, fenced as data, then the question; pictures as image parts.
 * @param {string} question
 * @param {ReadAttachment[]} files
 * @param {string} nonce
 * @returns {string | any[]}
 */
export function questionWithFiles(question, files, nonce) {
  if (!files.length) return question;
  const docs = files
    .filter((f) => !f.dataUrl)
    .map((f) => `File "${f.name}"${f.kind === "image" ? " (a picture, described in words)" : ""}${f.note ? `: ${f.note}` : ""}\n${f.text ? fence(f.text, nonce) : ""}`)
    .join("\n\n");
  const pictures = files.filter((f) => f.dataUrl);
  const text = [
    `I've attached ${files.length === 1 ? "a file" : `${files.length} files`}: ${files.map((f) => `"${f.name}"`).join(", ")}.`,
    docs,
    pictures.length ? `The picture${pictures.length === 1 ? " is" : "s are"} attached: ${pictures.map((f) => `"${f.name}"`).join(", ")}.` : "",
    `My question: ${question}`,
  ]
    .filter(Boolean)
    .join("\n\n");
  if (!pictures.length) return text;
  return [{ type: "text", text }, ...pictures.map((f) => ({ type: "image_url", image_url: { url: f.dataUrl } }))];
}

/** The text of what was read, for the figures check and for the panel to send again with follow-ups. @param {ReadAttachment[]} files */
export const attachmentText = (files) => files.map((f) => f.text ?? "").join("\n");
