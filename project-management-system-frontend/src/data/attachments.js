// Files attached to a question for the assistant: what may be attached, how much, and which models can look at
// pictures. Shared by the panel (src/components/AskPanel.jsx) and the server (backend src/attachments.js).

export const ATTACH_LIMITS = {
  /** Files with one question (and carried by a conversation). */
  files: 4,
  /** One file, before it's sent (pictures are made smaller in the browser first). */
  fileBytes: 10 * 1024 * 1024,
  /** All of a question's files together. */
  totalBytes: 16 * 1024 * 1024,
  /** Text read from one document that the model gets. */
  charsPerFile: 24_000,
  /** Text read from all of a question's documents. */
  totalChars: 48_000,
  /** The longest side of a picture, in pixels, after the browser shrinks it. */
  imageSide: 1600,
};

const IMAGE_TYPES = /^image\/(png|jpe?g|webp|gif)$/;
const IMAGE_NAME = /\.(png|jpe?g|webp|gif)$/i;
const DOC_TYPES = /^(application\/(pdf|json|msword|vnd\.openxmlformats-officedocument\.(wordprocessingml|spreadsheetml)\.[a-z.]+|vnd\.ms-excel(\.[a-z.]+)?|vnd\.oasis\.opendocument\.(text|spreadsheet)|xml)|text\/(plain|markdown|x-markdown|csv|html|xml))$/;
const DOC_NAME = /\.(pdf|docx|xlsx|xlsm|xls|ods|odt|csv|txt|md|markdown|json|html?|xml)$/i;

/** What the file input offers. */
export const ACCEPT = "image/png,image/jpeg,image/webp,image/gif,.pdf,.docx,.xlsx,.xlsm,.xls,.ods,.odt,.csv,.txt,.md,.json,.html,.xml";

/**
 * Whether a file can be attached, and as what.
 * @param {string} name @param {string} mime
 * @returns {"image" | "document" | null}
 */
export function attachKind(name, mime) {
  const t = (mime || "").toLowerCase();
  if (IMAGE_TYPES.test(t) || (!t && IMAGE_NAME.test(name))) return "image";
  if (DOC_TYPES.test(t) || DOC_NAME.test(name)) return "document";
  return null;
}

/**
 * Whether a model can look at pictures itself (otherwise they're described to it in words first).
 * @param {{ model: string }} m
 */
export const seesImages = (m) => /llama-4|llama-3\.2-11b-vision|claude|gpt-4o|gpt-4\.1|gpt-5|gemini/i.test(m.model);

/** A size people read: 840 KB, 2.4 MB. @param {number} n */
export const fileSize = (n) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);
