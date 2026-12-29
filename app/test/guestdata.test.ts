import assert from "node:assert/strict";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { MemoryDataApi } from "../src/data/memory.ts";
import { suggestForStay } from "../src/domain/guestProfile.ts";

const TODAY = "2035-06-10";
const api = new MemoryDataApi({ today: () => TODAY, seedDemoData: true });
const s = defaultSetup(); s.hotel.name = "T"; s.ownerName = "O";
await api.createHotelFromSetup(buildSetupPayload(s) as any);

const guests = await api.listGuests();
const marks = await api.guestMarks(guests.map((g) => g.id));
const ret = guests.find((g) => marks[g.id]?.visits >= 2)!;
assert.ok(ret, "the demo has a returning guest");
assert.equal(marks[ret.id].open_issues, 1); assert.equal(marks[ret.id].has_profile, true);
assert.equal(guests.filter((g) => marks[g.id].visits >= 2).length, 1);

const { profile, notes } = await api.getGuestProfile(ret.id);
assert.equal(profile.prefs.diet, "jain"); assert.equal(notes.length, 2);

// the suggestions for the booking that arrives today
const visits = await api.getGuestHistory(ret.id);
const arriving = visits.find((v) => v.status === "booked")!;
const tips = suggestForStay({ profile, notes, visits, checkIn: arriving.check_in, checkOut: arriving.check_out, today: TODAY });
assert.ok(tips.some((t) => /Unresolved from before: The AC/.test(t.title)));
assert.ok(tips.some((t) => /Anniversary falls during the stay/.test(t.title)));

// resolving the issue clears the mark; opening it again brings it back
const issue = notes.find((n) => n.kind === "issue")!;
await api.setGuestNoteDone(issue.id, true, "Serviced the AC");
assert.equal((await api.guestMarks([ret.id]))[ret.id].open_issues, 0);
assert.equal((await api.getGuestProfile(ret.id)).notes.find((n) => n.id === issue.id)!.resolution, "Serviced the AC");
await api.setGuestNoteDone(issue.id, false);
assert.equal((await api.guestMarks([ret.id]))[ret.id].open_issues, 1);

// a new note and a new preference
await api.saveGuestProfile(ret.id, { ...profile, vip: true, prefs: { ...profile.prefs, allergies: "peanuts" } });
assert.equal((await api.getGuestProfile(ret.id)).profile.prefs.allergies, "peanuts"); assert.equal((await api.guestMarks([ret.id]))[ret.id].vip, true);
await assert.rejects(() => api.addGuestNote(ret.id, { kind: "note", body: "  " }), /write something/);
await assert.rejects(() => api.addGuestNote(ret.id, { kind: "prep", body: "x" }), /needs a team/);
await assert.rejects(() => api.getGuestProfile("nope"), /not found/);

// preparation tasks go to their team and leave when done
const b = arriving.reservation_id;
const p1 = await api.addGuestNote(ret.id, { kind: "prep", body: "Extra pillows", reservation_id: b, team: "housekeeping" });
await api.addGuestNote(ret.id, { kind: "prep", body: "No peanuts at breakfast", reservation_id: b, team: "restaurant" });
assert.equal((await api.listPrepTasks("housekeeping")).length, 1);
assert.equal((await api.listPrepTasks("restaurant"))[0].guest, ret.name);
assert.ok((await api.listPrepTasks("housekeeping"))[0].room);
assert.equal((await api.listPrepTasks()).length, 2);
await api.setGuestNoteDone(p1, true);
assert.equal((await api.listPrepTasks("housekeeping")).length, 0);
assert.equal((await api.getGuestProfile(ret.id)).notes.some((n) => n.kind === "prep" && n.body === "Extra pillows"), true);

// everything survives a save and load of the demo state
const copy = new MemoryDataApi({ today: () => TODAY });
copy.importState(api.exportState());
assert.equal((await copy.getGuestProfile(ret.id)).profile.vip, true); assert.equal((await copy.listPrepTasks("restaurant")).length, 1);
console.log("guestdata: ok");
