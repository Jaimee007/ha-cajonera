// 3D view of the cabinet: draws the `cajones` list of sensor.cajonera_mapa with the real printed parts.
// Knows nothing about Home Assistant. The card tells it what to show (`update`, `setContents`, `mark`) and
// gets the tapped drawer back through `onTap`.

// Same version query as the entry module (see cajonera-card.js). three.js is vendored (r170) so that the card
// works without internet.
const V = new URL(import.meta.url).search;
const T = await import(`./three.module.min.js${V}`);
const { default: MESHES } = await import(`./cajonera-meshes.js${V}`);
const { effectLevel } = await import(`./cajonera-layout.js${V}`);

// Centimetres. x right, y up, z towards the user; a module's front face is at z = 0.
const UNIT = 5;
const DEPTH = 13.5;
const TRAVEL = { normal: 8.4, base: 5.5 }; // how far a drawer slides out
const INNER_DEPTH = { normal: 9.75, base: 6.9 };
const HANDLE_Y = 2.95;
const DEFAULT_COLOR = "#c8623f"; // the colour of the design files
const FRAME_COLOR = 0xe6e1d6;
const ACCENT = "#5ef0d0";
const MAX_YAW = 1.05;
const FOV = 26;

const vec = (x, y, z) => new T.Vector3(x, y, z);

// --- Geometry ---------------------------------------------------------------------------------------------

function decode(name) {
  const text = atob(MESHES[name]);
  const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
  return Float32Array.from(new Int16Array(bytes.buffer), (v) => v / 1000);
}

// A wider drawer is the 1x1 stretched: there is no CAD for it yet. Handle and posts keep their shape.
function widen(name, positions, width) {
  if (width === 1) return positions;
  const extra = (width - 1) * UNIT;
  const shift = {
    handle: () => extra / 2,
    front: (x) => (x < 1.09 ? 0 : x < 4.15 ? extra / 2 : extra),
  }[name] ?? ((x) => (x > 2.2 ? extra : 0));
  const out = [];
  for (let i = 0; i < positions.length; i += 9) {
    const t = positions.slice(i, i + 9);
    const isTopRail = name.startsWith("frame") && [0, 3, 6].every((j) => t[j + 1] > 4.98 && t[j] > 2.8 && t[j] < 4.2);
    if (isTopRail) out.push(...t); // the first column keeps its own dovetail
    for (const j of [0, 3, 6]) t[j] += shift(t[j]);
    out.push(...t);
  }
  return new Float32Array(out);
}

// Normals smoothed only across shallow edges, so rounded parts look round and corners stay sharp.
function creasedNormals(p) {
  const faces = [];
  const around = new Map();
  const key = (i) => `${Math.round(p[i] * 500)},${Math.round(p[i + 1] * 500)},${Math.round(p[i + 2] * 500)}`;
  for (let i = 0; i < p.length; i += 9) {
    const a = vec().fromArray(p, i);
    const n = vec().fromArray(p, i + 3).sub(a).cross(vec().fromArray(p, i + 6).sub(a));
    faces.push(n);
    for (const j of [0, 3, 6]) {
      const k = key(i + j);
      if (!around.has(k)) around.set(k, []);
      around.get(k).push(n);
    }
  }
  const normals = new Float32Array(p.length);
  const sum = vec();
  faces.forEach((face, f) => {
    const unit = face.clone().normalize();
    for (const j of [0, 3, 6]) {
      sum.set(0, 0, 0);
      for (const n of around.get(key(f * 9 + j))) if (n.dot(unit) > 0.82 * n.length()) sum.add(n);
      sum.normalize().toArray(normals, f * 9 + j);
    }
  });
  return normals;
}

const geometries = new Map(); // shared by every card on the page, never disposed
function geometry(name, width) {
  const key = `${name}${width}`;
  if (!geometries.has(key)) {
    const p = widen(name, decode(name), width);
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.BufferAttribute(p, 3));
    g.setAttribute("normal", new T.BufferAttribute(creasedNormals(p), 3));
    geometries.set(key, g);
  }
  return geometries.get(key);
}

// --- Drawer contents: a few recognisable pieces picked from each part's name, not a count -------------------

const rod = (r, length, sides = 12) => new T.CylinderGeometry(r, r, length, sides).rotateZ(Math.PI / 2);
const ring = (r, tube, sides = 18) => new T.TorusGeometry(r, tube, 5, sides).rotateX(Math.PI / 2);
const METAL = 0.9;
const WIRE = [0xc9ccd0, 0.8];
// [name pattern, pieces drawn, radius each one needs, resting height, [geometry, colour, metalness][]]
const KINDS = [
  [/tornillo|perno/i, 9, 0.45, 0.2, () => [[rod(0.13, 1), 0xb9bec4, METAL], [rod(0.27, 0.28).translate(0.6, 0, 0), 0x9ba1a8, METAL]]],
  [/tuerca/i, 8, 0.45, 0.2, () => [[ring(0.22, 0.11, 6), 0xc4c8cd, METAL]]],
  [/arandela/i, 8, 0.45, 0.2, () => [[ring(0.26, 0.07), 0xd3d6da, METAL]]],
  [/resistencia/i, 4, 0.45, 0.2, () => [
    [rod(0.035, 2.2, 5), ...WIRE],
    [rod(0.14, 0.65), 0xd9b98a, 0],
    [rod(0.147, 0.08).translate(-0.15, 0, 0), 0x8a3b12, 0],
    [rod(0.147, 0.08), 0x15151a, 0],
    [rod(0.147, 0.08).translate(0.15, 0, 0), 0xd8621f, 0],
  ]],
  [/condensador/i, 4, 0.45, 0.2, () => [[rod(0.26, 0.75), 0x27357e, 0.1], [rod(0.035, 0.9, 5).translate(-0.8, 0, 0.1), ...WIRE]]],
  [/\bled/i, 5, 0.45, 0.2, () => [
    [rod(0.25, 0.5), 0xe03a2f, 0],
    [new T.SphereGeometry(0.25, 12, 8).translate(0.25, 0, 0), 0xe03a2f, 0],
    [rod(0.035, 1.1, 5).translate(-0.8, 0, 0.1), ...WIRE],
  ]],
  [/pila a/i, 3, 1.05, 0.7, () => [[rod(0.7, 3.6, 20), 0x24262b, 0.3], [rod(0.705, 1.2, 20).translate(1.25, 0, 0), 0xc78a3a, 0.7]]],
  [/pila/i, 3, 1.05, 0.2, () => [[new T.CylinderGeometry(0.95, 0.95, 0.3, 24), 0xc9ccd0, METAL]]],
  [/cable|hilo/i, 1, 1.05, 0.2, () => [[ring(1, 0.16, 28), 0x2f6fb0, 0], [ring(0.9, 0.14, 28).translate(0.1, 0.25, 0.05), 0xd2453a, 0]]],
  [/huevo/i, 4, 1.05, 1, () => [[new T.SphereGeometry(0.95, 18, 14).scale(1.28, 1, 1), 0xe2b48c, 0]]],
  [/./, 4, 0.45, 0.2, () => [[new T.BoxGeometry(0.8, 0.4, 0.6), 0x9aa3a8, 0]]],
];
const MAX_KINDS = 10;

function fill(names, width, depth, seed) {
  const group = new T.Group();
  let state = seed * 7919 + 13; // fixed seed: the same drawer always looks the same
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  const left = 1.15;
  const right = 4.1 + (width - 1) * UNIT;
  const length = depth - 1.9;
  const shown = names.slice(0, MAX_KINDS);
  const placed = [];
  shown.forEach((name, i) => {
    const [, count, r, height, pieces] = KINDS.find(([pattern]) => pattern.test(name)) ?? KINDS.at(-1);
    const big = r > 1;
    const matrices = [];
    for (let n = 0; n < count; n++) {
      let x;
      let z;
      let tries = 0;
      do {
        x = left + r + random() * (right - left - 2 * r);
        z = 1 + (width > 1 && big ? random() * length : ((i + 0.1 + random() * 0.8) * length) / shown.length);
      } while (tries++ < 25 && placed.some((o) => Math.hypot(o.x - x, o.z - z) < o.r + r - 0.15));
      placed.push({ x, z, r });
      const tilt = () => (big ? 0 : random() * 0.5 - 0.25);
      const turn = new T.Quaternion().setFromEuler(new T.Euler(tilt(), random() * 6.3, tilt()));
      matrices.push(new T.Matrix4().compose(vec(x, 0.52 + height + (tries > 25 ? r * 0.9 : 0), -z), turn, vec(1, 1, 1)));
    }
    for (const [geo, color, metalness] of pieces()) {
      const mesh = new T.InstancedMesh(geo, new T.MeshStandardMaterial({ color, metalness, roughness: metalness ? 0.32 : 0.5 }), count);
      matrices.forEach((m, n) => mesh.setMatrixAt(n, m));
      group.add(mesh);
    }
  });
  return group;
}

// --- Textures and light -------------------------------------------------------------------------------------

function canvasTexture(width, height, draw) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext("2d"));
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

const glowTexture = () =>
  canvasTexture(128, 128, (c) => {
    const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (const [at, color] of [[0, "#fff"], [0.25, "#8a8a8a"], [0.6, "#222"], [1, "#000"]]) g.addColorStop(at, color);
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  });

// The drawer's name on its front: framed when it is the chosen one, with a red dot when stock is low.
const nameTexture = (text, ink, low, marked) =>
  canvasTexture(256, 128, (c) => {
    c.font = "600 92px Saira, 'Arial Narrow', sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    const half = Math.min(120, c.measureText(text).width / 2 + 22);
    if (marked) {
      c.fillStyle = ACCENT;
      c.beginPath();
      c.roundRect(128 - half, 8, half * 2, 112, 30);
      c.fill();
    }
    c.fillStyle = marked ? "#04201f" : ink;
    c.fillText(text, 128, 70, 236);
    if (low) {
      c.fillStyle = "#ff4b3a";
      c.beginPath();
      c.arc(Math.min(238, 128 + half + 6), 34, 16, 0, 7);
      c.fill();
    }
  });

// Soft boxes around the cabinet, for the reflections on the plastic.
function studio(renderer) {
  const scene = new T.Scene();
  scene.background = new T.Color(0x30363a);
  for (const [w, h, x, y, z, level] of [[9, 6, -5, 8, 5, 5], [4, 9, 9, 3, 3, 2.2], [5, 5, 0, 3, 10, 0.9], [9, 3, 0, 5, -9, 1.6]]) {
    const box = new T.Mesh(
      new T.PlaneGeometry(w, h),
      new T.MeshBasicMaterial({ color: new T.Color(level, level, level), side: T.DoubleSide }),
    );
    box.position.set(x, y, z);
    box.lookAt(0, 0, 0);
    scene.add(box);
  }
  const pmrem = new T.PMREMGenerator(renderer);
  const { texture } = pmrem.fromScene(scene, 0.03);
  pmrem.dispose();
  return texture;
}

const plastic = (color, extra = {}) =>
  new T.MeshPhysicalMaterial({ color, roughness: 0.42, clearcoat: 0.25, clearcoatRoughness: 0.4, ...extra });
const glowing = (color, extra) => plastic(color, { emissive: 0xffffff, emissiveIntensity: 0, ...extra });
const isPlaced = (c) => Number.isInteger(c.x) && Number.isInteger(c.y) && c.x >= 0 && c.y >= 0;
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

export class Cabinet3D {
  // `host`: an element with a size. `color`: CSS colour of the drawers. Throws when there is no WebGL.
  constructor(host, { color, onTap, onLost } = {}) {
    this._host = host;
    this._onTap = onTap;
    this._color = new T.Color(DEFAULT_COLOR);
    if (color) this._color.setStyle(color);
    this._ink = this._color.getHSL({}, T.SRGBColorSpace).l > 0.6 ? "#23282b" : "#ffeee2";
    this._modules = new Map();
    this._marked = null;
    this._onScreen = true;
    this._yaw = this._yawTo = 0.58;
    this._pitch = this._pitchTo = 0.42;

    const renderer = (this._renderer = new T.WebGLRenderer({ antialias: true, alpha: true }));
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.toneMapping = T.NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.VSMShadowMap;
    renderer.shadowMap.autoUpdate = false; // shadows only change when a drawer moves
    const canvas = renderer.domElement;
    canvas.setAttribute("aria-hidden", "true");
    canvas.addEventListener("webglcontextlost", (e) => {
      if (this._closed) return;
      e.preventDefault();
      onLost?.();
    });
    host.append(canvas);

    const scene = (this._scene = new T.Scene());
    this._studio = scene.environment = studio(renderer);
    scene.environmentIntensity = 1.25;
    this._camera = new T.PerspectiveCamera(FOV, 1, 5, 400);
    const sun = (this._sun = new T.DirectionalLight(0xfff1df, 2.3));
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0006;
    sun.shadow.normalBias = 0.03;
    sun.shadow.radius = 7;
    sun.shadow.blurSamples = 16;
    const floor = new T.Mesh(new T.PlaneGeometry(300, 300).rotateX(-Math.PI / 2), new T.ShadowMaterial({ opacity: 0.45 }));
    floor.position.y = -0.02;
    floor.receiveShadow = true;
    // A fixed number of lamps: adding lights while running would recompile every material.
    this._lamps = [0, 1, 2].map(() => new T.PointLight(0xffffff, 0, 16, 1.6));
    scene.add(sun, sun.target, floor, ...this._lamps);
    this._glow = glowTexture();

    this._resize = new ResizeObserver(() => this._reframe());
    this._resize.observe(host);
    this._visible = new IntersectionObserver(([entry]) => {
      this._onScreen = entry.isIntersecting;
      this._request();
    });
    this._visible.observe(host);
    this._listen(canvas);
    this._frame = (now) => this._draw(now);
  }

  // --- What the card calls

  update(cajones) {
    const placed = cajones.filter(isPlaced);
    const layout = JSON.stringify(placed.map((c) => [c.direccion, c.x, c.y, c.ancho, c.alto]));
    if (layout !== this._layout) {
      this._layout = layout;
      for (const m of this._modules.values()) this._remove(m);
      this._modules.clear();
      for (const c of placed) this._modules.set(c.direccion, this._build(c));
      this._fitShadow();
      this._renderer.shadowMap.needsUpdate = true;
      this._target = null;
    }
    for (const c of placed) {
      const m = this._modules.get(c.direccion);
      if (m.state && m.state.abierto !== c.abierto) this._target = null; // make room for the open drawer
      m.state = c;
      this._label(m);
    }
    this._request();
  }

  // Names of the parts in a drawer; they are only drawn while it is open.
  setContents(address, names) {
    const m = this._modules.get(address);
    const key = JSON.stringify(names);
    if (!m || m.contentsKey === key) return;
    m.contentsKey = key;
    if (m.contents) this._discard(m.contents);
    m.contents = fill(names, m.width, INNER_DEPTH[m.kind], address + 1);
    m.slide.add(m.contents);
    this._request();
  }

  mark(address) {
    if (this._marked === address) return;
    this._marked = address;
    for (const m of this._modules.values()) if (m.state) this._label(m);
    this._request();
  }

  destroy() {
    this._closed = true;
    cancelAnimationFrame(this._pending);
    this._resize.disconnect();
    this._visible.disconnect();
    for (const m of this._modules.values()) this._remove(m);
    this._glow.dispose();
    this._studio.dispose();
    this._renderer.dispose();
    this._renderer.forceContextLoss();
    this._renderer.domElement.remove();
  }

  // --- Modules

  _build(c) {
    const width = c.ancho || 1;
    const kind = c.direccion === 0 ? "base" : "normal"; // address 0 is the controller's module, with a short drawer
    const suffix = kind === "base" ? "Base" : "";
    const root = new T.Group();
    const slide = new T.Group();
    root.position.set(c.x * UNIT, c.y * UNIT, 0);
    root.scale.y = c.alto || 1;
    root.add(slide);
    const body = plastic(this._color);
    const inside = glowing(this._color);
    const handle = glowing(0xe4eeec, { roughness: 0.25 });
    const strip = glowing(0xf3f6f4, { roughness: 0.35 });
    const add = (parent, name, material, castShadow = true) => {
      const mesh = new T.Mesh(geometry(name, width), material);
      mesh.castShadow = castShadow;
      mesh.receiveShadow = true;
      mesh.userData.address = c.direccion;
      parent.add(mesh);
    };
    add(root, `frame${suffix}`, plastic(FRAME_COLOR, { roughness: 0.5 }));
    add(root, "strip", strip, false);
    add(slide, `drawer${suffix}`, body);
    add(slide, `drawer${suffix}Inside`, inside);
    add(slide, "front", body);
    add(slide, "handle", handle);

    const centre = 2.62 + ((width - 1) * UNIT) / 2;
    const card = (w, h, y, z, options) => {
      const mesh = new T.Mesh(
        new T.PlaneGeometry(w, h),
        new T.MeshBasicMaterial({ transparent: true, depthWrite: false, toneMapped: false, ...options }),
      );
      mesh.position.set(centre, y, z);
      slide.add(mesh);
      return mesh;
    };
    const glow = { map: this._glow, blending: T.AdditiveBlending, opacity: 0 };
    const spill = card(5.2 + (width - 1) * 2.4, 4.6, HANDLE_Y - 0.2, 0.33, glow);
    const halo = card(5.4, 3.4, HANDLE_Y + 0.2, 1.4, glow);
    const label = card(2.7, 1.35, 1.12, 0.315, {});
    label.renderOrder = 1;
    this._scene.add(root);
    return { root, slide, width, kind, inside, handle, strip, spill, halo, label, open: 0, state: null, contents: null };
  }

  _label(m) {
    const { nombre, bajo, error, direccion } = m.state;
    const args = [error || !nombre ? "?" : nombre, this._ink, Boolean(bajo), this._marked === direccion];
    const key = JSON.stringify(args);
    if (m.labelKey === key) return;
    m.labelKey = key;
    m.label.material.map?.dispose();
    m.label.material.map = nameTexture(...args);
    m.label.material.needsUpdate = true;
  }

  _remove(m) {
    this._scene.remove(m.root);
    if (m.contents) this._discard(m.contents);
    m.label.material.map?.dispose();
    for (const mesh of [m.spill, m.halo, m.label]) mesh.geometry.dispose();
    m.root.traverse((o) => o.material?.dispose());
  }

  _discard(group) {
    group.removeFromParent();
    group.traverse((o) => {
      if (!o.isInstancedMesh) return;
      o.geometry.dispose();
      o.material.dispose();
      o.dispose();
    });
  }

  // --- Camera

  _fitShadow() {
    let width = 0;
    let height = 0;
    for (const m of this._modules.values()) {
      width = Math.max(width, m.root.position.x + m.width * UNIT);
      height = Math.max(height, m.root.position.y + m.root.scale.y * UNIT);
    }
    const r = Math.max(width, height, DEPTH) * 0.85 + 7;
    this._sun.target.position.set(width / 2, height / 2, -2);
    this._sun.position.set(width / 2, height / 2, 0).add(vec(-15, 24, 32).multiplyScalar(Math.max(1, r / 18)));
    Object.assign(this._sun.shadow.camera, { left: -r, right: r, bottom: -r, top: r, near: 1, far: 90 * Math.max(1, r / 18) });
    this._sun.shadow.camera.updateProjectionMatrix();
  }

  // Where the camera has to be for the whole cabinet, open drawers included, to fill the view.
  _framing() {
    const points = [];
    const box = (x0, y0, z0, x1, y1, z1) => {
      for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) points.push(vec(x, y, z));
    };
    for (const m of this._modules.values()) {
      const { x, y } = m.root.position;
      const right = x + m.width * UNIT;
      const height = m.root.scale.y * UNIT;
      box(x, y, -DEPTH, right, y + height, 0.3);
      if (m.state?.abierto) box(x, y, 0, right, y + height * 0.8, 1.3 + TRAVEL[m.kind]);
    }
    if (!points.length) return null;
    const forward = vec(
      Math.sin(this._yawTo) * Math.cos(this._pitchTo),
      Math.sin(this._pitchTo),
      Math.cos(this._yawTo) * Math.cos(this._pitchTo),
    );
    const across = vec(Math.cos(this._yawTo), 0, -Math.sin(this._yawTo));
    const up = vec().crossVectors(forward, across);
    const tanY = Math.tan((FOV * Math.PI) / 360);
    const tanX = tanY * this._camera.aspect;
    const centre = new T.Box3().setFromPoints(points).getCenter(vec());
    let distance = 60;
    for (let pass = 0; pass < 8; pass++) {
      const xs = [];
      const ys = [];
      for (const p of points) {
        const q = p.clone().sub(centre);
        const depth = Math.max(1, distance - q.dot(forward));
        xs.push(q.dot(across) / depth / tanX);
        ys.push(q.dot(up) / depth / tanY);
      }
      const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
      centre.addScaledVector(across, ((x0 + x1) / 2) * distance * tanX).addScaledVector(up, ((y0 + y1) / 2) * distance * tanY);
      distance *= Math.max((x1 - x0) / 2 / 0.89, (y1 - y0) / 2 / 0.92);
    }
    return { centre, distance };
  }

  _reframe() {
    this._target = null;
    this._request();
  }

  // --- Drawing: only when something changed or a light is blinking

  _request() {
    this._changed = true;
    this._next();
  }

  _next() {
    if (this._pending || this._closed || !this._onScreen) return;
    this._pending = requestAnimationFrame(this._frame);
  }

  _draw(now) {
    this._pending = 0;
    const { clientWidth: width, clientHeight: height } = this._host;
    if (!width || !height) return;
    const dt = Math.min(0.05, (now - (this._last ?? now)) / 1000 || 0.016);
    this._last = now;
    if (this._width !== width || this._height !== height) {
      this._width = width;
      this._height = height;
      this._renderer.setSize(width, height, false);
      this._camera.aspect = width / height;
      this._centre = null; // jump, do not glide
      this._target = null;
    }
    let moving = false; // something slides or turns: every frame is different
    let blinking = false;
    const lights = [];
    const still = reducedMotion.matches;
    const ease = (from, to, speed) => {
      if (still || Math.abs(to - from) < 0.0015) return to;
      moving = true;
      return from + (to - from) * (1 - Math.exp(-dt * speed));
    };

    const lit = [];
    for (const m of this._modules.values()) {
      const c = m.state;
      const open = ease(m.open, c.abierto ? 1 : 0, 7);
      if (open !== m.open) this._renderer.shadowMap.needsUpdate = true;
      m.open = open;
      m.slide.position.z = m.open * TRAVEL[m.kind];
      if (m.contents) m.contents.visible = m.open > 0.02;
      const { level, rgb, animated } = effectLevel(c, now, still);
      blinking ||= animated;
      lights.push(level.toFixed(2), ...rgb);
      const color = new T.Color().setRGB(...rgb.map((v) => v / 255), T.SRGBColorSpace);
      for (const [material, base] of [[m.handle, 0xe4eeec], [m.strip, 0xf3f6f4]]) {
        // The plastic darkens under its own light: otherwise blue would wash out to lavender.
        material.color.set(base).multiplyScalar(Math.max(0, 1 - 0.85 * level));
        material.emissive.copy(color);
        material.emissiveIntensity = level * 1.05;
      }
      m.spill.material.color.copy(color);
      m.spill.material.opacity = level * 0.75 * (1 - m.open * 0.75);
      m.halo.material.color.copy(color);
      m.halo.material.opacity = level * (m.open > 0.1 ? 0.25 : 0.6);
      m.inside.emissive.copy(color);
      m.inside.emissiveIntensity = level * (0.05 + m.open * 0.1);
      if (level > 0.02) lit.push({ m, level, color });
    }
    lit.sort((a, b) => b.m.open - a.m.open);
    this._lamps.forEach((lamp, i) => {
      if (!lit[i]) return void (lamp.intensity = 0);
      const { m, level, color } = lit[i];
      const open = m.open > 0.05;
      const { x, y } = m.root.position;
      lamp.color.copy(color);
      lamp.position.set(x + (m.width * UNIT) / 2, y + (open ? 4.6 : 3), open ? 0.9 + m.open * 1.6 : 2.6);
      lamp.intensity = level * (open ? 15 : 12);
    });

    this._target ??= this._framing();
    if (this._target) {
      const { centre, distance } = this._target;
      const speed = this._dragging ? 40 : 5;
      if (!this._centre) {
        this._centre = centre.clone();
        this._distance = distance;
        this._yaw = this._yawTo;
        this._pitch = this._pitchTo;
      } else {
        for (const axis of ["x", "y", "z"]) this._centre[axis] = ease(this._centre[axis], centre[axis], speed);
        this._distance = ease(this._distance, distance, speed);
        this._yaw = ease(this._yaw, this._yawTo, speed);
        this._pitch = ease(this._pitch, this._pitchTo, speed);
      }
      const flat = Math.cos(this._pitch) * this._distance;
      this._camera.position
        .set(Math.sin(this._yaw) * flat, Math.sin(this._pitch) * this._distance, Math.cos(this._yaw) * flat)
        .add(this._centre);
      this._camera.lookAt(this._centre);
      this._camera.near = Math.max(1, this._distance / 4);
      this._camera.far = this._distance * 3 + 80;
      this._camera.updateProjectionMatrix();
    }
    // A blinking light is the same for half a second: do not draw it again until it changes.
    const look = lights.join();
    if (moving || this._changed || look !== this._look) this._renderer.render(this._scene, this._camera);
    this._look = look;
    this._changed = false;
    if (moving || blinking) this._next();
  }

  // --- Touch: a tap picks a drawer, a sideways drag turns the cabinet, a vertical one scrolls the page

  _addressAt(x, y) {
    const r = this._renderer.domElement.getBoundingClientRect();
    const ray = new T.Raycaster();
    ray.setFromCamera(new T.Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), this._camera);
    const hits = ray.intersectObjects([...this._modules.values()].map((m) => m.root), true);
    return hits.find((h) => h.object.userData.address !== undefined)?.object.userData.address ?? null;
  }

  _listen(canvas) {
    let start = null;
    const end = () => {
      start = null;
      this._dragging = false;
    };
    canvas.addEventListener("pointerdown", (e) => {
      if (e.isPrimary) start = { x: e.clientX, y: e.clientY, yaw: this._yawTo, pitch: this._pitchTo, moved: false };
    });
    canvas.addEventListener("pointermove", (e) => {
      if (!start || !e.isPrimary) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (Math.hypot(dx, dy) > 7) start.moved = true;
      if (!start.moved) return;
      if (!this._dragging) {
        this._dragging = true;
        canvas.setPointerCapture(e.pointerId);
      }
      this._yawTo = Math.max(-MAX_YAW, Math.min(MAX_YAW, start.yaw - dx * 0.008));
      this._pitchTo = Math.max(0.06, Math.min(1.1, start.pitch + dy * 0.006));
      this._reframe();
    });
    canvas.addEventListener("pointerup", (e) => {
      if (!e.isPrimary) return;
      const address = start && !start.moved ? this._addressAt(e.clientX, e.clientY) : null;
      end();
      if (address !== null) this._onTap?.(address);
    });
    canvas.addEventListener("pointercancel", end);
  }
}
