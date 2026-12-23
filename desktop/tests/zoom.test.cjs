const assert = require("node:assert/strict");
const {test} = require("node:test");
const {clampZoom, stepZoom, zoomKey} = require("../../build/electron/zoom");

test("o zoom fica entre 50% e 200% e ignora valores inválidos", () => {
  assert.equal(clampZoom(0.1), 0.5);
  assert.equal(clampZoom(5), 2);
  assert.equal(clampZoom(1.25), 1.25);
  for (const bad of [undefined, null, "2", NaN, -1, 0, [2]]) assert.equal(clampZoom(bad), 1);
});

test("o zoom anda pelos degraus e para nos limites", () => {
  assert.equal(stepZoom(1, "in"), 1.1);
  assert.equal(stepZoom(1, "out"), 0.9);
  assert.equal(stepZoom(1.2, "in"), 1.25);
  assert.equal(stepZoom(1.2, "out"), 1.1);
  assert.equal(stepZoom(2, "in"), 2);
  assert.equal(stepZoom(0.5, "out"), 0.5);
  assert.equal(stepZoom(1.75, "reset"), 1);
});

test("atalhos Ctrl + +, Ctrl + - e Ctrl + 0", () => {
  const key = (value, extra = {}) => zoomKey({type: "keyDown", key: value, control: true, ...extra});
  assert.deepEqual(["+", "=", "-", "0", "a"].map(value => key(value)), ["in", "in", "out", "reset", undefined]);
  assert.equal(key("", {code: "NumpadAdd"}), "in");
  assert.equal(key("+", {control: false, meta: true}), "in");
  assert.equal(key("+", {control: false}), undefined);
  assert.equal(key("+", {alt: true}), undefined);
  assert.equal(key("+", {type: "keyUp"}), undefined);
});
