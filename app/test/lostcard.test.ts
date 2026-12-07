// Lost staff card: the lost-card card and the checklist of doors (demo store). Same fields as supabase/migrations/0031_lost_card_doors.sql.
import assert from "node:assert/strict";
import { buildSetupPayload, defaultSetup } from "../src/domain/setup.ts";
import { MemoryDataApi } from "../src/data/memory.ts";

const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};

await t("a lost master card keeps a list of doors where the lost-card card was shown", async () => {
  const api = new MemoryDataApi();
  const s = defaultSetup(); s.hotel.name = "Lost Hotel"; s.ownerName = "Owner"; s.prefix = "LH";
  await api.createHotelFromSetup(buildSetupPayload(s) as any);
  const id = await api.addStaffCard({ holder: "Night manager", card_type: "master", card_id: "ABCD1234" });
  await api.setStaffCardStatus(id, "lost");
  let c = (await api.listStaffCards())[0];
  assert.equal(c.block_card_made_at, null);
  assert.deepEqual(c.blocked_doors, []);
  await api.markBlockCardMade(id);
  await api.setBlockedDoors(id, ["Room 101", "Store room", "Room 101"]);
  c = (await api.listStaffCards())[0];
  assert.ok(c.block_card_made_at);
  assert.deepEqual(c.blocked_doors, ["Room 101", "Store room"]);
});
