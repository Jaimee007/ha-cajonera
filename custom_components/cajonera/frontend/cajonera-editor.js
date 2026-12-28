// Visual editor of cajonera-card (the card's own options only). Light and timing settings live in the
// integration's options (Settings > Devices & services > Cajonera > Configure). A leaf module: no imports.

const SCHEMA = [
  { name: "title", selector: { text: {} } },
  { name: "drawer_color", selector: { color_rgb: {} } },
  { name: "debounce_ms", selector: { number: { min: 0, max: 2000, step: 50, unit_of_measurement: "ms", mode: "box" } } },
];

const LABELS = { title: "Título", drawer_color: "Color de los cajones", debounce_ms: "Espera al escribir (ms)" };
const HELPERS = { drawer_color: "El color del filamento con el que los has impreso.", debounce_ms: "Cuánto espera la búsqueda tras la última tecla. Por defecto 300." };

class CajoneraCardEditor extends HTMLElement {
  constructor() {
    super();
    this._config = {};
    this._hass = null;
    this._form = null;
  }

  setConfig(config) {
    this._config = { ...(config || {}) };
    this._sync();
  }

  set hass(hass) {
    this._hass = hass;
    this._sync();
  }

  _sync() {
    if (!this._form) {
      this._form = document.createElement("ha-form");
      this._form.schema = SCHEMA;
      this._form.computeLabel = (field) => LABELS[field.name] ?? field.name;
      this._form.computeHelper = (field) => HELPERS[field.name] ?? "";
      this._form.addEventListener("value-changed", (e) => this._changed(e.detail.value));
      this.appendChild(this._form);
    }
    this._form.hass = this._hass;
    this._form.data = this._config;
  }

  _changed(value) {
    const next = { ...this._config, ...value };
    // An emptied field goes back to the card's default instead of being saved as blank.
    for (const key of Object.keys(next)) if (next[key] === "" || next[key] === undefined || next[key] === null) delete next[key];
    this._config = next;
    this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: next }, bubbles: true, composed: true }));
  }
}

if (!customElements.get("cajonera-card-editor")) customElements.define("cajonera-card-editor", CajoneraCardEditor);
