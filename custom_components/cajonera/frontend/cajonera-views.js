// Presentational half of cajonera-card: styles, string helpers and the HTML of
// every screen. The methods below are mixed into the card's prototype, so `this`
// is the card; they only read its state and never call services.

// Same version query as the entry module (see cajonera-card.js): one instance of layout.
const V = new URL(import.meta.url).search;
const { fmtQty, gridCells, lampSpec, panelModel, resolveCardConfig, rowLabel, statusText } = await import(`./cajonera-layout.js${V}`);

export const MAP = "sensor.cajonera_mapa";
export const LOW = "sensor.cajonera_existencias_bajas";
export const NEW_CATEGORY = "__nueva";
const ACTIONS = [
  ["anadir", "Añadir"],
  ["retirar", "Retirar"],
  ["actualizar", "Actualizar a"],
];

// The quantity field and the pending flag of a Retirar button: one per part per drawer.
export const withdrawKey = (pieza_pk, cajon) => `r_${Number(pieza_pk)}_${cajon}`;
// The pending flag of a part's photo controls on the edit screen: one photo change at a time per part.
export const photoKey = (pieza_pk) => `foto_${Number(pieza_pk)}`;

export const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

// Natural order of drawer names: A1, A2, ..., A10, B1, ..., Z1, AA1.
const nameKey = (n) => {
  const m = /^([A-Za-z]+)(\d+)$/.exec(String(n ?? ""));
  return m ? [m[1].length, m[1].toUpperCase(), Number(m[2])] : [99, String(n ?? ""), 0];
};
export const byName = (a, b) => {
  const [x, y] = [nameKey(a), nameKey(b)];
  return x[0] - y[0] || (x[1] < y[1] ? -1 : x[1] > y[1] ? 1 : 0) || x[2] - y[2];
};

// One column everywhere: on a phone (viewport under 600 px) or in a very narrow card.
const NARROW = `
  .f { grid-template-columns: 1fr; gap: 4px; }
  .two { grid-template-columns: 1fr; }
  .move { flex-direction: column; align-items: stretch; }
  .move select, .move input { flex: none; width: 100%; }
  .move .arrow { display: none; }
`;

export const STYLE = `
  :host { display: block; }
  /* The card has its own dark green look in every theme: it redefines the theme's colours for everything inside. */
  ha-card { --primary-color: #5ef0d0; --text-primary-color: #04201f; --primary-text-color: #e9f6f4;
    --secondary-text-color: #9dbcba; --secondary-background-color: #17474c; --card-background-color: #0c2f33;
    --divider-color: #1d5056; --error-color: #ff8a7a; --warning-color: #ffb347; color-scheme: dark;
    padding: 16px; border: 0; border-radius: 26px; overflow: hidden; color: var(--primary-text-color);
    background: radial-gradient(120% 460px at 50% 150px, #12545a 0, #08292d 62%, #051a1d 100%);
    font-family: Saira, "Arial Narrow", sans-serif; font-size: 16px; line-height: 1.4; }
  .cab { display: flex; justify-content: space-between; gap: 16px; padding: 0 2px; }
  .cab div:last-child { text-align: right; }
  .cab span { display: block; font-size: 14px; color: var(--secondary-text-color); }
  .cab b { font-size: 26px; font-weight: 600; font-stretch: 80%; line-height: 1.05; }
  .slot { margin: 0 -16px; }
  .slot:empty { display: none; }
  .scene { position: relative; height: 330px; cursor: grab; }
  .slot.short .scene { height: 240px; }
  .scene canvas { position: absolute; inset: 0; width: 100% !important; height: 100% !important; display: block; touch-action: pan-y;
    -webkit-tap-highlight-color: transparent; }
  .scene .wait { position: absolute; inset: 45% 0 auto; margin: 0; text-align: center; color: var(--secondary-text-color); }
  .pillrow { display: flex; justify-content: center; margin: 0 0 14px; }
  .pill { display: inline-flex; align-items: center; gap: 9px; min-height: 42px; padding: 0 17px; border-radius: 21px; font-size: 17px;
    font-weight: 600; background: var(--primary-color); color: var(--text-primary-color); }
  .pill::before { content: ""; width: 11px; height: 11px; border-radius: 50%; background: currentColor; }
  /* The drawers for keyboard and screen reader: out of sight until one has the focus. */
  .keys { position: relative; height: 0; display: flex; justify-content: center; }
  .keys button { position: absolute; bottom: 8px; }
  .keys button:not(:focus-visible) { width: 1px; height: 1px; min-height: 0; padding: 0; overflow: hidden; clip-path: inset(50%); }
  .wrap { container-type: inline-size; }
  button, input, select { font: inherit; min-height: 44px; box-sizing: border-box; }
  input, select { min-width: 0; padding: 8px 14px; border-radius: 22px; border: 1px solid var(--divider-color);
    background: var(--card-background-color); color: var(--primary-text-color); width: 100%; }
  button { padding: 8px 16px; border-radius: 22px; font-weight: 500; border: 0; cursor: pointer;
    background: var(--primary-color); color: var(--text-primary-color, #fff); }
  button.secondary { background: var(--secondary-background-color); color: var(--primary-text-color); }
  button.link { background: none; color: var(--primary-text-color); padding: 0; text-align: left; font-weight: 500;
    flex: 1 1 96px; min-width: 0; }
  button:disabled { opacity: .5; cursor: default; }
  button:focus-visible, input:focus-visible, select:focus-visible, .cell:focus-visible {
    outline: 2px solid var(--primary-color); outline-offset: 2px; }
  h2 { margin: 8px 0 2px; font-size: 1.25em; }
  h3 { margin: 16px 0 4px; font-size: 1em; }
  .bar { display: flex; justify-content: space-between; gap: 8px; }
  .meta, .phrase, .hint { color: var(--secondary-text-color); margin: 4px 0; }
  .desc { margin: 4px 0; }
  .search { display: flex; gap: 8px; scroll-margin-top: 210px; }
  .search input { min-height: 50px; border: 0; border-radius: 25px; padding: 8px 18px; font-size: 17px; background: var(--secondary-background-color); }
  .search input::placeholder { color: var(--secondary-text-color); opacity: 1; }
  .search button { min-height: 50px; border-radius: 25px; }
  .search input, .newcat input { flex: 1 1 0; width: auto; }
  .sugs { list-style: none; margin: 4px 0 0; padding: 0; border: 1px solid var(--divider-color); border-radius: 20px; overflow: hidden; }
  .sugs li { display: flex; align-items: center; gap: 8px; min-height: 44px; padding: 6px 10px; cursor: pointer;
    border-bottom: 1px solid var(--divider-color); }
  .sugs li:last-child { border-bottom: 0; }
  .sugs li.hi { background: var(--secondary-background-color); box-shadow: inset 3px 0 0 var(--primary-color); }
  .sugs .name { flex: 1; min-width: 0; }
  .sugs .where { color: var(--secondary-text-color); white-space: nowrap; }
  .sugs .crear { color: var(--primary-color); font-weight: 600; }
  .rows { list-style: none; margin: 8px 0 0; padding: 0; }
  .rows li { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; min-height: 44px; padding: 2px 0;
    border-bottom: 1px solid var(--divider-color); }
  .rows .name { flex: 1 1 96px; min-width: 0; }
  .rows .where { font-weight: 600; color: var(--primary-color); min-width: 2.5em; }
  .rows .qty { min-width: 4em; text-align: right; font-variant-numeric: tabular-nums; }
  .rows .dots { flex: 1; border-bottom: 1px dotted var(--divider-color); align-self: center; }
  .rows input { width: 3.6em; flex: 0 0 3.6em; padding: 8px; text-align: center; }
  .low { color: var(--error-color, #db4437); font-weight: 600; }
  .empty { color: var(--secondary-text-color); }
  .seg { display: flex; margin: 16px 0 8px; border-radius: 23px; overflow: hidden; border: 1px solid var(--primary-color); }
  .seg button { flex: 1; border-radius: 0; background: none; color: var(--primary-text-color); padding: 8px 4px; }
  .seg button.on { background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .two label, .f { display: grid; gap: 8px; align-items: center; }
  .two label { grid-template-columns: auto 1fr; }
  .f { grid-template-columns: 8.5em 1fr; margin: 8px 0; }
  .block { width: 100%; margin-top: 8px; }
  .move { display: flex; gap: 8px; align-items: center; margin-top: 16px; }
  .move .lbl { font-weight: 600; }
  .move select, .move input { flex: 1 1 0; width: auto; }
  .newcat { display: flex; gap: 8px; margin: 0 0 8px; }
  .exists { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 8px 0;
    color: var(--warning-color, #ffa600); font-weight: 600; }
  .gridwrap { display: grid; grid-template-columns: auto 1fr; gap: 4px; margin-top: 16px; }
  .rowlabels, .collabels { display: grid; gap: 4px; color: var(--secondary-text-color); font-size: .85em; }
  .rowlabels { align-items: center; }
  .collabels { grid-column: 2; text-align: center; }
  .grid { display: grid; gap: 4px; }
  .cell { aspect-ratio: 1 / 1; min-height: 44px; border-radius: 8px; border: 2px solid var(--divider-color);
    display: flex; flex-direction: column; align-items: center; justify-content: center; cursor: pointer;
    background: var(--secondary-background-color); font-weight: 600; position: relative; overflow: hidden; }
  .cell.wide { aspect-ratio: auto; }
  .cell .lamp { position: absolute; inset: 0; opacity: .55; }
  .cell span { position: relative; }
  .cell.bajo { border-color: var(--error-color, #db4437); box-shadow: inset 0 0 0 2px var(--error-color, #db4437); }
  .cell.error { border-style: dashed; }
  .cell.selected { outline: 3px solid var(--primary-color); outline-offset: 1px; }
  /* The lamp draws the pattern the integration reports (efecto, rgb, rgb2), not the mode name. */
  .lamp.fx-blink { animation: blink 1s steps(2, start) infinite; }
  .lamp.fx-flash { animation: blink .4s steps(2, start) infinite; }
  .lamp.fx-alternate { animation: alt 1s steps(1, end) infinite; }
  .lamp.fx-breathe { animation: breathe 2.5s ease-in-out infinite; }
  .lamp.fx-glow { opacity: .8; box-shadow: inset 0 0 14px 2px rgba(255, 255, 255, .55); } /* steady glow, no blink */
  @keyframes blink { 50% { opacity: .1; } }
  @keyframes alt { 0%, 49% { background: var(--c1); } 50%, 100% { background: var(--c2); } }
  @keyframes breathe { 0%, 100% { opacity: .15; } 50% { opacity: .8; } }
  .base { font-size: .7em; font-weight: 400; }
  .unplaced { color: var(--secondary-text-color); font-size: .9em; margin-top: 8px; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 16px; }
  .thumb, .noimg { flex: none; width: 48px; height: 48px; box-sizing: border-box; border-radius: 8px;
    background: var(--secondary-background-color); }
  .thumb { object-fit: contain; }
  .noimg { display: inline-flex; align-items: center; justify-content: center; font-size: 22px; opacity: .55; }
  .photobox { margin: 8px 0; }
  .photo { display: block; max-width: 100%; max-height: 200px; object-fit: contain; border-radius: 8px;
    background: var(--secondary-background-color); }
  .noimg.big { width: 120px; height: 120px; font-size: 48px; }
  .photoctl { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 8px 0; }
  .photoctl .newcat { flex: 1 1 260px; margin: 0; }
  .photoctl .hint { flex-basis: 100%; margin: 0; }
  .filebtn { position: relative; display: inline-flex; align-items: center; min-height: 44px; box-sizing: border-box;
    padding: 8px 16px; border-radius: 22px; font-weight: 500; cursor: pointer; background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .filebtn input { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer; } /* still focusable */
  .filebtn:focus-within { outline: 2px solid var(--primary-color); outline-offset: 2px; }
  .filebtn.off { opacity: .5; cursor: default; }
  .filebtn.off input { cursor: default; }
  @media (max-width: 600px) { ${NARROW} }
  @container (max-width: 400px) { ${NARROW} }
`;

export const viewMethods = {
  _warnHtml() {
    return this._hass?.states[MAP] ? "" : `<p class="low">Falta ${MAP}: ¿está configurada la integración cajonera?</p>`;
  },

  _input(f, { label, mode = "text", placeholder = "", required = false } = {}) {
    const im = mode === "decimal" ? ` inputmode="decimal"` : "";
    return `<label class="f"><span>${esc(label)}</span>
      <input data-f="${f}" type="text"${im} autocomplete="off" value="${esc(this._form[f] ?? "")}"
        placeholder="${esc(placeholder)}" ${required ? "required" : ""}></label>`;
  },

  // Where the card puts the 3D view after every render (it owns the element, see _mountScene). `short` on the
  // screens where the form matters more than the cabinet.
  _sceneHtml(short = false) {
    return `<div class="slot ${short ? "short" : ""}" data-scene></div><div data-live="grid">${this._gridHtml()}</div>`;
  },

  _headHtml() {
    const { title } = resolveCardConfig(this._config);
    const n = this._mapDrawers().length;
    const low = this._hass?.states[LOW]?.attributes?.piezas?.length ?? 0;
    return `<div><span>${esc(title)}</span><b>${n === 1 ? "1 cajón" : `${n} cajones`}</b></div>
      <div><span>Quedan pocas</span><b>${low ? (low === 1 ? "1 pieza" : `${low} piezas`) : "Ninguna"}</b></div>`;
  },

  _backBar(extra = "") {
    return `<div class="bar"><button type="button" class="secondary" data-act="volver">← Volver</button>${extra}</div>`;
  },

  // Search screen

  _searchHtml() {
    const q = this._form.q ?? "";
    return `
      <div class="cab" data-live="cab">${this._headHtml()}</div>
      ${this._sceneHtml()}
      <div class="pillrow"><div class="pill" role="status" data-live="status">${esc(statusText(this._mapDrawers()))}</div></div>
      <form class="search" data-form="buscar" role="search">
        <input data-f="q" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocapitalize="off"
          spellcheck="false" placeholder="Buscar pieza…" aria-label="Buscar pieza" value="${esc(q)}"
          role="combobox" aria-autocomplete="list" aria-controls="sugs" aria-expanded="${this._sugs.length > 0}">
        <button type="submit" ${this._dis("buscar")}>Buscar</button>
      </form>
      <div data-live="sugs">${this._sugsHtml()}</div>
      ${this._pending.has("open") ? `<p class="phrase">Abriendo ficha…</p>` : ""}
      <div data-panel>${this._panelHtml()}</div>
      <div data-live="low">${this._lowHtml()}</div>
      <div class="actions">
        <button type="button" class="secondary" data-act="mantenimiento" data-service="redescubrir" ${this._dis("redescubrir")}>Redescubrir cajonera</button>
        <button type="button" class="secondary" data-act="mantenimiento" data-service="sincronizar_ubicaciones" ${this._dis("sincronizar_ubicaciones")}>Sincronizar ubicaciones</button>
      </div>`;
  },

  // The one panel below the cabinet: the last action wins (search results or the tapped drawer's contents).
  // It sits below so the cabinet never shifts under the finger. Not a [data-live] region: only _render() redraws it.
  _panelHtml() {
    const m = panelModel(this._panel);
    if (!m) return "";
    const back =
      this._panel.tipo === "cajon" && this._lastSearch
        ? `<button type="button" class="link" data-act="volver_resultados">← Volver a los resultados</button>`
        : "";
    const phrase = m.phrase ? `<p class="${this._panel.tipo === "cajon" ? "empty" : "phrase"}">${esc(m.phrase)}</p>` : "";
    return `<h3>${esc(m.title)}</h3>${back}${phrase}${this._partRows(m.rows, m.showWhere, true)}`;
  },

  // A part photo: the <img> once its URL is signed, otherwise the neutral placeholder. A placeholder whose URL
  // is still to be signed carries data-img* so the card can swap it (see _resolveImages in the card); one for a
  // part without photo, a failed signing or a photo that did not load carries nothing and stays.
  // `size` is "mini" (thumbnail in a row) or "grande" (the sheet's photo). Keep every attribute data-img-*:
  // the click handler only looks at data-act, data-sug and data-addr.
  _imageHtml(size, pk, imagen) {
    const big = size === "grande";
    const url = this._images.peek(pk, size, imagen); // string: ready, null: none or broken, undefined: to sign
    const ref = `data-img="${size}" data-img-pk="${Number(pk)}" data-img-v="${esc(imagen)}"`;
    if (typeof url === "string") {
      const alt = big ? esc(this._sheet?.nombre) : "";
      return `<img class="${big ? "photo" : "thumb"}" src="${esc(url)}" alt="${alt}" loading="lazy" ${ref}>`;
    }
    return `<span class="${big ? "noimg big" : "noimg"}" aria-hidden="true" ${url === undefined ? ref : ""}>📦</span>`;
  },

  _sugsHtml() {
    if (!this._sugs.length) return "";
    const items = this._sugs
      .map((r, i) => {
        const hi = i === this._hi;
        const attrs = `id="sug-${i}" data-sug="${i}" role="option" aria-selected="${hi}" class="${hi ? "hi" : ""}"`;
        if (r.crear) return `<li ${attrs}><span class="name crear">+ Crear «${esc(r.nombre)}»</span></li>`;
        const where = r.cajones?.length ? r.cajones.join(", ") : "sin cajón";
        return `<li ${attrs}>${this._imageHtml("mini", r.pieza_pk, r.imagen)}<span class="name">${esc(r.nombre)}${r.ipn ? ` <small>· ${esc(r.ipn)}</small>` : ""}</span>
          <span class="where">${esc(where)} · ${fmtQty(r.total)} uds</span></li>`;
      })
      .join("");
    return `<ul class="sugs" id="sugs" role="listbox" aria-label="Sugerencias">${items}</ul>`;
  },

  _partRows(rows, showWhere, withdraw = false) {
    if (!rows?.length) return "";
    return `<ul class="rows">${rows
      .map((r) => {
        const key = withdrawKey(r.pieza_pk, r.cajon);
        const picker = withdraw
          ? `<input data-f="${esc(key)}" type="text" inputmode="decimal" value="${esc(this._form[key] ?? "1")}" aria-label="Cantidad a retirar">
             <button type="button" data-act="retirar_stock" data-pk="${Number(r.pieza_pk)}" data-cajon="${esc(r.cajon)}" ${this._dis(key)}>Retirar</button>`
          : "";
        return `<li>
          <button type="button" class="link name" data-act="pieza" data-pk="${Number(r.pieza_pk)}">${esc(r.pieza)}</button>
          ${showWhere ? `<span class="where">${esc(r.cajon)}</span>` : ""}
          <span class="qty">${fmtQty(r.cantidad)} uds</span>
          ${r.bajo ? `<span class="low">⚠ bajo</span>` : ""}
          ${picker}
        </li>`;
      })
      .join("")}</ul>`;
  },

  _lowHtml() {
    const parts = this._hass?.states[LOW]?.attributes?.piezas ?? [];
    if (!parts.length) return "";
    return `<h3>Existencias bajas (${parts.length})</h3><ul class="rows">${parts
      .map(
        (p) => `<li><button type="button" class="link name" data-act="pieza" data-pk="${Number(p.pieza_pk)}">${esc(p.pieza)}</button>
          <span class="where">${esc((p.cajones || []).join(", ") || "—")}</span>
          <span class="qty low">${fmtQty(p.total)} / ${fmtQty(p.minimo)}</span></li>`,
      )
      .join("")}</ul>`;
  },

  _gridHtml() {
    const g = gridCells(this._mapDrawers());
    if (!g.cells.length) return `<p class="empty">No hay cajones todavía.</p>`;
    const marked = this._markedDrawer();
    const unplaced = g.unplaced.length
      ? `<p class="unplaced">Sin posición: ${g.unplaced.map((c) => `cajón ${Number(c.direccion)}${c.error ? ` (${esc(c.error)})` : ""}`).join(", ")}</p>`
      : "";
    if (!this._flat) {
      const keys = g.cells
        .map((c) => {
          const state = [c.abierto && "abierto", c.bajo && "existencias bajas", c.error].filter(Boolean).join(", ");
          return `<button type="button" data-addr="${Number(c.direccion)}" aria-pressed="${marked === c.direccion}">Cajón ${esc(c.nombre ?? "?")}${state ? `, ${esc(state)}` : ""}</button>`;
        })
        .join("");
      return `<div class="keys">${keys}</div>${unplaced}`;
    }
    // No 3D on this device: the cabinet as a plain grid.
    const rowLabels = Array.from({ length: g.rows }, (_, i) => `<div>${rowLabel(g.rows - 1 - i)}</div>`).join("");
    const colLabels = Array.from({ length: g.cols }, (_, i) => `<div>${i + 1}</div>`).join("");
    const cells = g.cells
      .map((c) => {
        const addr = Number(c.direccion);
        const cls = ["cell", c.modo, c.bajo && "bajo", c.error && "error", c.colSpan > 1 && "wide", marked === addr && "selected"]
          .filter(Boolean)
          .map(esc)
          .join(" ");
        const spec = lampSpec(c);
        const lamp = spec ? `<div class="lamp ${esc(spec.cls)}" style="${esc(spec.style)}"></div>` : "";
        return `<div class="${cls}" data-addr="${addr}" role="button" tabindex="0"
            style="grid-column: ${c.col} / span ${c.colSpan}; grid-row: ${c.row} / span ${c.rowSpan}"
            title="${esc(c.nombre ?? "")} · dirección ${addr}${c.error ? " · " + esc(c.error) : ""}">
            ${lamp}<span>${esc(c.nombre ?? "?")}</span>${addr === 0 ? `<span class="base">base</span>` : ""}
          </div>`;
      })
      .join("");
    return `<div class="gridwrap">
        <div class="rowlabels" style="grid-template-rows: repeat(${g.rows}, 1fr)">${rowLabels}</div>
        <div class="grid" style="grid-template-columns: repeat(${g.cols}, 1fr); grid-template-rows: repeat(${g.rows}, auto)">${cells}</div>
        <div class="collabels" style="grid-template-columns: repeat(${g.cols}, 1fr)">${colLabels}</div>
      </div>${unplaced}`;
  },

  // Part sheet

  // A <select> of drawers: the part's own first (with quantities), then the rest of the cabinet.
  _drawerSelect(f, { partOnly = false, exclude = "", label }) {
    const own = this._sheet?.cajones ?? [];
    const ownSet = new Set(own.map((r) => String(r.direccion)));
    const mine = own.filter((r) => String(r.direccion) !== exclude);
    const others = partOnly
      ? []
      : this._namedDrawers().filter((d) => !ownSet.has(String(d.direccion)) && String(d.direccion) !== exclude);
    const valid = new Set([...mine.map((r) => String(r.direccion)), ...others.map((d) => String(d.direccion))]);
    // A value the options no longer offer would show one drawer and send another.
    if (!valid.has(this._form[f] ?? "")) this._form[f] = "";
    const value = this._form[f];
    const opt = (v, text) => `<option value="${Number(v)}" ${String(v) === value ? "selected" : ""}>${esc(text)}</option>`;
    const mineHtml = mine.map((r) => opt(r.direccion, `${r.cajon} · ${fmtQty(r.cantidad)} uds`)).join("");
    const othersHtml = others.map((d) => opt(d.direccion, d.nombre)).join("");
    const placeholder = value === "" ? `<option value="" selected disabled>Elige cajón…</option>` : "";
    const rest = othersHtml && mineHtml ? `<optgroup label="Otros cajones">${othersHtml}</optgroup>` : othersHtml;
    return `<select data-f="${f}" aria-label="${esc(label)}">${placeholder}${mineHtml}${rest}</select>`;
  },

  _sheetHtml() {
    const s = this._sheet;
    if (!s) return this._searchHtml();
    const f = this._form;
    const ruta = this._categoryPath(s.categoria_pk);
    const meta = [ruta && esc(ruta), s.ipn && `IPN ${esc(s.ipn)}`].filter(Boolean).join(" · ");
    const rows = s.cajones?.length
      ? `<ul class="rows">${s.cajones
          .map((r) => `<li><span class="where">${esc(r.cajon)}</span><span class="dots"></span><span class="qty">${fmtQty(r.cantidad)} uds</span></li>`)
          .join("")}</ul>`
      : `<p class="empty">Sin cajón.</p>`;
    const fuera = Number(s.fuera) > 0 ? `<p class="meta">Fuera de la cajonera: ${fmtQty(s.fuera)} uds</p>` : "";
    const low = s.bajo ? `<p class="low">⚠ Por debajo del mínimo: ${fmtQty(s.total)} / ${fmtQty(s.minimo)}</p>` : "";
    const seg = ACTIONS.map(
      ([v, text]) =>
        `<button type="button" role="radio" aria-checked="${f.accion === v}" class="${f.accion === v ? "on" : ""}"
          data-act="accion" data-v="${v}">${text}</button>`,
    ).join("");
    const move = s.cajones?.length
      ? `<form class="move" data-form="mover">
          <span class="lbl">Mover:</span>
          ${this._drawerSelect("desde", { partOnly: true, label: "Mover desde" })}
          <span class="arrow" aria-hidden="true">→</span>
          ${this._drawerSelect("hasta", { exclude: f.desde, label: "Mover a" })}
          <input data-f="mover_cantidad" type="text" inputmode="decimal" autocomplete="off" value="${esc(f.mover_cantidad ?? "")}"
            placeholder="todo" aria-label="Cantidad a mover (vacío: todo)">
          <button type="submit" ${this._dis("mover")}>Mover</button>
        </form>`
      : "";
    return `
      ${this._backBar(`<button type="button" class="secondary" data-act="editar">Editar</button>`)}
      ${this._sceneHtml(true)}
      ${s.imagen ? `<div class="photobox">${this._imageHtml("grande", s.pieza_pk, s.imagen)}</div>` : ""}
      <h2>${esc(s.nombre)}</h2>
      ${meta ? `<p class="meta">${meta}</p>` : ""}
      ${s.descripcion ? `<p class="desc">${esc(s.descripcion)}</p>` : ""}
      ${low}
      ${rows}
      ${fuera}
      <form data-form="confirmar">
        <div class="seg" role="radiogroup" aria-label="Acción">${seg}</div>
        <div class="two">
          <label><span>Cajón</span>${this._drawerSelect("cajon", { partOnly: f.accion === "retirar", label: "Cajón" })}</label>
          <label><span>Cantidad</span><input data-f="cantidad" type="text" inputmode="decimal" autocomplete="off"
            value="${esc(f.cantidad ?? "")}" aria-label="Cantidad"></label>
        </div>
        <button type="submit" class="block" ${this._dis("confirmar")}>Confirmar</button>
      </form>
      ${move}`;
  },

  // Create and edit

  _categoryField(prefix) {
    const f = `${prefix}categoria`;
    const value = this._form[f] ?? "";
    const cats = this._categories;
    const known = cats?.some((c) => String(c.pk) === value);
    const opt = (v, text) => `<option value="${esc(v)}" ${String(v) === value ? "selected" : ""}>${esc(text)}</option>`;
    let options = value === "" ? `<option value="" selected disabled>Elige una categoría…</option>` : "";
    if (cats === null) options += `<option value="" disabled>Cargando categorías…</option>`;
    if (value && value !== NEW_CATEGORY && !known) options += opt(value, "Categoría actual");
    options += (cats ?? []).map((c) => opt(c.pk, c.ruta)).join("");
    options += opt(NEW_CATEGORY, "+ Nueva categoría…");
    const inline =
      value === NEW_CATEGORY
        ? `<div class="newcat">
            <input data-f="${prefix}nueva" type="text" autocomplete="off" value="${esc(this._form[`${prefix}nueva`] ?? "")}"
              placeholder="Nombre de la categoría" aria-label="Nombre de la nueva categoría">
            <button type="button" data-act="cat" data-p="${prefix}" ${this._dis(`${prefix}cat`)}>Crear categoría</button>
          </div>`
        : "";
    return `<label class="f"><span>Categoría</span><select data-f="${f}" aria-label="Categoría">${options}</select></label>${inline}`;
  },

  // "Subir foto": a file input styled as a button; `accept="image/*"` makes a phone offer camera or gallery.
  // `which` is "e" (edit screen) or "c" (create screen) and tells the card's change handler which flow it is.
  _fileButton(which, dis) {
    return `<label class="filebtn ${dis ? "off" : ""}">Subir foto
      <input type="file" accept="image/*" data-file="${which}" aria-label="Subir foto" ${dis}></label>`;
  },

  // Edit screen: every control applies at once and is outside the "Guardar" form.
  _photoEditHtml() {
    const s = this._sheet;
    const dis = this._dis(photoKey(s.pieza_pk));
    const remove = s.imagen
      ? `<button type="button" class="secondary" data-act="foto_quitar" ${dis}>Quitar foto</button>`
      : "";
    return `<div class="photobox">${this._imageHtml("grande", s.pieza_pk, s.imagen)}</div>
      <div class="photoctl">
        ${this._fileButton("e", dis)}
        ${remove}
        <div class="newcat">
          <input data-f="e_url" type="text" inputmode="url" autocomplete="off" value="${esc(this._form.e_url ?? "")}"
            placeholder="https://…" aria-label="Enlace a la foto">
          <button type="button" data-act="foto_url" ${dis}>Usar enlace</button>
        </div>
        <p class="hint">${dis ? "Guardando foto…" : "Se guarda al momento"}</p>
      </div>`;
  },

  // Create screen: the photo is only chosen here and applied right after "Crear pieza".
  _photoCreateHtml() {
    const dis = this._dis("c_foto");
    const chosen = this._createFile;
    const body = chosen
      ? `<span>Foto elegida${chosen.name ? `: ${esc(chosen.name)}` : ""}</span>
         <button type="button" class="secondary" data-act="c_foto_quitar">Quitar foto</button>`
      : `<input data-f="c_url" type="text" inputmode="url" autocomplete="off" value="${esc(this._form.c_url ?? "")}"
           placeholder="o usa un enlace: https://…" aria-label="Usar enlace">`;
    return `<div class="f"><span>Foto</span><div class="photoctl">${this._fileButton("c", dis)}${body}
      ${dis ? `<p class="hint">Preparando foto…</p>` : ""}</div></div>`;
  },

  _createHtml() {
    const t = this._target;
    const name = t ? this._drawerName(t.direccion) ?? `dirección ${t.direccion}` : null;
    const drawer = t
      ? `<b>${esc(name)}</b> (${t.origen === "sugerido" ? "sugerido" : "elegido"}) · toca otro para cambiarlo`
      : "Toca un cajón de abajo";
    const exists = this._exists
      ? `<p class="exists">${esc(this._exists.frase)} <button type="button" data-act="abrir" ${this._dis("open")}>Abrir</button></p>`
      : "";
    return `
      ${this._backBar()}
      <h2>Nueva pieza</h2>
      <form data-form="crear">
        ${this._input("c_nombre", { label: "Nombre", required: true })}
        ${this._categoryField("c_")}
        <div class="f"><span>Cajón</span><span>${drawer}${this._hint ? `<br><small class="hint">${esc(this._hint)}</small>` : ""}</span></div>
        ${this._sceneHtml(true)}
        ${this._input("c_cantidad", { label: "Cantidad", mode: "decimal", required: true })}
        ${this._input("c_ipn", { label: "Ref./IPN", placeholder: "opcional" })}
        ${this._input("c_minimo", { label: "Mínimo", mode: "decimal", placeholder: "opcional" })}
        ${this._input("c_palabras", { label: "Palabras clave", placeholder: "opcional" })}
        ${this._input("c_descripcion", { label: "Descripción", placeholder: "opcional" })}
        ${this._photoCreateHtml()}
        ${exists}
        <button type="submit" class="block" ${this._dis("crear") || this._dis("c_foto")}>Crear pieza</button>
      </form>`;
  },

  _editHtml() {
    if (!this._sheet) return this._searchHtml();
    return `
      ${this._backBar()}
      <h2>Editar pieza</h2>
      ${this._photoEditHtml()}
      <form data-form="guardar">
        ${this._input("e_nombre", { label: "Nombre", required: true })}
        ${this._categoryField("e_")}
        ${this._input("e_ipn", { label: "Ref./IPN", placeholder: "opcional" })}
        ${this._input("e_minimo", { label: "Mínimo", mode: "decimal", placeholder: "sin mínimo" })}
        ${this._input("e_palabras", { label: "Palabras clave", placeholder: "opcional" })}
        ${this._input("e_descripcion", { label: "Descripción", placeholder: "opcional" })}
        <button type="submit" class="block" ${this._dis("guardar")}>Guardar</button>
      </form>`;
  },
};
