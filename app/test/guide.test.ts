import assert from "node:assert/strict";
import { PHONE_STEPS, START_STEPS, canDoStep, guideSteps, progress } from "../src/domain/guide.ts";
import { hlsLocked } from "../src/domain/hls.ts";

for (const list of [START_STEPS, PHONE_STEPS]) {
  assert.equal(new Set(list.map((s) => s.id)).size, list.length, "step ids are unique");
  for (const s of list) { assert.ok(s.title.length > 3 && s.lines.length >= 1 && s.lines.every((l) => l.trim().length > 5), s.id + " has plain text"); }
}
// every button goes to a real page that an HLS hotel can open, unless the step is HMS only
for (const s of START_STEPS) if (s.go && !s.hmsOnly) assert.equal(hlsLocked(s.go.page), false, s.id + " opens a page lock-software hotels can use");
// lock-software-only hotels do not see billing steps
assert.ok(guideSteps("start", { hls: false, owner: true }).some((s) => s.id === "booking"));
assert.ok(!guideSteps("start", { hls: true, owner: true }).some((s) => s.id === "booking" || s.id === "rates" || s.id === "daily"));
assert.equal(guideSteps("phone", { hls: true, owner: true }).length, PHONE_STEPS.length, "phone key steps are the same in HLS");
// the helper step offers the download that the build ships
assert.equal(START_STEPS.find((s) => s.id === "helper")!.download!.href, "/downloads/ofortt-key-helper.zip");
// jobs
const rates = START_STEPS.find((s) => s.id === "rates")!;
assert.equal(canDoStep(rates, false), false); assert.equal(canDoStep(rates, true), true);
assert.equal(canDoStep(START_STEPS.find((s) => s.id === "rooms")!, false), true);
// progress
const steps = guideSteps("start", { hls: true, owner: true });
assert.deepEqual(progress(steps, []), { done: 0, total: steps.length, next: steps[0] });
assert.equal(progress(steps, ["hotel", "rooms"]).next!.id, "locknos");
assert.equal(progress(steps, ["hotel", "nonsense"]).done, 1, "unknown ids are ignored");
assert.equal(progress(steps, steps.map((s) => s.id)).next, null);
console.log("guide: ok");
