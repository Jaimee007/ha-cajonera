// Pure helpers for part photos in cajonera-card. No DOM, no `hass` import: the caller
// passes `callWS`. Tested with `node --test tests/frontend/*.test.mjs`.
//
// An <img> cannot send Home Assistant's token, so the card asks the websocket API for a
// SIGNED path (`auth/sign_path`). HA signs the whole path including the query, so the photo's
// version token (`v`) goes inside the signed path. Every signing yields a fresh `authSig`, so
// the browser's cache only works if the card signs once per (part, size, version) and keeps
// reusing that exact URL: that is what `createImageUrls` does.

const SIZES = new Set(["mini", "grande"]);
const SIGN_SECONDS = 3600;
const MAX_ENTRIES = 200; // expired entries are dropped when the cache grows past this

export function createImageUrls(callWS, { now = Date.now, ttlMs = 50 * 60 * 1000 } = {}) {
  const done = new Map(); // key -> { url: string | null, until: ms }; null marks a photo that failed to load
  const inflight = new Map(); // key -> Promise<string | null>
  let generation = 0; // clear() bumps it so a signing started before it does not come back

  const keyOf = (pk, size, version) => {
    const id = Number(pk);
    if (!Number.isInteger(id) || id <= 0 || !SIZES.has(size)) return null;
    if (typeof version !== "string" || version === "") return null;
    return `${id}|${size}|${version}`;
  };

  const live = (key) => {
    const hit = done.get(key);
    if (!hit) return undefined;
    if (now() >= hit.until) {
      done.delete(key);
      return undefined;
    }
    return hit;
  };

  const store = (key, url) => {
    if (done.size >= MAX_ENTRIES) for (const k of [...done.keys()]) live(k);
    done.set(key, { url, until: now() + ttlMs });
  };

  async function sign(key, id, size, version) {
    const mine = generation;
    try {
      // Deferred a tick: a callWS that throws synchronously must reach the catch/finally below only after
      // get() has stored this promise in `inflight`, or the entry would never be removed.
      const res = await Promise.resolve().then(() =>
        callWS({
          type: "auth/sign_path",
          path: `/api/cajonera/imagen/${id}/${size}?v=${encodeURIComponent(version)}`,
          expires: SIGN_SECONDS,
        }),
      );
      const url = typeof res?.path === "string" && res.path ? res.path : null;
      if (url && mine === generation) store(key, url);
      return url;
    } catch {
      return null; // never throws: the card shows the placeholder, not an error
    } finally {
      if (mine === generation) inflight.delete(key);
    }
  }

  return {
    // Resolves to the signed URL, or null when there is no photo, the signing failed or the
    // photo is known to be broken. A failed signing is not remembered: the next call tries again.
    get(pieza_pk, tamano, version) {
      const key = keyOf(pieza_pk, tamano, version);
      if (key === null) return Promise.resolve(null);
      const hit = live(key);
      if (hit) return Promise.resolve(hit.url);
      if (!inflight.has(key)) inflight.set(key, sign(key, Number(pieza_pk), tamano, version));
      return inflight.get(key);
    },

    // Synchronous view of the cache for rendering: the URL when ready, null when the photo is
    // known to be broken, undefined when nothing is known yet (a signing is needed).
    peek(pieza_pk, tamano, version) {
      const key = keyOf(pieza_pk, tamano, version);
      return key === null ? null : live(key)?.url;
    },

    // The browser could not load the image: show the placeholder until the entry expires or the
    // photo gets a new version.
    markBroken(pieza_pk, tamano, version) {
      const key = keyOf(pieza_pk, tamano, version);
      if (key !== null) store(key, null);
    },

    clear() {
      generation += 1;
      done.clear();
      inflight.clear();
    },
  };
}

// Size to draw a picked photo at before uploading: the longest side is cut down to `longest`,
// the ratio is kept, nothing is ever upscaled, and both sides are integers of at least 1.
export function resizeSize(width, height, longest = 1000) {
  const w = Number(width) > 0 ? Number(width) : 1;
  const h = Number(height) > 0 ? Number(height) : 1;
  const scale = Math.min(1, longest / Math.max(w, h));
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

// The pieza_imagen service refuses base64 text longer than this (about 2.2 MB of JPEG).
export const MAX_PHOTO_BASE64 = 3_000_000;
const JPEG_PREFIX = "data:image/jpeg;base64,";

// What a canvas export becomes: { base64 } without the data: prefix, or { error: "decode" } when the browser
// did not produce a JPEG (a canvas it could not draw exports "data:," or PNG), or { error: "big" } past the limit.
export function jpegPayload(dataUrl) {
  const text = typeof dataUrl === "string" ? dataUrl : "";
  if (!text.startsWith(JPEG_PREFIX) || text.length === JPEG_PREFIX.length) return { error: "decode" };
  const base64 = text.slice(JPEG_PREFIX.length);
  return base64.length > MAX_PHOTO_BASE64 ? { error: "big" } : { base64 };
}

// Browser only (not unit-tested): decode a picked file, draw it at resizeSize() and export JPEG quality 0.82.
// Resolves to jpegPayload()'s answer and never throws: a file the browser cannot decode gives { error: "decode" }.
export async function fileToJpegBase64(file) {
  let source = null;
  let url = null;
  try {
    try {
      source = await createImageBitmap(file);
    } catch {
      // Older browsers (or ones whose createImageBitmap refuses the type): an <img> on an object URL.
      url = URL.createObjectURL(file);
      source = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error("decode"));
        img.src = url;
      });
    }
    const { width, height } = resizeSize(source.naturalWidth ?? source.width, source.naturalHeight ?? source.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff"; // JPEG has no transparency: a transparent PNG would turn black
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(source, 0, 0, width, height);
    return jpegPayload(canvas.toDataURL("image/jpeg", 0.82));
  } catch {
    return { error: "decode" };
  } finally {
    source?.close?.(); // an ImageBitmap holds decoded pixels until closed
    if (url) URL.revokeObjectURL(url);
  }
}
