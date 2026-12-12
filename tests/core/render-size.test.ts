import test from "node:test";
import assert from "node:assert/strict";
import { scenePixelRatio } from "../../src/viewer/renderSize";

test("small screens keep native detail up to 2x while large canvases stay within budget", () => {
  assert.equal(scenePixelRatio(390, 844, 3), 2);
  assert.equal(scenePixelRatio(1366, 768, 1), 1);
  assert.equal(scenePixelRatio(0, 0, 2), 2);
  for (const [w, h, dpr] of [
    [1440, 900, 2],
    [1920, 1080, 2],
    [3840, 2160, 1],
  ]) {
    const ratio = scenePixelRatio(w, h, dpr);
    assert.ok(ratio > 0 && ratio <= dpr);
    assert.ok(Math.floor(w * ratio) * Math.floor(h * ratio) <= 2_400_000);
  }
});
