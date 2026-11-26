import { test } from "node:test";
import assert from "node:assert/strict";

import { MAX_PHOTO_BASE64, createImageUrls, jpegPayload, resizeSize } from "../../custom_components/cajonera/frontend/cajonera-images.js";

const TTL = 50 * 60 * 1000;

// A fake auth/sign_path: every signing gets a fresh signature, like Home Assistant's.
function fakeWS({ fail = false } = {}) {
  const calls = [];
  const callWS = async (msg) => {
    calls.push(msg);
    if (fail) throw new Error("boom");
    return { path: `${msg.path}&authSig=sig${calls.length}` };
  };
  return { callWS, calls };
}

function clock(start = 1_000_000) {
  const c = { t: start, now: () => c.t };
  return c;
}

test("get signs the image path with the version inside it and caches the result", async () => {
  const { callWS, calls } = fakeWS();
  const urls = createImageUrls(callWS, { now: clock().now });
  const first = await urls.get(5, "mini", "ab12");
  assert.equal(first, "/api/cajonera/imagen/5/mini?v=ab12&authSig=sig1");
  assert.deepEqual(calls, [{ type: "auth/sign_path", path: "/api/cajonera/imagen/5/mini?v=ab12", expires: 3600 }]);
  // The same exact URL comes back, so the browser can cache the image.
  assert.equal(await urls.get(5, "mini", "ab12"), first);
  assert.equal(calls.length, 1);
});

test("two simultaneous gets make one signing", async () => {
  const { callWS, calls } = fakeWS();
  const urls = createImageUrls(callWS, { now: clock().now });
  const [a, b] = await Promise.all([urls.get(5, "grande", "ab12"), urls.get(5, "grande", "ab12")]);
  assert.equal(a, b);
  assert.equal(calls.length, 1);
});

test("an expired entry is signed again", async () => {
  const { callWS, calls } = fakeWS();
  const c = clock();
  const urls = createImageUrls(callWS, { now: c.now });
  const first = await urls.get(5, "mini", "ab12");
  c.t += TTL - 1;
  assert.equal(await urls.get(5, "mini", "ab12"), first);
  c.t += 1;
  const second = await urls.get(5, "mini", "ab12");
  assert.notEqual(second, first);
  assert.equal(calls.length, 2);
});

test("a different version, size or part signs again", async () => {
  const { callWS, calls } = fakeWS();
  const urls = createImageUrls(callWS, { now: clock().now });
  await urls.get(5, "mini", "ab12");
  await urls.get(5, "mini", "cd34");
  await urls.get(5, "grande", "ab12");
  await urls.get(6, "mini", "ab12");
  assert.equal(calls.length, 4);
});

test("an empty version returns null without calling", async () => {
  const { callWS, calls } = fakeWS();
  const urls = createImageUrls(callWS, { now: clock().now });
  assert.equal(await urls.get(5, "mini", ""), null);
  assert.equal(await urls.get(5, "mini", undefined), null);
  assert.equal(await urls.get(5, "mini", null), null);
  assert.equal(calls.length, 0);
});

test("a rejecting callWS returns null, and the next get tries again", async () => {
  let fail = true;
  const calls = [];
  const callWS = async (msg) => {
    calls.push(msg);
    if (fail) throw new Error("offline");
    return { path: `${msg.path}&authSig=ok` };
  };
  const urls = createImageUrls(callWS, { now: clock().now });
  assert.equal(await urls.get(5, "mini", "ab12"), null);
  fail = false;
  assert.equal(await urls.get(5, "mini", "ab12"), "/api/cajonera/imagen/5/mini?v=ab12&authSig=ok");
  assert.equal(calls.length, 2);
});

test("an answer without a path returns null", async () => {
  const urls = createImageUrls(async () => ({}), { now: clock().now });
  assert.equal(await urls.get(5, "mini", "ab12"), null);
});

test("peek tells unknown (undefined) from broken (null) from ready (url)", async () => {
  const { callWS } = fakeWS();
  const c = clock();
  const urls = createImageUrls(callWS, { now: c.now });
  assert.equal(urls.peek(5, "mini", "ab12"), undefined);
  const url = await urls.get(5, "mini", "ab12");
  assert.equal(urls.peek(5, "mini", "ab12"), url);
  c.t += TTL;
  assert.equal(urls.peek(5, "mini", "ab12"), undefined);
});

test("markBroken makes peek and get answer null without signing again", async () => {
  const { callWS, calls } = fakeWS();
  const c = clock();
  const urls = createImageUrls(callWS, { now: c.now });
  await urls.get(5, "mini", "ab12");
  urls.markBroken(5, "mini", "ab12");
  assert.equal(urls.peek(5, "mini", "ab12"), null);
  assert.equal(await urls.get(5, "mini", "ab12"), null);
  assert.equal(calls.length, 1);
  // A new version of the photo is a different entry.
  assert.equal(urls.peek(5, "mini", "cd34"), undefined);
  c.t += TTL;
  assert.equal(urls.peek(5, "mini", "ab12"), undefined);
});

test("clear forgets every entry, and a signing still in flight does not come back", async () => {
  const { callWS, calls } = fakeWS();
  const urls = createImageUrls(callWS, { now: clock().now });
  await urls.get(5, "mini", "ab12");
  urls.clear();
  assert.equal(urls.peek(5, "mini", "ab12"), undefined);
  const pending = urls.get(6, "mini", "ab12");
  urls.clear();
  await pending;
  assert.equal(urls.peek(6, "mini", "ab12"), undefined);
  await urls.get(5, "mini", "ab12");
  assert.equal(calls.length, 3);
});

test("get refuses a size the view does not serve and a bad part id", async () => {
  const { callWS, calls } = fakeWS();
  const urls = createImageUrls(callWS, { now: clock().now });
  assert.equal(await urls.get(5, "huge", "ab12"), null);
  assert.equal(await urls.get("x", "mini", "ab12"), null);
  assert.equal(calls.length, 0);
});

test("resizeSize scales the longest side down to 1000 and keeps the ratio", () => {
  assert.deepEqual(resizeSize(4000, 3000), { width: 1000, height: 750 });
  assert.deepEqual(resizeSize(3000, 4000), { width: 750, height: 1000 });
});

test("resizeSize never upscales", () => {
  assert.deepEqual(resizeSize(800, 600), { width: 800, height: 600 });
  assert.deepEqual(resizeSize(1000, 1000), { width: 1000, height: 1000 });
});

test("resizeSize returns integers of at least 1 and honours a custom longest side", () => {
  assert.deepEqual(resizeSize(3333, 1111), { width: 1000, height: 333 });
  assert.deepEqual(resizeSize(10000, 1), { width: 1000, height: 1 });
  assert.deepEqual(resizeSize(400, 200, 100), { width: 100, height: 50 });
});

test("a callWS that throws synchronously returns null and the next get tries again", async () => {
  let n = 0;
  const callWS = (msg) => {
    n += 1;
    if (n === 1) throw new Error("hass not ready"); // not async: throws before returning a promise
    return Promise.resolve({ path: `${msg.path}&authSig=ok` });
  };
  const urls = createImageUrls(callWS, { now: clock().now });
  assert.equal(await urls.get(5, "mini", "ab12"), null);
  assert.equal(await urls.get(5, "mini", "ab12"), "/api/cajonera/imagen/5/mini?v=ab12&authSig=ok");
  assert.equal(n, 2);
});

test("jpegPayload strips the data: prefix of a JPEG export", () => {
  assert.deepEqual(jpegPayload("data:image/jpeg;base64,/9j/AA=="), { base64: "/9j/AA==" });
});

test("jpegPayload: a canvas that did not make a JPEG, or an empty one, is unreadable", () => {
  assert.deepEqual(jpegPayload("data:image/png;base64,iVBO"), { error: "decode" });
  assert.deepEqual(jpegPayload("data:,"), { error: "decode" });
  assert.deepEqual(jpegPayload("data:image/jpeg;base64,"), { error: "decode" });
  assert.deepEqual(jpegPayload(undefined), { error: "decode" });
});

test("jpegPayload: base64 past the service limit is too big, at the limit it is sent", () => {
  assert.equal(MAX_PHOTO_BASE64, 3_000_000);
  const prefix = "data:image/jpeg;base64,";
  assert.deepEqual(jpegPayload(prefix + "A".repeat(MAX_PHOTO_BASE64 + 1)), { error: "big" });
  assert.equal(jpegPayload(prefix + "A".repeat(MAX_PHOTO_BASE64)).base64.length, MAX_PHOTO_BASE64);
});
