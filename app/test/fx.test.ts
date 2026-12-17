import assert from "node:assert/strict";
import { FX_INFO, FX_KEYS, allOn, effectiveFx, fxAttr, holdProgress, magnetOffset, parseFx, tiltFrom } from "../src/domain/fx.ts";

assert.equal(FX_KEYS.length, 9);
for (const k of FX_KEYS) assert.ok(FX_INFO[k].label && FX_INFO[k].blurb.length > 10, k + " is described");
assert.deepEqual(parseFx(null), allOn()); assert.deepEqual(parseFx({}), allOn()); assert.deepEqual(parseFx("nonsense"), allOn());
assert.equal(parseFx({ magnetic: false }).magnetic, false); assert.equal(parseFx({ magnetic: false }).pill_glide, true);
assert.equal(parseFx({ magnetic: "no" }).magnetic, true, "only a real false switches off");
// reduced motion beats everything
assert.equal(FX_KEYS.every((k) => effectiveFx(allOn(), true)[k] === false), true);
assert.deepEqual(effectiveFx(parseFx({ skeleton: false }), false), parseFx({ skeleton: false }));
assert.equal(fxAttr(parseFx({ magnetic: false, velocity_tilt: false })).split(" ").length, 7);
assert.equal(fxAttr(effectiveFx(allOn(), true)), "");
// hold
assert.equal(holdProgress(0, 900), 0); assert.equal(holdProgress(450, 900), 0.5); assert.equal(holdProgress(5000, 900), 1); assert.equal(holdProgress(-5, 900), 0);
// magnet: nothing far away, a lean when near, capped
const r = { left: 100, top: 100, width: 100, height: 40 };
assert.deepEqual(magnetOffset(r, 400, 400), { x: 0, y: 0 });
const near = magnetOffset(r, 230, 120);
assert.ok(near.x > 0 && near.x <= 7 && Math.abs(near.y) <= 7);
assert.equal(magnetOffset(r, 150, 120).x, 0, "pointer in the middle: no lean");
assert.ok(magnetOffset(r, 20000, 120).x === 0, "far right is outside the zone");
// tilt: capped, and the right direction
assert.equal(tiltFrom(0, 0).ry, 0);
assert.ok(tiltFrom(10, 0).ry === 4, "fast right is capped at 4 degrees");
assert.ok(tiltFrom(0.5, 0).ry > 0 && tiltFrom(-0.5, 0).ry < 0);
assert.ok(tiltFrom(0, 10).rx === -4);
console.log("fx: ok");
