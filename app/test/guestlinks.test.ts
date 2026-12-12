import assert from "node:assert/strict";
import { MemoryDataApi } from "../src/data/memory.ts";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { formCMissing, hoursLeft, parsePublicRoute } from "../src/domain/guestlinks.ts";

// routes
assert.deepEqual(parsePublicRoute("#/book/my-hotel-abc12"), { kind: "book", key: "my-hotel-abc12" });
assert.deepEqual(parsePublicRoute("#/checkin/0123456789abcdef0123456789abcdef"), { kind: "checkin", key: "0123456789abcdef0123456789abcdef" });
assert.equal(parsePublicRoute("#/book/"), null);
assert.equal(parsePublicRoute("#/something/else"), null);
assert.equal(parsePublicRoute(""), null);

// Form C helpers
assert.equal(hoursLeft("2026-12-12T10:00:00Z", new Date("2026-12-12T20:00:00Z").getTime()), 14);
assert.equal(hoursLeft("2026-12-12T10:00:00Z", new Date("2026-12-13T12:00:00Z").getTime()), -2);
assert.equal(formCMissing({}).length, 7);
assert.equal(formCMissing({ dob: "1990-01-01", passport_expiry: "2030-01-01", visa_no: "V1", visa_expiry: "2027-01-01", arrival_date: "2026-12-01", arrived_from: "Paris", purpose: "Tourism" }).length, 0);

const api = new MemoryDataApi();
const su = defaultSetup(); su.hotel.name = "Link Hotel"; su.ownerName = "Owner"; su.prefix = "LK";
await api.createHotelFromSetup(buildSetupPayload(su) as any);
const types = await api.listRoomTypes();
const today = api.exportState().hotel ? new Date().toISOString().slice(0, 10) : "";
const addD = (d: string, n: number) => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

// booking link: unknown before it exists, then works
assert.equal(await api.publicHotel("link-hotel-demo1"), null);
const slug = await api.getPublicSlug();
assert.equal(await api.getPublicSlug(), slug);
const ph = await api.publicHotel(slug);
assert.equal(ph?.name, "Link Hotel");
assert.ok(ph!.room_types.length > 0);
const ok = { name: "Asha Rao", phone: "9811122233", check_in: addD(today, 5), check_out: addD(today, 7), adults: 2, room_type_id: types[0].id, note: "Late" };
await api.submitBookRequest(slug, ok);
await assert.rejects(() => api.submitBookRequest(slug, { ...ok, name: " " }), /name/);
await assert.rejects(() => api.submitBookRequest(slug, { ...ok, phone: "abc" }), /phone/);
await assert.rejects(() => api.submitBookRequest(slug, { ...ok, check_in: addD(today, -2) }), /dates/);
await assert.rejects(() => api.submitBookRequest(slug, { ...ok, check_out: ok.check_in }), /dates/);
await assert.rejects(() => api.submitBookRequest("wrong-link", ok), /not valid/);
for (let i = 0; i < 4; i++) await api.submitBookRequest(slug, ok);
await assert.rejects(() => api.submitBookRequest(slug, ok), /Too many/);
const reqs = await api.listBookingRequests();
assert.equal(reqs.length, 5);
assert.equal(reqs[0].status, "new");
assert.equal(reqs[0].type_name, types[0].name);
await api.setBookingRequestStatus(reqs[0].id, "replied");
assert.equal((await api.listBookingRequests()).filter((r) => r.status === "replied").length, 1);

// self check-in link
const rid = await api.createReservation({ guest: { name: "Karl Meyer", phone: "9822233344" }, room_type_id: types[0].id, check_in: addD(today, 2), check_out: addD(today, 4), nightly_rate: 3000 });
const link = await api.getCheckinLink(rid);
assert.equal(link.token.length, 32);
assert.equal(link.done_at, null);
const info = await api.preCheckinGet(link.token);
assert.equal(info?.guest, "Karl");
assert.equal(info?.open, true);
assert.equal(await api.preCheckinGet("0".repeat(32)), null);
await assert.rejects(() => api.preCheckinSave(link.token, { id_type: "" as any, id_number: "X", is_foreign: false }), /ID type/);
await assert.rejects(() => api.preCheckinSave(link.token, { id_type: "passport", id_number: " ", is_foreign: false }), /ID number/);
await api.preCheckinSave(link.token, { id_type: "passport", id_number: "P1234567", is_foreign: true, nationality: "German", arrival_time: "15:30", form_c: { dob: "1985-03-02", visa_no: "V99", purpose: "Tourism", evil: "x" } as any });
const after = await api.getCheckinLink(rid);
assert.ok(after.done_at);
assert.equal(after.arrival_time, "15:30");
const gid = (await api.listReservations()).find((r) => r.id === rid)!.guest_id;
const gi = await api.getGuestId(gid);
assert.equal(gi.id_number, "P1234567"); assert.equal(gi.is_foreign, true); assert.equal(gi.nationality, "German");

// Form C: shown once the foreign guest is in house; saved with unknown keys dropped
const room = (await api.listRoomBoard())[0];
await api.assignRoom(rid, room.room_id);
assert.equal((await api.listFormC()).length, 0);
await api.saveFormC(gid, { dob: "1985-03-02", visa_no: "V100", junk: "x" } as any);
assert.deepEqual((api as any).guests.find((g: any) => g.id === gid).formC, { dob: "1985-03-02", visa_no: "V100" });
// a foreign guest who is in the house shows on the Form C list, with the hours counted from check-in
const seeded = new MemoryDataApi({ seedDemoData: true });
await seeded.createHotelFromSetup(buildSetupPayload(su) as any);
const inHouse = (await seeded.listGuestIdStatus())[0];
assert.ok(inHouse, "the demo hotel has a guest in house");
{
  await seeded.saveGuestId(inHouse.guest_id, { id_type: "passport", id_number: "Z9", is_foreign: true, nationality: "French" });
  const list = await seeded.listFormC();
  assert.equal(list.length, 1);
  assert.equal(list[0].nationality, "French");
  assert.equal(list[0].in_house, true);
  assert.equal(list[0].form_c, null);
}
console.log("guestlinks tests passed");
