import { test } from "node:test";
import assert from "node:assert/strict";

import {
  debounceMs,
  defaultDrawer,
  createSequencer,
  fmtQty,
  gridCells,
  isHttpUrl,
  lampSpec,
  litFromRows,
  minChars,
  panelModel,
  photoPlan,
  parseQty,
  effectLevel,
  resolveCardConfig,
  rowLabel,
  statusText,
  suggestionRows,
} from "../../custom_components/cajonera/frontend/cajonera-layout.js";

const d = (direccion, nombre, x, y, extra = {}) => ({ direccion, nombre, x, y, ancho: 1, alto: 1, ...extra });

test("base is bottom-left A1", () => {
  const g = gridCells([d(0, "A1", 0, 0), d(9, "B1", 0, 1)]);
  assert.equal(g.rows, 2);
  assert.equal(g.cols, 1);
  assert.equal(g.cells.find((c) => c.nombre === "A1").row, 2);
  assert.equal(g.cells.find((c) => c.nombre === "B1").row, 1);
  assert.equal(g.cells.find((c) => c.nombre === "A1").col, 1);
});

test("double drawer spans two columns", () => {
  const g = gridCells([d(0, "A1", 0, 0), d(17, "B1", 0, 1, { ancho: 2 }), d(21, "B3", 2, 1)]);
  const b1 = g.cells.find((c) => c.direccion === 17);
  assert.equal(b1.colSpan, 2);
  assert.equal(b1.rowSpan, 1);
  assert.equal(g.cols, 3);
});

test("tall drawer spans two rows and sits on its bottom row", () => {
  const g = gridCells([d(0, "A1", 0, 0), d(5, "A2", 1, 0, { alto: 2 })]);
  const tall = g.cells.find((c) => c.direccion === 5);
  assert.equal(g.rows, 2);
  assert.equal(tall.row, 1);
  assert.equal(tall.rowSpan, 2);
});

test("unplaced and outside-grid drawers are listed apart", () => {
  const g = gridCells([d(0, "A1", 0, 0), d(8, null, null, null), d(9, null, -1, 0, { error: "fuera_reticula" })]);
  assert.deepEqual(g.cells.map((c) => c.direccion), [0]);
  assert.deepEqual(g.unplaced.map((c) => c.direccion), [8, 9]);
});

test("cells keep colour, low flag and error", () => {
  const g = gridCells([d(0, "A1", 0, 0, { rgb: [0, 0, 255], bajo: true, error: null, modo: "buscado" })]);
  const [c] = g.cells;
  assert.deepEqual(c.rgb, [0, 0, 255]);
  assert.equal(c.bajo, true);
  assert.equal(c.modo, "buscado");
});

test("empty map gives an empty grid", () => {
  assert.deepEqual(gridCells([]), { cols: 0, rows: 0, cells: [], unplaced: [] });
  assert.deepEqual(gridCells(undefined), { cols: 0, rows: 0, cells: [], unplaced: [] });
});

test("rowLabel spreadsheet style", () => {
  assert.equal(rowLabel(0), "A");
  assert.equal(rowLabel(25), "Z");
  assert.equal(rowLabel(26), "AA");
});

test("fmtQty", () => {
  assert.equal(fmtQty(40), "40");
  assert.equal(fmtQty("40.00000"), "40");
  assert.equal(fmtQty(2.5), "2,5");
});

test("fmtQty rounds float noise and never uses exponents", () => {
  assert.equal(fmtQty(0.3 - 0.1), "0,2");
  assert.equal(fmtQty(1000000.5), "1000000,5");
  assert.equal(fmtQty(1e21), "1000000000000000000000");
});

test("parseQty accepts comma or dot decimals", () => {
  assert.equal(parseQty("2,5"), 2.5);
  assert.equal(parseQty("2.5"), 2.5);
  assert.equal(parseQty("10"), 10);
  assert.equal(parseQty("  4  "), 4);
});

test("parseQty rejects empty, non-numeric and negative input", () => {
  assert.equal(parseQty(""), null);
  assert.equal(parseQty("   "), null);
  assert.equal(parseQty("abc"), null);
  assert.equal(parseQty("-1"), null);
});

test("parseQty rejects zero unless allowZero", () => {
  assert.equal(parseQty("0"), null);
  assert.equal(parseQty("0", { allowZero: true }), 0);
});

test("suggestionRows adds Crear only when there is no exact match and text has >= 2 chars", () => {
  const sugerencias = [{ nombre: "Tornillo M4" }, { nombre: "Tuerca" }];
  const partial = suggestionRows(sugerencias, "Tornillo");
  assert.equal(partial.length, 3);
  assert.deepEqual(partial.at(-1), { crear: true, nombre: "Tornillo" });

  const exact = suggestionRows(sugerencias, "tornillo m4");
  assert.equal(exact.length, 2);
  assert.equal(exact.some((r) => r.crear), false);

  const fresh = suggestionRows(sugerencias, "  Arandela ");
  assert.deepEqual(fresh.at(-1), { crear: true, nombre: "Arandela" });
  assert.equal(fresh.length, 3);
});

test("suggestionRows does not offer Crear for a single character", () => {
  const rows = suggestionRows([], "a");
  assert.deepEqual(rows, []);
  assert.deepEqual(suggestionRows([], "ab"), [{ crear: true, nombre: "ab" }]);
});

test("suggestionRows does not offer Crear when the exact match is past the 8-row cap", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ nombre: `item ${i}` }));
  const rows = suggestionRows(many, "ITEM 11");
  assert.equal(rows.length, 8);
  assert.equal(rows.some((r) => r.crear), false);
});

test("suggestionRows keeps at most 8 server rows", () => {
  const many = Array.from({ length: 12 }, (_, i) => ({ nombre: `item ${i}` }));
  const rows = suggestionRows(many, "item");
  assert.equal(rows.length, 9);
  assert.equal(rows.filter((r) => !r.crear).length, 8);
  assert.deepEqual(rows.at(-1), { crear: true, nombre: "item" });
});

test("acceptAnswer: only the latest sequence value is accepted", () => {
  const seq = createSequencer();
  const a = seq.next();
  const b = seq.next();
  assert.equal(seq.accept(a), false);
  assert.equal(seq.accept(b), true);
});

test("defaultDrawer picks the address with the most quantity", () => {
  assert.equal(
    defaultDrawer([
      { direccion: 3, cantidad: 2 },
      { direccion: 7, cantidad: 40 },
      { direccion: 9, cantidad: 5 },
    ]),
    7,
  );
});

test("defaultDrawer returns null when there are no drawers", () => {
  assert.equal(defaultDrawer([]), null);
  assert.equal(defaultDrawer(undefined), null);
});

test("debounce and minimum-length constants", () => {
  assert.equal(debounceMs, 300);
  assert.equal(minChars, 2);
});

test("parseQty rejects ambiguous thousands", () => {
  assert.equal(parseQty("1.000"), null);
  assert.equal(parseQty("1,000"), null);
  assert.equal(parseQty("12.500"), null);
  assert.equal(parseQty("1.000", { allowZero: true }), null);
});

test("parseQty rejects ambiguous thousands with leading zeros", () => {
  assert.equal(parseQty("01.000"), null);
  assert.equal(parseQty("007,000"), null);
  assert.equal(parseQty("0,125"), 0.125);
  assert.equal(parseQty("00.125"), 0.125);
});

test("parseQty accepts leading and trailing separators", () => {
  assert.equal(parseQty(",5"), 0.5);
  assert.equal(parseQty(".5"), 0.5);
  assert.equal(parseQty("2,"), 2);
  assert.equal(parseQty("2."), 2);
});

test("parseQty accepts three decimals below one", () => {
  assert.equal(parseQty("0,125"), 0.125);
  assert.equal(parseQty("0.125"), 0.125);
});

test("parseQty handles null and undefined", () => {
  assert.equal(parseQty(null), null);
  assert.equal(parseQty(undefined), null);
  assert.equal(parseQty(null, { allowZero: true }), null);
});

test("parseQty rejects malformed input", () => {
  assert.equal(parseQty("1e3"), null);
  assert.equal(parseQty("+2"), null);
  assert.equal(parseQty("1.5.2"), null);
  assert.equal(parseQty("2 5"), null);
  assert.equal(parseQty("."), null);
  assert.equal(parseQty(","), null);
});

const row = (nombre, ipn, direcciones, extra = {}) => ({ pieza_pk: 1, nombre, ipn, direcciones, bajo: false, ...extra });

test("litFromRows keeps the rows whose nombre contains the text", () => {
  const rows = [row("Huevo azul", "A-1", [18, 17]), row("Humo", "B-2", [21])];
  assert.deepEqual(litFromRows(rows, "hue"), { direcciones: [17, 18], bajos: [] });
  assert.deepEqual(litFromRows(rows, "hu"), { direcciones: [17, 18, 21], bajos: [] });
});

test("litFromRows matches the ipn too", () => {
  const rows = [row("Tornillo", "M3-10", [4]), row("Tuerca", "M4-20", [5])];
  assert.deepEqual(litFromRows(rows, "m4"), { direcciones: [5], bajos: [] });
});

test("litFromRows ignores case and surrounding blanks but not accents", () => {
  const rows = [row("Cañería", "X", [3]), row("Canasta", "Y", [8])];
  assert.deepEqual(litFromRows(rows, "  CAÑ "), { direcciones: [3], bajos: [] });
  assert.deepEqual(litFromRows(rows, "can"), { direcciones: [8], bajos: [] });
});

test("litFromRows skips rows without direcciones and tolerates null fields", () => {
  const rows = [row("Humo", null, undefined), row("Hule", "", []), { nombre: "Huso", direcciones: [9] }];
  assert.deepEqual(litFromRows(rows, "hu"), { direcciones: [9], bajos: [] });
  assert.deepEqual(litFromRows(undefined, "hu"), { direcciones: [], bajos: [] });
});

test("litFromRows ignores the create row", () => {
  const rows = [{ crear: true, nombre: "hu", direcciones: [1] }, row("Humo", "B", [2])];
  assert.deepEqual(litFromRows(rows, "hu"), { direcciones: [2], bajos: [] });
});

test("litFromRows de-duplicates and sorts; bajos are a subset of direcciones", () => {
  const rows = [row("Humo", "A", [21, 5], { bajo: true }), row("Hule", "B", [5, 30]), row("Huso", "C", [40], { bajo: false })];
  const { direcciones, bajos } = litFromRows(rows, "hu");
  assert.deepEqual(direcciones, [5, 21, 30, 40]);
  assert.deepEqual(bajos, [5, 21]);
  assert.ok(bajos.every((a) => direcciones.includes(a)));
});

test("panelModel: nothing to show", () => {
  assert.equal(panelModel(null), null);
  assert.equal(panelModel(undefined), null);
});

test("panelModel: search results show their phrase, the drawer column and the typed text", () => {
  const rows = [{ pieza_pk: 1, pieza: "Tornillo", cajon: "B3", cantidad: 4 }];
  const m = panelModel({ tipo: "resultados", frase: "Hay 4 tornillos.", resultados: rows, texto: "torn" });
  assert.equal(m.title, "Resultados de «torn»");
  assert.equal(m.phrase, "Hay 4 tornillos.");
  assert.deepEqual(m.rows, rows);
  assert.equal(m.showWhere, true);
});

test("panelModel: a search that found nothing has a phrase and no rows", () => {
  const m = panelModel({ tipo: "resultados", frase: "No encuentro nada.", resultados: [], texto: "zzz" });
  assert.equal(m.phrase, "No encuentro nada.");
  assert.deepEqual(m.rows, []);
});

test("panelModel: drawer contents carry the drawer name on every row and hide the drawer column", () => {
  const m = panelModel({ tipo: "cajon", cajon: "B3", direccion: 17, piezas: [{ pieza_pk: 1, pieza: "Tornillo", cantidad: 4 }] });
  assert.equal(m.title, "Cajón B3");
  assert.equal(m.showWhere, false);
  assert.deepEqual(m.rows, [{ pieza_pk: 1, pieza: "Tornillo", cantidad: 4, cajon: "B3" }]);
  assert.equal(m.phrase, "");
});

test("panelModel: an empty drawer says so, with the server's phrase when there is one", () => {
  assert.equal(panelModel({ tipo: "cajon", cajon: "B3", direccion: 17, piezas: [] }).phrase, "Vacío.");
  assert.equal(panelModel({ tipo: "cajon", cajon: "B3", direccion: 17, piezas: [], frase: "El cajón B3 está vacío." }).phrase, "El cajón B3 está vacío.");
});

test("panelModel: a drawer without a name is titled with a question mark", () => {
  assert.equal(panelModel({ tipo: "cajon", cajon: null, direccion: 17, piezas: [] }).title, "Cajón ?");
});

test("photoPlan: nothing chosen is none", () => {
  assert.deepEqual(photoPlan({}), { kind: "none" });
  assert.deepEqual(photoPlan({ file: null, url: "" }), { kind: "none" });
  assert.deepEqual(photoPlan(undefined), { kind: "none" });
});

test("photoPlan: a picked file", () => {
  const file = { nombre: "a.jpg", base64: "AA" };
  assert.deepEqual(photoPlan({ file, url: "" }), { kind: "file", file });
});

test("photoPlan: a URL, trimmed", () => {
  assert.deepEqual(photoPlan({ file: null, url: "  https://a/b.png " }), { kind: "url", url: "https://a/b.png" });
});

test("photoPlan: a file wins over a URL", () => {
  const file = { nombre: "a.jpg", base64: "AA" };
  assert.deepEqual(photoPlan({ file, url: "https://a/b.png" }), { kind: "file", file });
});

test("photoPlan: a blank or whitespace URL is none", () => {
  assert.deepEqual(photoPlan({ url: "   " }), { kind: "none" });
  assert.deepEqual(photoPlan({ url: "\t\n" }), { kind: "none" });
});

test("isHttpUrl: only http and https URLs with a host", () => {
  assert.equal(isHttpUrl("https://a/b.png"), true);
  assert.equal(isHttpUrl("http://x"), true);
  assert.equal(isHttpUrl("ftp://x"), false);
  assert.equal(isHttpUrl("javascript:alert(1)"), false);
  assert.equal(isHttpUrl("data:image/png;base64,AA"), false);
  assert.equal(isHttpUrl(""), false);
});

test("isHttpUrl: not a URL at all, or no host", () => {
  assert.equal(isHttpUrl("foto.jpg"), false);
  assert.equal(isHttpUrl("http://"), false);
  assert.equal(isHttpUrl(null), false);
});

test("gridCells carries the effect and second colour, defaulting to a solid lamp", () => {
  const g = gridCells([
    d(0, "A1", 0, 0, { efecto: "alternate", rgb: [0, 0, 255], rgb2: [255, 120, 0] }),
    d(9, "B1", 0, 1),
  ]);
  const a1 = g.cells.find((c) => c.nombre === "A1");
  assert.equal(a1.efecto, "alternate");
  assert.deepEqual(a1.rgb2, [255, 120, 0]);
  const b1 = g.cells.find((c) => c.nombre === "B1");
  assert.equal(b1.efecto, "solid");
  assert.equal(b1.rgb2, null);
});

test("lampSpec draws each known effect from its colours", () => {
  for (const efecto of ["solid", "glow", "blink", "flash", "breathe"]) {
    const spec = lampSpec({ efecto, rgb: [0, 200, 255], rgb2: null });
    assert.equal(spec.cls, `fx-${efecto}`);
    assert.match(spec.style, /--c1: rgb\(0,200,255\)/);
    assert.match(spec.style, /background: var\(--c1\)/);
    assert.doesNotMatch(spec.style, /--c2/);
  }
  const alt = lampSpec({ efecto: "alternate", rgb: [0, 0, 255], rgb2: [255, 120, 0] });
  assert.equal(alt.cls, "fx-alternate");
  assert.match(alt.style, /--c1: rgb\(0,0,255\)/);
  assert.match(alt.style, /--c2: rgb\(255,120,0\)/);
});

test("lampSpec never throws on an old or odd sensor state", () => {
  assert.equal(lampSpec({ rgb: [0, 255, 0] }).cls, "fx-solid");
  assert.equal(lampSpec({ efecto: "sparkle", rgb: [0, 255, 0] }).cls, "fx-solid");
  assert.equal(lampSpec({ efecto: "alternate", rgb: [0, 0, 255], rgb2: null }).cls, "fx-solid"); // no second colour
  assert.equal(lampSpec({ efecto: "blink", rgb: [0, 0, 0] }), null);
  assert.equal(lampSpec({ efecto: "blink" }), null);
  assert.equal(lampSpec({ efecto: "blink", rgb: "red" }), null);
});

test("lampSpec keeps colours numeric so a bad value cannot reach the style", () => {
  const spec = lampSpec({ efecto: "solid", rgb: ["0);x:(", 1, 2] });
  assert.doesNotMatch(spec?.style ?? "", /x:/);
});

test("resolveCardConfig defaults match the card as it was before it had options", () => {
  assert.deepEqual(resolveCardConfig({}), { title: "Cajonera", debounceMs, drawerColor: null });
  assert.deepEqual(resolveCardConfig(undefined), { title: "Cajonera", debounceMs, drawerColor: null });
  assert.deepEqual(resolveCardConfig(null), { title: "Cajonera", debounceMs, drawerColor: null });
  assert.equal(debounceMs, 300);
});

test("resolveCardConfig takes a title and a debounce in range", () => {
  assert.deepEqual(resolveCardConfig({ title: "Taller", debounce_ms: 500 }), { title: "Taller", debounceMs: 500, drawerColor: null });
  assert.equal(resolveCardConfig({ debounce_ms: 0 }).debounceMs, 0);
  assert.equal(resolveCardConfig({ debounce_ms: 2000 }).debounceMs, 2000);
});

test("resolveCardConfig falls back on a debounce that is out of range or not a number", () => {
  for (const bad of [-1, 2001, 5000, "x", NaN, Infinity, null, "300"]) {
    assert.equal(resolveCardConfig({ debounce_ms: bad }).debounceMs, 300, String(bad));
  }
});

test("resolveCardConfig keeps an empty title as the default name", () => {
  assert.equal(resolveCardConfig({ title: "" }).title, "");
  assert.equal(resolveCardConfig({ title: 5 }).title, "Cajonera");
});

test("resolveCardConfig takes the drawer colour as hex or as the editor's rgb list", () => {
  assert.equal(resolveCardConfig({ drawer_color: "#2F5fa8" }).drawerColor, "#2F5fa8");
  assert.equal(resolveCardConfig({ drawer_color: [47, 95, 168] }).drawerColor, "rgb(47,95,168)");
  for (const bad of ["red", "#fff", [1, 2], [1, 2, "x"], 5, null]) {
    assert.equal(resolveCardConfig({ drawer_color: bad }).drawerColor, null, String(bad));
  }
});

test("effectLevel follows the pattern the integration reports", () => {
  const blue = [0, 0, 255];
  const orange = [255, 100, 0];
  assert.deepEqual(effectLevel({ rgb: [0, 0, 0], efecto: "blink" }, 0), { level: 0, rgb: [0, 0, 0], animated: false });
  assert.deepEqual(effectLevel({ rgb: blue, efecto: "solid" }, 700), { level: 1, rgb: blue, animated: false });
  assert.equal(effectLevel({ rgb: blue, efecto: "blink" }, 100).level, 1);
  assert.ok(effectLevel({ rgb: blue, efecto: "blink" }, 600).level < 0.1);
  assert.ok(effectLevel({ rgb: blue, efecto: "flash" }, 300).level < 0.1);
  const alternate = { rgb: blue, rgb2: orange, efecto: "alternate" };
  assert.deepEqual(effectLevel(alternate, 100).rgb, blue);
  assert.deepEqual(effectLevel(alternate, 600).rgb, orange);
  assert.equal(effectLevel({ rgb: blue, efecto: "breathe" }, 1250).level, 1);
});

test("effectLevel keeps a blinking light steady with reduced motion", () => {
  assert.deepEqual(effectLevel({ rgb: [0, 0, 255], efecto: "blink" }, 600, true), { level: 1, rgb: [0, 0, 255], animated: false });
});

test("statusText says what is lit first and then what is open", () => {
  assert.equal(statusText([]), "No hay cajones todavía");
  assert.equal(statusText(undefined), "No hay cajones todavía");
  assert.equal(statusText([d(0, "A1", 0, 0)]), "Todo cerrado");
  assert.equal(statusText([d(0, "A1", 0, 0, { abierto: true })]), "A1 abierto");
  const both = [d(2, "A10", 2, 0, { abierto: true }), d(0, "A2", 0, 0, { abierto: true })];
  assert.equal(statusText(both), "Abiertos A2 y A10");
  assert.equal(statusText([...both, d(4, "B1", 0, 1, { modo: "buscado" })]), "Está en B1");
  assert.equal(statusText([d(0, "A1", 0, 0, { modo: "buscado_bajo" }), d(1, "A2", 1, 0, { modo: "buscado" })]), "Está en A1 y A2");
  assert.equal(statusText([0, 1, 2, 3].map((n) => d(n, `A${n + 1}`, n, 0, { modo: "buscado" }))), "Está en 4 cajones");
  assert.equal(statusText([d(0, "A1", 0, 0, { modo: "guardar" })]), "Guárdalo en A1");
  assert.equal(statusText([d(0, "A1", 0, 0, { modo: "encontrado", abierto: true })]), "Encontrado en A1");
});
