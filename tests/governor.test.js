const test = require("node:test"), assert = require("node:assert");
require("../arena-runtime.js");
const make = () => { const g = ArenaRuntime.createResolutionGovernor({ steps: [1, 0.8, 0.5], slowMs: 22, fastMs: 18, apply() {} }); return g; };
const feed = (g, ms, seconds) => { for (let t = 0; t < seconds * 1000; t += ms) g.sample(ms); };
test("isolated stalls do not drop resolution", () => {
  const g = make();
  for (let s = 0; s < 5; s++) { feed(g, 16.7, 0.9); g.sample(50); g.sample(50); }
  assert.strictEqual(g.scale, 1);
});
test("sustained slow frames drop, and 60 Hz vsync frames recover", () => {
  const g = make();
  feed(g, 30, 3); assert.strictEqual(g.scale, 0.5);
  feed(g, 16.7, 7); assert.strictEqual(g.scale, 1);
});
test("starts at a remembered scale, ignores an unknown one, and can still recover", () => {
  const at = start => ArenaRuntime.createResolutionGovernor({ steps: [1, 0.8, 0.5], slowMs: 22, fastMs: 18, start, apply() {} });
  assert.strictEqual(at(0.5).scale, 0.5);
  assert.strictEqual(at(0.7).scale, 1);
  const g = at(0.5); feed(g, 16.7, 7); assert.strictEqual(g.scale, 1);
});
