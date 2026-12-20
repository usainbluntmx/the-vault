import test from "node:test";
import assert from "node:assert/strict";
import { blendRgb, parseHex, rgbCss } from "../chartColor.ts";

test("parseHex handles #rgb, #rrggbb and rejects junk", () => {
  assert.deepEqual(parseHex("#c6ff3d"), [198, 255, 61]);
  assert.deepEqual(parseHex("#f00"), [255, 0, 0]);
  assert.deepEqual(parseHex("#FF0000"), [255, 0, 0]);
  assert.deepEqual(parseHex(" #ff4d3d "), [255, 77, 61]);
  assert.equal(parseHex("rgb(1,2,3)"), null);
  assert.equal(parseHex("#12"), null);
});

test("blendRgb: 0 is the first colour, 1 is the second, 0.5 is the midpoint", () => {
  assert.deepEqual(blendRgb("#ff4d3d", "#c6ff3d", 0), [255, 77, 61]);
  assert.deepEqual(blendRgb("#ff4d3d", "#c6ff3d", 1), [198, 255, 61]);
  assert.deepEqual(blendRgb("#000000", "#ffffff", 0.5), [128, 128, 128]);
  // clamped outside [0, 1]
  assert.deepEqual(blendRgb("#000000", "#ffffff", 2), [255, 255, 255]);
  assert.deepEqual(blendRgb("#000000", "#ffffff", -1), [0, 0, 0]);
});

test("blendRgb: unparsable inputs fall back to the valid side", () => {
  assert.deepEqual(blendRgb("nope", "#c6ff3d", 0.2), [198, 255, 61]);
  assert.deepEqual(blendRgb("#ff4d3d", "nope", 0.2), [255, 77, 61]);
});

test("rgbCss: rgb / rgba strings", () => {
  assert.equal(rgbCss([198, 255, 61]), "rgb(198, 255, 61)");
  assert.equal(rgbCss([255, 77, 61], 0.3), "rgba(255, 77, 61, 0.3)");
});
