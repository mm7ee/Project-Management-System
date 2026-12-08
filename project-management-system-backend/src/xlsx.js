// A small .xlsx writer: no dependency, enough for reports that read well in Excel. A workbook is a list of sheets;
// a sheet is a grid of cells. Beyond plain values it writes:
//   - styles (named ones below, or a spec: font, fill, border, number format, alignment), deduplicated;
//   - Excel tables (filter, sort, banded rows), frozen panes, merged cells, row heights, hidden sheets, tab colours;
//   - conditional formatting: data bars, colour scales, and rules on a cell's text or value;
//   - native charts (column, bar, line, doughnut) drawn from cells, with their values cached so every viewer shows them;
//   - pictures (PNG or JPEG), such as the organisation's logo;
//   - links (to PMS's pages) and formulas (with their value cached).
// Strings are shared (the sharedStrings part). The file is a ZIP of XML parts, written "stored" (uncompressed), which
// every spreadsheet program reads.

// ---------- ZIP (stored) ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
/**
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
/**
 * @param {{ name: string; data: Uint8Array }[]} files
 * @returns {Uint8Array}
 */
function zip(files) {
  const enc = new TextEncoder();
  /** @type {Uint8Array[]} */ const parts = [];
  /** @type {Uint8Array[]} */ const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true); // version needed
    local.setUint16(6, 0x0800, true); // UTF-8 names
    local.setUint16(8, 0, true); // stored
    local.setUint32(14, crc, true);
    local.setUint32(18, f.data.length, true);
    local.setUint32(22, f.data.length, true);
    local.setUint16(26, name.length, true);
    parts.push(new Uint8Array(local.buffer), name, f.data);
    const dir = new DataView(new ArrayBuffer(46));
    dir.setUint32(0, 0x02014b50, true);
    dir.setUint16(4, 20, true);
    dir.setUint16(6, 20, true);
    dir.setUint16(8, 0x0800, true);
    dir.setUint32(16, crc, true);
    dir.setUint32(20, f.data.length, true);
    dir.setUint32(24, f.data.length, true);
    dir.setUint16(28, name.length, true);
    dir.setUint32(42, offset, true);
    central.push(new Uint8Array(dir.buffer), name);
    offset += 30 + name.length + f.data.length;
  }
  const dirSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, dirSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  all.reduce((at, p) => (out.set(p, at), at + p.length), 0);
  return out;
}

// ---------- helpers ----------
/** Text safe for XML: escaped, and without the control characters XML 1.0 forbids. */
export const xmlText =
  /** @param {string} s
   * @returns {string}
   */ (s) =>
    s
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
/**
 * A1-style column letters: 0 → A, 26 → AA.
 * @param {number} i
 * @returns {string}
 */
export function columnName(i) {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
/** "B3" from 0-based column and row. @param {number} c @param {number} r */
export const cellRef = (c, r) => `${columnName(c)}${r + 1}`;
/** An absolute range on a sheet, for charts and formulas: 'Chart data'!$A$2:$A$5. @param {string} sheet @param {number} c1 @param {number} r1 @param {number} c2 @param {number} r2 */
export const sheetRange = (sheet, c1, r1, c2, r2) => `'${sheet.replace(/'/g, "''")}'!$${columnName(c1)}$${r1 + 1}:$${columnName(c2)}$${r2 + 1}`;
/**
 * An ISO date (2026-11-24, or a full timestamp) as Excel's date number, or null.
 * @param {string | null | undefined} iso
 * @returns {number | null}
 */
export function excelDate(iso) {
  if (!iso) return null;
  const t = Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso);
  if (!Number.isFinite(t)) return null;
  return Math.round((t / 86_400_000 + 25569) * 100000) / 100000;
}
/**
 * Sheet names: no []:*?/\ and at most 31 characters, unique within the book.
 * @param {string[]} names
 * @returns {string[]}
 */
function sheetNames(names) {
  const used = /** @type {Set<string>} */ (new Set());
  return names.map((n) => {
    const base = (n.replace(/[[\]:*?/\\]/g, " ").trim() || "Sheet").slice(0, 31);
    let name = base;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${base.slice(0, 28)} ${i}`;
    used.add(name.toLowerCase());
    return name;
  });
}

// ---------- styles ----------
/** The report palette: PMS navy, Omnicontact blue, and the health colours. */
export const PALETTE = { navy: "153D77", blue: "1F63B8", sky: "EAF1FB", ink: "1C2B45", muted: "6B7A90", line: "D9E1EC", red: "C0392B", redTint: "FDE2E1", amber: "B9770E", amberTint: "FFF1D6", green: "1E8449", greenTint: "E3F5E9", grey: "8A94A6", greyTint: "F2F4F7", white: "FFFFFF" };
const P = PALETTE;
/** @type {Record<string, StyleSpec>} */
export const STYLES = {
  title: { font: { b: true, sz: 20, color: P.navy } },
  subtitle: { font: { sz: 11, color: P.muted } },
  section: { font: { b: true, sz: 13, color: P.navy }, border: { bottom: P.blue } },
  header: { font: { b: true, color: P.white }, fill: P.navy, valign: "center", wrap: true },
  bold: { font: { b: true } },
  muted: { font: { color: P.muted } },
  note: { font: { i: true, sz: 10, color: P.muted }, wrap: true },
  wrap: { wrap: true, valign: "top" },
  int: { numFmt: "#,##0" },
  dec1: { numFmt: "#,##0.0" },
  pct: { numFmt: '0"%"' },
  signedPct: { numFmt: '+0"%";-0"%";0"%"' },
  signed: { numFmt: "+0;-0;0" },
  date: { numFmt: "d mmm yyyy" },
  link: { font: { u: true, color: P.blue } },
  kpiValue: { font: { b: true, sz: 24, color: P.navy }, fill: P.sky, align: "center", valign: "center", border: { top: P.line, left: P.line, right: P.line } },
  kpiLabel: { font: { sz: 10, color: P.muted }, fill: P.sky, align: "center", valign: "top", wrap: true, border: { bottom: P.line, left: P.line, right: P.line } },
  kpiRed: { font: { b: true, sz: 24, color: P.red }, fill: P.redTint, align: "center", valign: "center", border: { top: P.line, left: P.line, right: P.line } },
  kpiRedLabel: { font: { sz: 10, color: P.red }, fill: P.redTint, align: "center", valign: "top", wrap: true, border: { bottom: P.line, left: P.line, right: P.line } },
  kpiAmber: { font: { b: true, sz: 24, color: P.amber }, fill: P.amberTint, align: "center", valign: "center", border: { top: P.line, left: P.line, right: P.line } },
  kpiAmberLabel: { font: { sz: 10, color: P.amber }, fill: P.amberTint, align: "center", valign: "top", wrap: true, border: { bottom: P.line, left: P.line, right: P.line } },
  kpiGreen: { font: { b: true, sz: 24, color: P.green }, fill: P.greenTint, align: "center", valign: "center", border: { top: P.line, left: P.line, right: P.line } },
  kpiGreenLabel: { font: { sz: 10, color: P.green }, fill: P.greenTint, align: "center", valign: "top", wrap: true, border: { bottom: P.line, left: P.line, right: P.line } },
  high: { font: { b: true, color: P.red }, fill: P.redTint, align: "center", valign: "top" },
  medium: { font: { b: true, color: P.amber }, fill: P.amberTint, align: "center", valign: "top" },
  low: { font: { b: true, color: P.green }, fill: P.greenTint, align: "center", valign: "top" },
  info: { font: { b: true, color: P.blue }, fill: P.sky, align: "center", valign: "top" },
};
/** Conditional formats' looks (dxf: only font colour and fill). @type {Record<string, { color: string; fill: string; b?: boolean }>} */
export const MARKS = {
  red: { color: P.red, fill: P.redTint, b: true },
  amber: { color: P.amber, fill: P.amberTint, b: true },
  green: { color: P.green, fill: P.greenTint, b: true },
  grey: { color: P.grey, fill: P.greyTint },
};

/** Collects fonts, fills, borders, number formats and cell formats as cells ask for them. */
class StyleBook {
  constructor() {
    /** @type {string[]} */ this.fonts = ['<font><sz val="11"/><color rgb="FF1C2B45"/><name val="Calibri"/><family val="2"/></font>'];
    /** @type {string[]} */ this.fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
    /** @type {string[]} */ this.borders = ["<border><left/><right/><top/><bottom/><diagonal/></border>"];
    /** @type {Map<string, number>} */ this.numFmts = new Map();
    /** @type {string[]} */ this.xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
    /** @type {Map<string, number>} */ this.seen = new Map();
    /** @type {string[]} */ this.dxfs = [];
    /** @type {Map<string, number>} */ this.dxfSeen = new Map();
  }
  /** @param {string[]} list @param {string} xml */
  static index(list, xml) {
    const i = list.indexOf(xml);
    return i >= 0 ? i : list.push(xml) - 1;
  }
  /** @param {StyleSpec | string | undefined} s @returns {number} */
  id(s) {
    if (!s) return 0;
    const spec = typeof s === "string" ? STYLES[s] : s;
    if (!spec) return 0;
    const key = JSON.stringify(spec);
    const known = this.seen.get(key);
    if (known !== undefined) return known;
    const f = spec.font ?? {};
    const font = `<font>${f.b ? "<b/>" : ""}${f.i ? "<i/>" : ""}${f.u ? '<u val="single"/>' : ""}<sz val="${f.sz ?? 11}"/><color rgb="FF${f.color ?? P.ink}"/><name val="Calibri"/><family val="2"/></font>`;
    const fontId = StyleBook.index(this.fonts, font);
    const fillId = spec.fill ? StyleBook.index(this.fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${spec.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const b = spec.border ?? {};
    const side = /** @param {string} name @param {string | undefined} c */ (name, c) => (c ? `<${name} style="${name === "bottom" && spec.border?.thick ? "medium" : "thin"}"><color rgb="FF${c}"/></${name}>` : `<${name}/>`);
    const borderId = spec.border ? StyleBook.index(this.borders, `<border>${side("left", b.left)}${side("right", b.right)}${side("top", b.top)}${side("bottom", b.bottom)}<diagonal/></border>`) : 0;
    let numFmtId = 0;
    if (spec.numFmt) {
      const builtIn = /** @type {Record<string, number>} */ ({ "0": 1, "0.00": 2, "#,##0": 3, "#,##0.00": 4, "0%": 9, "0.00%": 10 })[spec.numFmt];
      if (builtIn !== undefined) numFmtId = builtIn;
      else {
        if (!this.numFmts.has(spec.numFmt)) this.numFmts.set(spec.numFmt, 164 + this.numFmts.size);
        numFmtId = /** @type {number} */ (this.numFmts.get(spec.numFmt));
      }
    }
    const align = spec.align || spec.valign || spec.wrap || spec.indent ? `<alignment${spec.align ? ` horizontal="${spec.align}"` : ""}${spec.valign ? ` vertical="${spec.valign}"` : ""}${spec.wrap ? ' wrapText="1"' : ""}${spec.indent ? ` indent="${spec.indent}"` : ""}/>` : "";
    const xf = `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"${numFmtId ? ' applyNumberFormat="1"' : ""}${fontId ? ' applyFont="1"' : ""}${fillId ? ' applyFill="1"' : ""}${borderId ? ' applyBorder="1"' : ""}${align ? ' applyAlignment="1">' + align + "</xf>" : "/>"}`;
    const id = this.xfs.push(xf) - 1;
    this.seen.set(key, id);
    return id;
  }
  /** A conditional format's look. @param {keyof typeof MARKS} mark @returns {number} */
  dxf(mark) {
    const known = this.dxfSeen.get(mark);
    if (known !== undefined) return known;
    const m = MARKS[mark];
    const id = this.dxfs.push(`<dxf><font>${m.b ? "<b/>" : ""}<color rgb="FF${m.color}"/></font><fill><patternFill patternType="solid"><fgColor rgb="FF${m.fill}"/><bgColor rgb="FF${m.fill}"/></patternFill></fill></dxf>`) - 1;
    this.dxfSeen.set(mark, id);
    return id;
  }
  xml() {
    const fmts = [...this.numFmts].map(([code, id]) => `<numFmt numFmtId="${id}" formatCode="${xmlText(code)}"/>`).join("");
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
      (fmts ? `<numFmts count="${this.numFmts.size}">${fmts}</numFmts>` : "") +
      `<fonts count="${this.fonts.length}">${this.fonts.join("")}</fonts>` +
      `<fills count="${this.fills.length}">${this.fills.join("")}</fills>` +
      `<borders count="${this.borders.length}">${this.borders.join("")}</borders>` +
      `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
      `<cellXfs count="${this.xfs.length}">${this.xfs.join("")}</cellXfs>` +
      `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
      `<dxfs count="${this.dxfs.length}">${this.dxfs.join("")}</dxfs>` +
      `<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>` +
      `</styleSheet>`
    );
  }
}

/** Shared strings: each distinct text once. */
class StringBook {
  constructor() {
    /** @type {Map<string, number>} */ this.ids = new Map();
    this.count = 0;
  }
  /** @param {string} s */
  id(s) {
    this.count++;
    const known = this.ids.get(s);
    if (known !== undefined) return known;
    const id = this.ids.size;
    this.ids.set(s, id);
    return id;
  }
  xml() {
    return (
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${this.count}" uniqueCount="${this.ids.size}">` +
      [...this.ids.keys()].map((s) => `<si><t xml:space="preserve">${xmlText(s)}</t></si>`).join("") +
      `</sst>`
    );
  }
}

// ---------- charts ----------
/**
 * The values a chart reads, cached in the chart so every viewer draws it straight away.
 * @param {Sheet[]} sheets  with their final names
 * @param {string} ref  'Sheet'!$A$2:$A$5
 * @returns {(string | number | null)[]}
 */
function valuesAt(sheets, ref) {
  const m = ref.match(/^'((?:[^']|'')+)'!\$([A-Z]+)\$(\d+):\$([A-Z]+)\$(\d+)$/);
  if (!m) return [];
  const sheet = sheets.find((s) => s.name === m[1].replace(/''/g, "'"));
  if (!sheet) return [];
  const col = (/** @type {string} */ letters) => [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const [c1, r1, c2, r2] = [col(m[2]), Number(m[3]) - 1, col(m[4]), Number(m[5]) - 1];
  /** @type {(string | number | null)[]} */ const out = [];
  for (let r = r1; r <= r2; r++)
    for (let c = c1; c <= c2; c++) {
      const cell = sheet.rows[r]?.[c];
      const v = cell !== null && typeof cell === "object" ? cell.v : cell;
      out.push(v === undefined || v === "" ? null : v);
    }
  return out;
}
/** @param {string} ref @param {(string | number | null)[]} vals */
const strRef = (ref, vals) =>
  `<c:strRef><c:f>${xmlText(ref)}</c:f><c:strCache><c:ptCount val="${vals.length}"/>${vals.map((v, i) => (v === null ? "" : `<c:pt idx="${i}"><c:v>${xmlText(String(v))}</c:v></c:pt>`)).join("")}</c:strCache></c:strRef>`;
/** @param {string} ref @param {(string | number | null)[]} vals @param {string} [fmt] */
const numRef = (ref, vals, fmt = "General") =>
  `<c:numRef><c:f>${xmlText(ref)}</c:f><c:numCache><c:formatCode>${xmlText(fmt)}</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => (typeof v === "number" ? `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>` : "")).join("")}</c:numCache></c:numRef>`;
/** @param {string} color */
const fill = (color) => `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;
/** Text properties: size in points, colour. @param {number} sz @param {string} [color] @param {boolean} [b] */
const txPr = (sz, color = P.muted, b = false) => `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="${sz * 100}" b="${b ? 1 : 0}">${fill(color)}</a:defRPr></a:pPr><a:endParaRPr lang="en-GB"/></a:p></c:txPr>`;
/** @param {string} text */
const chartTitle = (text) =>
  `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1300" b="1">${fill(P.navy)}</a:defRPr></a:pPr><a:r><a:rPr lang="en-GB" sz="1300" b="1">${fill(P.navy)}</a:rPr><a:t>${xmlText(text)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
/** Data labels: values (and percentages for a doughnut). @param {boolean} show @param {boolean} [percent] */
const dLbls = (show, percent = false) =>
  `<c:dLbls>${show ? txPr(9, P.ink, true) : ""}<c:showLegendKey val="0"/><c:showVal val="${show && !percent ? 1 : 0}"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="${show && percent ? 1 : 0}"/><c:showBubbleSize val="0"/>${percent ? '<c:showLeaderLines val="0"/>' : ""}</c:dLbls>`;
/** Axes for a column, bar or line chart. @param {boolean} horizontal @param {string} [numFmt] @param {number} [max] the value axis' top */
const axes = (horizontal, numFmt = "General", max) =>
  `<c:catAx><c:axId val="500"/><c:scaling><c:orientation val="${horizontal ? "maxMin" : "minMax"}"/></c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? "l" : "b"}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln w="9525">${fill(P.line)}</a:ln></c:spPr>${txPr(9)}<c:crossAx val="600"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>` +
  `<c:valAx><c:axId val="600"/><c:scaling><c:orientation val="minMax"/>${max !== undefined ? `<c:max val="${max}"/><c:min val="0"/>` : ""}</c:scaling><c:delete val="0"/><c:axPos val="${horizontal ? "b" : "l"}"/><c:majorGridlines><c:spPr><a:ln w="9525">${fill("EEF2F7")}</a:ln></c:spPr></c:majorGridlines><c:numFmt formatCode="${xmlText(numFmt)}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${txPr(9)}<c:crossAx val="500"/><c:crosses val="${horizontal ? "max" : "autoZero"}"/><c:crossBetween val="between"/></c:valAx>`;
/**
 * A chart's XML.
 * @param {Chart} ch
 * @param {Sheet[]} sheets
 * @returns {string}
 */
function chartXml(ch, sheets) {
  const cats = valuesAt(sheets, ch.categories);
  const head = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:roundedCorners val="0"/><c:chart>${chartTitle(ch.title)}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>`;
  const legend = ch.legend === false ? "" : `<c:legend><c:legendPos val="${ch.type === "doughnut" ? "r" : "b"}"/><c:overlay val="0"/>${txPr(9, P.ink)}</c:legend>`;
  const tail = `</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr>${fill(P.white)}<a:ln w="9525">${fill(P.line)}</a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr><a:latin typeface="Calibri"/></a:defRPr></a:pPr><a:endParaRPr lang="en-GB"/></a:p></c:txPr></c:chartSpace>`;
  if (ch.type === "doughnut") {
    const s = ch.series[0];
    const vals = valuesAt(sheets, s.values);
    const pts = (s.pointColors ?? []).map((c, i) => `<c:dPt><c:idx val="${i}"/><c:bubble3D val="0"/><c:spPr>${fill(c ?? P.navy)}<a:ln w="19050">${fill(P.white)}</a:ln></c:spPr></c:dPt>`).join("");
    return (
      head +
      `<c:doughnutChart><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>${xmlText(s.name)}</c:v></c:tx>${pts}${dLbls(ch.labels !== false, ch.percent)}<c:cat>${strRef(ch.categories, cats)}</c:cat><c:val>${numRef(s.values, vals)}</c:val></c:ser><c:firstSliceAng val="0"/><c:holeSize val="58"/></c:doughnutChart>` +
      tail
    );
  }
  const series = ch.series
    .map((s, i) => {
      const vals = valuesAt(sheets, s.values);
      const look =
        ch.type === "line"
          ? `<c:spPr><a:ln w="28575" cap="rnd">${fill(s.color)}<a:round/></a:ln></c:spPr><c:marker><c:symbol val="circle"/><c:size val="5"/><c:spPr>${fill(s.color)}<a:ln>${fill(s.color)}</a:ln></c:spPr></c:marker>`
          : `<c:spPr>${fill(s.color)}</c:spPr><c:invertIfNegative val="0"/>`;
      const pts = (s.pointColors ?? [])
        .map((c, j) => (c ? `<c:dPt><c:idx val="${j}"/>${ch.type === "line" ? "" : '<c:invertIfNegative val="0"/><c:bubble3D val="0"/>'}<c:spPr>${fill(c)}</c:spPr></c:dPt>` : ""))
        .join("");
      return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${xmlText(s.name)}</c:v></c:tx>${look}${pts}${dLbls(!!ch.labels)}<c:cat>${strRef(ch.categories, cats)}</c:cat><c:val>${numRef(s.values, vals)}</c:val>${ch.type === "line" ? '<c:smooth val="0"/>' : ""}</c:ser>`;
    })
    .join("");
  if (ch.type === "line") return head + `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/><c:axId val="500"/><c:axId val="600"/></c:lineChart>` + axes(false, ch.numFmt, ch.max) + tail;
  const horizontal = ch.type === "bar";
  const grouping = ch.stacked ? "stacked" : "clustered";
  return (
    head +
    `<c:barChart><c:barDir val="${horizontal ? "bar" : "col"}"/><c:grouping val="${grouping}"/><c:varyColors val="0"/>${series}<c:gapWidth val="${ch.gapWidth ?? 60}"/>${ch.stacked ? '<c:overlap val="100"/>' : ""}<c:axId val="500"/><c:axId val="600"/></c:barChart>` +
    axes(horizontal, ch.numFmt, ch.max) +
    tail
  );
}

// ---------- sheets ----------
/**
 * @param {Sheet} s
 * @param {number} index  0-based, for the sheet's own parts
 * @param {{ styles: StyleBook; strings: StringBook; tableIds: { next: number } }} book
 * @returns {{ xml: string; rels: string[]; tables: { name: string; xml: string }[]; drawing: boolean }}
 */
function sheetXml(s, index, book) {
  const header = s.header !== false && s.rows.length > 0;
  const cols = Math.max(1, ...s.rows.map((r) => r.length));
  const plain = (/** @type {Cell} */ c) => (c !== null && typeof c === "object" ? c.v : c);
  const widths = s.widths ?? Array.from({ length: cols }, (_, c) => Math.min(60, Math.max(9, ...s.rows.slice(0, 500).map((r) => String(plain(r[c]) ?? "").length + 2))));
  /** @type {string[]} */ const links = [];
  /** @type {string[]} */ const rels = [];
  const headerStyle = book.styles.id("header");
  const colStyles = (s.columnStyles ?? []).map((st) => (st ? book.styles.id(st) : 0));
  const rows = s.rows
    .map((r, ri) => {
      const cells = r
        .map((raw, ci) => {
          const cell = raw !== null && typeof raw === "object" ? raw : { v: raw };
          const ref = cellRef(ci, ri);
          const style = cell.style ? book.styles.id(cell.style) : header && ri === 0 ? headerStyle : ri > 0 || !header ? (colStyles[ci] ?? 0) : 0;
          const sAttr = style ? ` s="${style}"` : "";
          if (cell.link) {
            rels.push(`<Relationship Id="rIdL${links.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${xmlText(cell.link)}" TargetMode="External"/>`);
            links.push(`<hyperlink ref="${ref}" r:id="rIdL${links.length + 1}"/>`);
          }
          const v = cell.v;
          if (cell.f) {
            const cached = typeof v === "number" && Number.isFinite(v) ? `<v>${v}</v>` : v === null || v === undefined || v === "" ? "" : `<v>${xmlText(String(v))}</v>`;
            return `<c r="${ref}"${sAttr}${typeof v === "string" ? ' t="str"' : ""}><f>${xmlText(cell.f)}</f>${cached}</c>`;
          }
          if (v === null || v === undefined || v === "") return sAttr ? `<c r="${ref}"${sAttr}/>` : "";
          if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"${sAttr}><v>${v}</v></c>`;
          return `<c r="${ref}"${sAttr} t="s"><v>${book.strings.id(String(v))}</v></c>`;
        })
        .join("");
      const h = s.rowHeights?.[ri];
      return `<row r="${ri + 1}"${h ? ` ht="${h}" customHeight="1"` : ""}>${cells}</row>`;
    })
    .join("");
  const last = cellRef(cols - 1, Math.max(0, s.rows.length - 1));
  // An Excel table over the header and its rows (filter, sort, banding), when it has rows; else a plain filter.
  /** @type {{ name: string; xml: string }[]} */ const tables = [];
  const tableRows = s.table ? Math.min(s.tableRows ?? s.rows.length, s.rows.length) : 0;
  if (s.table && header && tableRows > 1) {
    const tcols = Math.max(1, (s.rows[0] ?? []).length);
    const tlast = cellRef(tcols - 1, tableRows - 1);
    const id = book.tableIds.next++;
    const names = /** @type {Set<string>} */ (new Set());
    const heads = (s.rows[0] ?? []).slice(0, tcols).map((c, i) => {
      let n = String(plain(c) ?? `Column ${i + 1}`).trim() || `Column ${i + 1}`;
      for (let k = 2; names.has(n.toLowerCase()); k++) n = `${String(plain(c))} ${k}`;
      names.add(n.toLowerCase());
      return n;
    });
    const tname = `${String(s.table).replace(/[^A-Za-z0-9_]/g, "")}${id}`;
    tables.push({
      name: `table${id}.xml`,
      xml:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><table xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" id="${id}" name="${tname}" displayName="${tname}" ref="A1:${tlast}" totalsRowShown="0">` +
        `<autoFilter ref="A1:${tlast}"/><tableColumns count="${heads.length}">${heads.map((h, i) => `<tableColumn id="${i + 1}" name="${xmlText(h)}"/>`).join("")}</tableColumns>` +
        `<tableStyleInfo name="${s.tableStyle ?? "TableStyleMedium2"}" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`,
    });
  }
  const freeze = s.freeze ?? (header ? { row: 1, col: 0 } : null);
  const pane = freeze && (freeze.row || freeze.col)
    ? `<pane${freeze.col ? ` xSplit="${freeze.col}"` : ""}${freeze.row ? ` ySplit="${freeze.row}"` : ""} topLeftCell="${cellRef(freeze.col, freeze.row)}" activePane="${freeze.row && freeze.col ? "bottomRight" : freeze.row ? "bottomLeft" : "topRight"}" state="frozen"/>`
    : "";
  const view = `<sheetViews><sheetView workbookViewId="0"${s.gridLines === false ? ' showGridLines="0"' : ""}${index === 0 ? ' tabSelected="1"' : ""}${s.zoom ? ` zoomScale="${s.zoom}" zoomScaleNormal="${s.zoom}"` : ""}>${pane}</sheetView></sheetViews>`;
  const merges = s.merges?.length ? `<mergeCells count="${s.merges.length}">${s.merges.map((m) => `<mergeCell ref="${m}"/>`).join("")}</mergeCells>` : "";
  let priority = 1;
  const conditional = (s.conditional ?? [])
    .map((c) => {
      if (c.type === "dataBar")
        return `<conditionalFormatting sqref="${c.ref}"><cfRule type="dataBar" priority="${priority++}"><dataBar><cfvo type="${c.max !== undefined ? "num" : "min"}" val="0"/><cfvo type="${c.max !== undefined ? "num" : "max"}"${c.max !== undefined ? ` val="${c.max}"` : ""}/><color rgb="FF${c.color ?? P.blue}"/></dataBar></cfRule></conditionalFormatting>`;
      if (c.type === "colorScale") {
        const [lo, mid, hi] = c.colors ?? [P.greenTint, P.amberTint, P.redTint];
        return `<conditionalFormatting sqref="${c.ref}"><cfRule type="colorScale" priority="${priority++}"><colorScale><cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="max"/><color rgb="FF${lo}"/><color rgb="FF${mid}"/><color rgb="FF${hi}"/></colorScale></cfRule></conditionalFormatting>`;
      }
      const dxf = book.styles.dxf(c.mark ?? "red");
      const first = c.ref.split(":")[0].split(" ")[0];
      if (c.type === "text")
        return `<conditionalFormatting sqref="${c.ref}"><cfRule type="containsText" dxfId="${dxf}" priority="${priority++}" operator="containsText" text="${xmlText(c.text ?? "")}"><formula>NOT(ISERROR(SEARCH("${xmlText((c.text ?? "").replace(/"/g, '""'))}",${first})))</formula></cfRule></conditionalFormatting>`;
      return `<conditionalFormatting sqref="${c.ref}"><cfRule type="cellIs" dxfId="${dxf}" priority="${priority++}" operator="${c.operator ?? "greaterThan"}"><formula>${c.value ?? 0}</formula></cfRule></conditionalFormatting>`;
    })
    .join("");
  const hyperlinks = links.length ? `<hyperlinks>${links.join("")}</hyperlinks>` : "";
  const drawing = !!s.charts?.length || !!s.images?.length;
  if (drawing) rels.push(`<Relationship Id="rIdD1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${index + 1}.xml"/>`);
  tables.forEach((t, i) => rels.push(`<Relationship Id="rIdT${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/table" Target="../tables/${t.name}"/>`));
  const sheetPr = s.tabColor ? `<sheetPr><tabColor rgb="FF${s.tabColor}"/></sheetPr>` : "";
  const xml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
    sheetPr +
    `<dimension ref="A1:${last}"/>` +
    view +
    `<sheetFormatPr defaultRowHeight="15"/>` +
    `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols>` +
    `<sheetData>${rows}</sheetData>` +
    (header && !tables.length && s.filter !== false && s.rows.length > 1 ? `<autoFilter ref="A1:${last}"/>` : "") +
    merges +
    conditional +
    hyperlinks +
    `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>` +
    `<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>` +
    (drawing ? `<drawing r:id="rIdD1"/>` : "") +
    (tables.length ? `<tableParts count="${tables.length}">${tables.map((_, i) => `<tablePart r:id="rIdT${i + 1}"/>`).join("")}</tableParts>` : "") +
    `</worksheet>`;
  return { xml, rels, tables, drawing };
}

const EMU = 9525; // per pixel
/**
 * The drawing that places a sheet's charts and pictures, and its relationships to them.
 * @param {Chart[]} charts @param {number} firstChart  the number of the sheet's first chart part
 * @param {Picture[]} images @param {number} firstImage  the number of the sheet's first media part
 */
function drawingXml(charts, firstChart, images = [], firstImage = 1) {
  const pictures = images
    .map(
      (p, j) =>
        `<xdr:oneCellAnchor><xdr:from><xdr:col>${p.at.col}</xdr:col><xdr:colOff>${Math.round((p.at.dx ?? 0) * EMU)}</xdr:colOff><xdr:row>${p.at.row}</xdr:row><xdr:rowOff>${Math.round((p.at.dy ?? 0) * EMU)}</xdr:rowOff></xdr:from>` +
        `<xdr:ext cx="${Math.round(p.w * EMU)}" cy="${Math.round(p.h * EMU)}"/>` +
        `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${charts.length + j + 2}" name="${xmlText(p.name)}" descr="${xmlText(p.name)}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
        `<xdr:blipFill><a:blip r:embed="rIdI${j + 1}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
        `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${Math.round(p.w * EMU)}" cy="${Math.round(p.h * EMU)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`,
    )
    .join("");
  const anchors = charts
    .map(
      (ch, i) =>
        `<xdr:twoCellAnchor editAs="oneCell"><xdr:from><xdr:col>${ch.at.col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${ch.at.row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from>` +
        `<xdr:to><xdr:col>${ch.at.col + ch.at.cols}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${ch.at.row + ch.at.rows}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to>` +
        `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="${xmlText(ch.title)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm>` +
        `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rIdC${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`,
    )
    .join("");
  return {
    xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${anchors}${pictures}</xdr:wsDr>`,
    rels:
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      charts.map((_, i) => `<Relationship Id="rIdC${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="../charts/chart${firstChart + i}.xml"/>`).join("") +
      images.map((p, j) => `<Relationship Id="rIdI${j + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image${firstImage + j}.${p.type}"/>`).join("") +
      `</Relationships>`,
  };
}

/**
 * The workbook as .xlsx bytes.
 * @param {Sheet[]} input
 * @param {{ title?: string; author?: string }} [meta]
 * @returns {Uint8Array}
 */
export function xlsx(input, meta = {}) {
  const enc = new TextEncoder();
  const names = sheetNames(input.map((s) => s.name));
  const sheets = input.map((s, i) => ({ ...s, name: names[i] }));
  const book = { styles: new StyleBook(), strings: new StringBook(), tableIds: { next: 1 } };
  /** @type {{ name: string; data: Uint8Array }[]} */ const parts = [];
  /** @type {string[]} */ const overrides = [];
  let chartNo = 1;
  let imageNo = 1;
  sheets.forEach((s, i) => {
    const out = sheetXml(s, i, book);
    parts.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: enc.encode(out.xml) });
    overrides.push(`<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`);
    if (out.rels.length) parts.push({ name: `xl/worksheets/_rels/sheet${i + 1}.xml.rels`, data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${out.rels.join("")}</Relationships>`) });
    for (const t of out.tables) {
      parts.push({ name: `xl/tables/${t.name}`, data: enc.encode(t.xml) });
      overrides.push(`<Override PartName="/xl/tables/${t.name}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/>`);
    }
    if (out.drawing) {
      const images = s.images ?? [];
      const d = drawingXml(s.charts ?? [], chartNo, images, imageNo);
      parts.push({ name: `xl/drawings/drawing${i + 1}.xml`, data: enc.encode(d.xml) }, { name: `xl/drawings/_rels/drawing${i + 1}.xml.rels`, data: enc.encode(d.rels) });
      overrides.push(`<Override PartName="/xl/drawings/drawing${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`);
      for (const p of images) parts.push({ name: `xl/media/image${imageNo++}.${p.type}`, data: p.data });
      for (const ch of s.charts ?? []) {
        parts.push({ name: `xl/charts/chart${chartNo}.xml`, data: enc.encode(chartXml(ch, sheets)) });
        overrides.push(`<Override PartName="/xl/charts/chart${chartNo}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`);
        chartNo++;
      }
    }
  });
  const now = new Date().toISOString().replace(/\.\d+Z$/, "Z");
  /** @type {{ name: string; data: Uint8Array }[]} */ const files = [
    {
      name: "[Content_Types].xml",
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/>` +
          `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
          `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
          `<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>` +
          `<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>` +
          overrides.join("") +
          `</Types>`,
      ),
    },
    {
      name: "_rels/.rels",
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
          `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
      ),
    },
    {
      name: "docProps/core.xml",
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">` +
          `<dc:title>${xmlText(meta.title ?? "Report")}</dc:title><dc:creator>${xmlText(meta.author ?? "PMS")}</dc:creator>` +
          `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`,
      ),
    },
    {
      name: "xl/workbook.xml",
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          `<bookViews><workbookView activeTab="0"/></bookViews><sheets>` +
          sheets.map((s, i) => `<sheet name="${xmlText(s.name)}" sheetId="${i + 1}"${s.hidden ? ' state="hidden"' : ""} r:id="rId${i + 1}"/>`).join("") +
          `</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
      ),
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      data: enc.encode(
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("") +
          `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
          `<Relationship Id="rId${sheets.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>`,
      ),
    },
    // Written after the sheets, which add the styles and strings they use.
    { name: "xl/styles.xml", data: enc.encode(book.styles.xml()) },
    { name: "xl/sharedStrings.xml", data: enc.encode(book.strings.xml()) },
    ...parts,
  ];
  return zip(files);
}
/** @typedef {string | number | null | undefined} Value */
/**
 * A cell: a plain value, or one with a style, a link (opened from Excel) or a formula (its value cached in `v`).
 * @typedef {Value | { v: Value; style?: string | StyleSpec; link?: string; f?: string }} Cell
 */
/**
 * @typedef {Object} StyleSpec
 * @property {{ b?: boolean; i?: boolean; u?: boolean; sz?: number; color?: string }} [font]
 * @property {string} [fill]  RRGGBB
 * @property {{ top?: string; bottom?: string; left?: string; right?: string; thick?: boolean }} [border]  colours
 * @property {string} [numFmt]
 * @property {"left" | "center" | "right"} [align]
 * @property {"top" | "center" | "bottom"} [valign]
 * @property {boolean} [wrap]
 * @property {number} [indent]
 */
/**
 * A chart, drawn from cells on any sheet (ranges as sheetRange() writes them).
 * @typedef {Object} Chart
 * @property {"column" | "bar" | "line" | "doughnut"} type  bar: horizontal bars
 * @property {string} title
 * @property {string} categories
 * @property {{ name: string; values: string; color: string; pointColors?: (string | null)[] }[]} series
 * @property {{ col: number; row: number; cols: number; rows: number }} at  where it sits: top-left cell and size in cells
 * @property {boolean} [stacked]
 * @property {boolean} [labels]  values on the bars or slices
 * @property {boolean} [percent]  a doughnut's labels as percentages
 * @property {boolean} [legend]  default true
 * @property {string} [numFmt]  the value axis' format
 * @property {number} [max]  the value axis' top (from 0)
 * @property {number} [gapWidth]
 */
/**
 * A picture placed on a sheet, at its natural shape: its top-left corner in a cell (and pixels in from it), its size
 * in pixels.
 * @typedef {Object} Picture
 * @property {string} name  its description, for screen readers
 * @property {Uint8Array} data
 * @property {"png" | "jpeg"} type
 * @property {number} w
 * @property {number} h
 * @property {{ col: number; row: number; dx?: number; dy?: number }} at
 */
/**
 * @typedef {Object} ConditionalFormat
 * @property {"dataBar" | "colorScale" | "text" | "cellIs"} type
 * @property {string} ref  e.g. G2:G40
 * @property {string} [color]  data bar colour
 * @property {number} [max]  data bar's top value (else the largest)
 * @property {[string, string, string]} [colors]  colour scale: low, middle, high
 * @property {string} [text]  "text": cells containing it
 * @property {"greaterThan" | "lessThan" | "equal" | "greaterThanOrEqual" | "lessThanOrEqual"} [operator]
 * @property {number} [value]
 * @property {keyof typeof MARKS} [mark]
 */
/**
 * @typedef {Object} Sheet
 * @property {string} name
 * @property {Cell[][]} rows
 * @property {number[]} [widths] Column widths in characters; worked out from the content when left out.
 * @property {boolean} [header] The first row is a header: bold, frozen, with filters. Default true.
 * @property {string} [table]  make the header and rows an Excel table with this name (letters and digits)
 * @property {string} [tableStyle]
 * @property {number} [tableRows]  how many rows (header included) the table covers; the rest of the sheet sits below it
 * @property {(string | StyleSpec | null)[]} [columnStyles]  each column's style below the header
 * @property {{ row: number; col: number }} [freeze]
 * @property {string[]} [merges]  e.g. "A1:F1"
 * @property {ConditionalFormat[]} [conditional]
 * @property {Chart[]} [charts]
 * @property {Picture[]} [images]
 * @property {Record<number, number>} [rowHeights]  0-based row → points
 * @property {boolean} [gridLines]  default true
 * @property {boolean} [hidden]
 * @property {boolean} [filter]  a plain filter on the header (when not a table); default true
 * @property {string} [tabColor]
 * @property {number} [zoom]
 */
