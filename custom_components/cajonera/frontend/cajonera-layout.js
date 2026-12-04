// Pure layout helpers for cajonera-card. No DOM, no dependencies: tested with
// `node --test tests/frontend/cajonera-layout.test.mjs`.
//
// Grid convention (docs/09_gestion_inventario.md section 3.1): the base is the
// bottom-left drawer at (0, 0) = "A1"; rows grow upwards, columns rightwards.
// CSS grid rows grow downwards, so rows are flipped here.

const EMPTY = () => ({ cols: 0, rows: 0, cells: [], unplaced: [] });

export function rowLabel(y) {
  // Spreadsheet-style bijective base 26: 0 -> A, 25 -> Z, 26 -> AA.
  let n = y + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

export function fmtQty(q) {
  // Same rule as the Python side: up to 3 decimals, decimal comma, no exponents.
  const n = Number(q);
  if (!Number.isFinite(n)) return "0";
  return n.toLocaleString("es-ES", { maximumFractionDigits: 3, useGrouping: false });
}

const placed = (c) => Number.isInteger(c.x) && Number.isInteger(c.y) && c.x >= 0 && c.y >= 0;

export function gridCells(cajones) {
  if (!Array.isArray(cajones) || cajones.length === 0) return EMPTY();
  const inGrid = cajones.filter(placed);
  const unplaced = cajones.filter((c) => !placed(c));
  const span = (c, key) => Math.max(1, Number(c[key]) || 1);
  const cols = inGrid.reduce((m, c) => Math.max(m, c.x + span(c, "ancho")), 0);
  const rows = inGrid.reduce((m, c) => Math.max(m, c.y + span(c, "alto")), 0);
  const cells = inGrid.map((c) => ({
    direccion: c.direccion,
    nombre: c.nombre,
    col: c.x + 1,
    row: rows - c.y - (span(c, "alto") - 1),
    colSpan: span(c, "ancho"),
    rowSpan: span(c, "alto"),
    rgb: c.rgb || [0, 0, 0],
    modo: c.modo || "reposo",
    bajo: Boolean(c.bajo),
    error: c.error || null,
    abierto: Boolean(c.abierto),
  }));
  return { cols, rows, cells, unplaced };
}

export const debounceMs = 300;
export const minChars = 2;

// Digits with at most one separator, at least one digit overall.
const QTY_PATTERN = /^(\d*)(?:[.,](\d*))?$/;

export function parseQty(text, { allowZero = false } = {}) {
  // Accepts "2,5", "2.5", ",5", "2," and "2."; rejects empty, letters, signs.
  if (text === null || text === undefined) return null;
  const t = String(text).trim();
  const m = QTY_PATTERN.exec(t);
  if (!m) return null;
  const [, intPart = "", fracPart = ""] = m;
  if (intPart === "" && fracPart === "") return null;
  // "1.000" or "1,000" is ambiguous (thousands separator or decimal): refuse it, leading zeros included.
  if (intPart !== "" && /^0*[1-9]/.test(intPart) && fracPart.length === 3) return null;
  const n = Number(`${intPart || "0"}.${fracPart || "0"}`);
  if (!Number.isFinite(n)) return null;
  if (n === 0) return allowZero ? 0 : null;
  return n;
}

const MAX_SERVER_ROWS = 8;

export function suggestionRows(sugerencias, texto) {
  // Server rows first (capped), then a "create" row when the text is new.
  const all = Array.isArray(sugerencias) ? sugerencias : [];
  const rows = all.slice(0, MAX_SERVER_ROWS);
  const nombre = String(texto ?? "").trim();
  if (nombre.length < minChars) return rows;
  // Check the full server list, not the capped one: an exact match past the cap still counts.
  const lower = nombre.toLowerCase();
  const exists = all.some((r) => String(r.nombre ?? "").trim().toLowerCase() === lower);
  return exists ? rows : [...rows, { crear: true, nombre }];
}

export function litFromRows(rows, text) {
  // Drawers to light for the suggestion rows whose nombre or ipn contains the typed text. Rows without
  // placed drawers and the "create" row light nothing. Sorted, de-duplicated; bajos is a subset of direcciones.
  // Empty text keeps every row: the server's own answer, which also matches by keywords and description.
  const needle = String(text ?? "").trim().toLocaleLowerCase();
  const direcciones = new Set();
  const bajos = new Set();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || r.crear) continue;
    const haystack = [r.nombre, r.ipn].map((v) => String(v ?? "").toLocaleLowerCase());
    if (!haystack.some((h) => h.includes(needle))) continue;
    for (const a of r.direcciones ?? []) {
      direcciones.add(a);
      if (r.bajo) bajos.add(a);
    }
  }
  const sorted = (set) => [...set].sort((a, b) => a - b);
  return { direcciones: sorted(direcciones), bajos: sorted(bajos) };
}

export function createSequencer() {
  // Lets an async caller drop answers that were superseded by a newer request.
  let latest = 0;
  return {
    next() {
      latest += 1;
      return latest;
    },
    accept(n) {
      return n === latest;
    },
  };
}

export function defaultDrawer(cajones) {
  // Address holding the largest quantity; the first one wins on ties.
  if (!Array.isArray(cajones) || cajones.length === 0) return null;
  let best = cajones[0];
  for (const c of cajones) {
    if (Number(c.cantidad) > Number(best.cantidad)) best = c;
  }
  return best.direccion;
}

export function panelModel(panel) {
  // What the single panel below the grid shows: search results or the contents of a tapped drawer.
  // Drawer rows get the drawer name (the server's rows do not carry it) and hide the drawer column.
  if (!panel) return null;
  if (panel.tipo === "resultados") {
    return {
      title: `Resultados de «${panel.texto ?? ""}»`,
      phrase: panel.frase ?? "",
      rows: panel.resultados ?? [],
      showWhere: true,
    };
  }
  const piezas = panel.piezas ?? [];
  return {
    title: `Cajón ${panel.cajon ?? "?"}`,
    phrase: piezas.length ? "" : (panel.frase ?? "Vacío."),
    rows: piezas.map((p) => ({ ...p, cajon: panel.cajon })),
    showWhere: false,
  };
}

export function photoPlan(form) {
  // Create flow: what to do with the photo chosen on the form once the part exists. `form` is
  // { file, url }: a picked (already resized) file wins over a link, and a blank link means no photo.
  // The link itself is checked by the caller with isHttpUrl.
  const file = form?.file;
  if (file) return { kind: "file", file };
  const url = String(form?.url ?? "").trim();
  return url ? { kind: "url", url } : { kind: "none" };
}

export function isHttpUrl(text) {
  // Only an http or https URL with a host may be sent as a photo link: not ftp:, javascript:, data: or a bare name.
  let u;
  try {
    u = new URL(String(text ?? "").trim());
  } catch {
    return false;
  }
  return (u.protocol === "http:" || u.protocol === "https:") && u.hostname !== "";
}
