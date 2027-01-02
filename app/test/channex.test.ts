// The Channex server piece (app/worker/index.ts): only the platform owner may use it, the key is never shown, errors are plain.
import assert from "node:assert/strict";
import worker, { setWaiter, type Env } from "../worker/index.ts";
setWaiter(async () => {});

const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};

const KEY = "secret-key-123";
const env = (over: Partial<Env> = {}): Env => ({
  ASSETS: { fetch: async () => new Response("app file") },
  CHANNEX_API_KEY: KEY,
  CHANNEX_BASE_URL: "https://staging.channex.io/api/v1",
  SUPABASE_URL: "https://example.supabase.co",
  ...over,
});
const req = (path = "/api/channex/test", init: RequestInit = {}) =>
  new Request("https://hms.test" + path, { method: "POST", headers: { authorization: "Bearer user-jwt", apikey: "anon" }, ...init });

/** Pretends to be Supabase (is the caller the platform owner?) and Channex. */
function fakeNet(opts: { admin?: boolean; channex?: () => Response | Promise<Response> }) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers ?? {}).forEach((v, k) => { headers[k] = v; });
    calls.push({ url, headers });
    if (url.includes("/rest/v1/rpc/am_platform_admin")) return new Response(JSON.stringify(!!opts.admin), { status: 200 });
    if (url.includes("channex.io")) return opts.channex ? opts.channex() : new Response(JSON.stringify({ data: [] }), { status: 200 });
    throw new Error("unexpected call " + url);
  }) as any;
  return calls;
}

await t("files that are not /api/ still come from the app", async () => {
  const r = await worker.fetch(new Request("https://hms.test/index.html"), env());
  assert.equal(await r.text(), "app file");
});

await t("someone who is not the platform owner is refused and Channex is never called", async () => {
  const calls = fakeNet({ admin: false });
  const r = await worker.fetch(req(), env());
  assert.equal(r.status, 403);
  assert.ok(!calls.some((c) => c.url.includes("channex.io")));
});

await t("no login at all is refused", async () => {
  fakeNet({ admin: true });
  const r = await worker.fetch(new Request("https://hms.test/api/channex/test", { method: "POST" }), env());
  assert.equal(r.status, 403);
});

await t("the owner gets the property names, and the key goes to Channex but never back to the browser", async () => {
  const calls = fakeNet({ admin: true, channex: () => new Response(JSON.stringify({ data: [{ id: "1", attributes: { title: "Moonshine Alaska" } }] }), { status: 200 }) });
  const r = await worker.fetch(req(), env());
  const text = await r.text();
  const body = JSON.parse(text);
  assert.equal(body.ok, true);
  assert.deepEqual(body.properties, ["Moonshine Alaska"]);
  assert.match(body.message, /test account/);
  assert.ok(!text.includes(KEY));
  const cx = calls.find((c) => c.url.includes("channex.io"))!;
  assert.equal(cx.headers["user-api-key"], KEY);
  assert.ok(cx.url.startsWith("https://staging.channex.io/api/v1/properties"));
});

await t("a missing key says what to do", async () => {
  fakeNet({ admin: true });
  const body = await (await worker.fetch(req(), env({ CHANNEX_API_KEY: undefined }))).json() as any;
  assert.equal(body.ok, false);
  assert.match(body.message, /CHANNEX_API_KEY/);
});

await t("a refused key is explained in plain words", async () => {
  fakeNet({ admin: true, channex: () => new Response("{}", { status: 401 }) });
  const text = await (await worker.fetch(req(), env())).text();
  const body = JSON.parse(text);
  assert.equal(body.ok, false);
  assert.match(body.message, /refused the key/);
  assert.ok(!text.includes(KEY));
});

await t("Channex being unreachable is reported, not thrown", async () => {
  fakeNet({ admin: true, channex: () => { throw new Error("network down"); } });
  const body = await (await worker.fetch(req(), env())).json() as any;
  assert.equal(body.ok, false);
  assert.match(body.message, /Could not reach Channex/);
});

await t("only POST works and other /api/ paths are not found", async () => {
  fakeNet({ admin: true });
  assert.equal((await worker.fetch(req("/api/channex/test", { method: "GET" }), env())).status, 405);
  assert.equal((await worker.fetch(req("/api/other"), env())).status, 404);
});

// ---- connecting a hotel: property, room types, rate plans ----
function fakeChannex(admin = true, fail: (method: string, path: string) => Response | null = () => null) {
  const calls: { method: string; path: string; body: any }[] = [];
  let n = 0;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    if (url.includes("/rest/v1/rpc/am_platform_admin")) return new Response(JSON.stringify(admin), { status: 200 });
    const path = url.replace("https://staging.channex.io/api/v1", "");
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ method, path, body });
    const f = fail(method, path);
    if (f) return f;
    n++;
    return new Response(JSON.stringify({ data: { id: "cx-" + n, attributes: { id: "cx-" + n } } }), { status: 201 });
  }) as any;
  return calls;
}
const sync = (data: unknown, e = env()) => worker.fetch(new Request("https://hms.test/api/channex/sync-hotel", { method: "POST", headers: { authorization: "Bearer user-jwt", apikey: "anon", "content-type": "application/json" }, body: JSON.stringify(data) }), e);
const hotel = (over: any = {}) => ({
  name: "Moonshine Alaska", timezone: "Asia/Kolkata", property_id: null,
  room_types: [
    { id: "t1", name: "Deluxe", count: 2, base_rate: 3000, channex_room_type_id: null, channex_rate_plan_id: null },
    { id: "t2", name: "Suite", count: 1, base_rate: 6000, channex_room_type_id: null, channex_rate_plan_id: null },
  ], ...over,
});

await t("connecting a new hotel creates the property, each room type and a rate plan, and sends no prices", async () => {
  const calls = fakeChannex();
  const text = await (await sync(hotel())).text();
  const body = JSON.parse(text);
  assert.equal(body.ok, true);
  assert.equal(body.property_id, "cx-1");
  assert.deepEqual(calls.map((c) => c.method + " " + c.path), ["POST /properties", "POST /room_types", "POST /rate_plans", "POST /room_types", "POST /rate_plans"]);
  assert.deepEqual(calls[0].body.property, { title: "Moonshine Alaska", currency: "INR", timezone: "Asia/Kolkata", property_type: "hotel" });
  assert.equal(calls[1].body.room_type.count_of_rooms, 2);
  assert.equal(calls[1].body.room_type.property_id, "cx-1");
  assert.equal(calls[2].body.rate_plan.room_type_id, "cx-2");
  assert.equal(calls[2].body.rate_plan.title, "Deluxe Standard");
  assert.equal(calls[2].body.rate_plan.options[0].rate, 0);
  assert.deepEqual(body.room_types.map((r: any) => [r.id, r.channex_room_type_id, r.channex_rate_plan_id]), [["t1", "cx-2", "cx-3"], ["t2", "cx-4", "cx-5"]]);
  assert.ok(!text.includes(KEY));
});

await t("running it again with everything linked changes nothing", async () => {
  const calls = fakeChannex();
  const body = await (await sync(hotel({ property_id: "P", room_types: [{ id: "t1", name: "Deluxe", count: 2, channex_room_type_id: "R", channex_rate_plan_id: "RP" }] }))).json() as any;
  assert.equal(calls.length, 0);
  assert.equal(body.ok, true);
  assert.match(body.message, /nothing new/);
});

await t("running it again fills only the gap (a missing rate plan)", async () => {
  const calls = fakeChannex();
  const body = await (await sync(hotel({ property_id: "P", room_types: [{ id: "t1", name: "Deluxe", count: 2, channex_room_type_id: "R", channex_rate_plan_id: null }] }))).json() as any;
  assert.deepEqual(calls.map((c) => c.path), ["/rate_plans"]);
  assert.equal(calls[0].body.rate_plan.room_type_id, "R");
  assert.deepEqual(body.room_types[0], { id: "t1", channex_room_type_id: "R", channex_rate_plan_id: "cx-1" });
});

await t("one room type failing does not lose the others, and the answer says which one", async () => {
  let roomCalls = 0;
  const calls = fakeChannex(true, (m, p) => {
    if (p === "/room_types") { roomCalls++; if (roomCalls === 1) return new Response(JSON.stringify({ errors: { details: { title: ["is taken"] } } }), { status: 422 }); }
    return null;
  });
  const body = await (await sync(hotel())).json() as any;
  assert.equal(body.ok, false);
  assert.match(body.message, /Deluxe: Channex said no \(422\)/);
  assert.equal(body.room_types[0].channex_room_type_id, null);
  assert.equal(body.room_types[1].channex_rate_plan_id !== null, true);
  assert.equal(body.property_id, "cx-1");
  assert.ok(!calls.some((c) => c.path === "/rate_plans" && c.body.rate_plan.title === "Deluxe Standard"));
});

await t("a room type with no rooms is skipped, not sent", async () => {
  const calls = fakeChannex();
  const body = await (await sync(hotel({ room_types: [{ id: "t1", name: "Empty", count: 0 }] }))).json() as any;
  assert.deepEqual(calls.map((c) => c.path), ["/properties"]);
  assert.match(body.message, /no rooms of this type/);
});

await t("if the property cannot be created nothing else is attempted", async () => {
  const calls = fakeChannex(true, (m, p) => (p === "/properties" ? new Response("{}", { status: 401 }) : null));
  const body = await (await sync(hotel())).json() as any;
  assert.equal(body.ok, false);
  assert.match(body.message, /refused the key/);
  assert.equal(calls.length, 1);
});

await t("connecting a hotel is for the platform owner only", async () => {
  const calls = fakeChannex(false);
  const r = await sync(hotel());
  assert.equal(r.status, 403);
  assert.equal(calls.length, 0);
});

// ---- the scheduled job ----
import { runJob } from "../worker/index.ts";
const jobEnv = (over: Partial<Env> = {}): Env => env({ CHANNEX_JOB_TOKEN: "job-token", SUPABASE_ANON_KEY: "anon-key", ...over });
const dueHotel = (over: any = {}) => ({
  hotel_id: "h1", name: "Moonshine", property_id: "P", seq: 7, full: true, from: "2026-12-08", days: 3, pricing: { rules: [], meals: [] }, snapshot: null,
  room_types: [{ id: "t1", base_rate: 3000, channex_room_type_id: "R1", channex_rate_plan_id: "RP1", avail: [2, 2, 1] }], ...over,
});
/** Fake database (the two job functions) and fake Channex (availability and restrictions). */
function fakeJob(opts: { due?: any[]; claimFails?: boolean; channex?: (path: string) => Response | null } = {}) {
  const calls: { fn: string; args?: any; path?: string; body?: any; headers: Record<string, string> }[] = [];
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    const headers: Record<string, string> = {};
    new Headers(init?.headers ?? {}).forEach((v, k) => { headers[k] = v; });
    const body = init?.body ? JSON.parse(init.body) : undefined;
    if (url.includes("/rest/v1/rpc/")) {
      const fn = url.split("/rpc/")[1];
      calls.push({ fn, args: body, headers });
      if (opts.claimFails && fn === "channex_job_claim") return new Response("{}", { status: 401 });
      if (fn === "channex_job_claim") return new Response(JSON.stringify(opts.due ?? []), { status: 200 });
      return new Response(null, { status: 204 });
    }
    const path = url.replace("https://staging.channex.io/api/v1", "");
    calls.push({ fn: "channex", path, body, headers });
    return opts.channex?.(path) ?? new Response(JSON.stringify({ data: [{ id: "task", type: "task" }], meta: { message: "Success", warnings: [] } }), { status: 200 });
  }) as any;
  return calls;
}

await t("the job sends free rooms then prices, and reports the snapshot back", async () => {
  const calls = fakeJob({ due: [dueHotel()] });
  const r = await runJob(jobEnv());
  assert.equal(r.ok, true);
  assert.match(r.message, /Sent 1 hotel/);
  const cx = calls.filter((c) => c.fn === "channex");
  assert.deepEqual(cx.map((c) => c.path), ["/availability", "/restrictions"]);
  assert.deepEqual(cx[0].body.values, [
    { property_id: "P", room_type_id: "R1", date_from: "2026-12-08", date_to: "2026-12-09", availability: 2 },
    { property_id: "P", room_type_id: "R1", date_from: "2026-12-10", date_to: "2026-12-10", availability: 1 },
  ]);
  assert.deepEqual(cx[1].body.values, [{ property_id: "P", rate_plan_id: "RP1", date_from: "2026-12-08", date_to: "2026-12-10", rate: "3000.00", min_stay_arrival: 1, max_stay: 0, stop_sell: false, closed_to_arrival: false, closed_to_departure: false }]);
  assert.equal(cx[0].headers["user-api-key"], KEY);
  const done = calls.find((c) => c.fn === "channex_job_done")!;
  assert.equal(done.args.p_token, "job-token");
  assert.equal(done.args.p_seq, 7);
  assert.equal(done.args.p_full, true);
  assert.equal(done.args.p_error, null);
  assert.deepEqual(done.args.p_snapshot.a.t1, [2, 2, 1]);
  const claim = calls.find((c) => c.fn === "channex_job_claim")!;
  assert.equal(claim.headers.apikey, "anon-key");
});

await t("when nothing is due nothing is sent", async () => {
  const calls = fakeJob({ due: [] });
  const r = await runJob(jobEnv());
  assert.equal(r.ok, true);
  assert.match(r.message, /Nothing to send/);
  assert.ok(!calls.some((c) => c.fn === "channex"));
});

await t("only changed nights go out after the first send", async () => {
  const first = dueHotel();
  const snap = { from: "2026-12-08", a: { t1: [2, 2, 1] }, r: { t1: [3000, 3000, 3000] }, q: { t1: ["m1|x0|s0|c0|d0", "m1|x0|s0|c0|d0", "m1|x0|s0|c0|d0"] } };
  const calls = fakeJob({ due: [dueHotel({ full: false, snapshot: snap, room_types: [{ ...first.room_types[0], avail: [2, 1, 1] }] })] });
  await runJob(jobEnv());
  const cx = calls.filter((c) => c.fn === "channex");
  assert.deepEqual(cx.map((c) => c.path), ["/availability"]);
  assert.deepEqual(cx[0].body.values, [{ property_id: "P", room_type_id: "R1", date_from: "2026-12-09", date_to: "2026-12-09", availability: 1 }]);
});

await t("values Channex rejects are reported as an error and the snapshot is not saved", async () => {
  const calls = fakeJob({ due: [dueHotel()], channex: () => new Response(JSON.stringify({ data: [], meta: { message: "Success", warnings: [{ room_type_id: "R1", warning: { availability: ["exceeds count"] } }] } }), { status: 200 }) });
  const r = await runJob(jobEnv());
  assert.equal(r.ok, false);
  assert.match(r.message, /rejected 1 value/);
  const done = calls.find((c) => c.fn === "channex_job_done")!;
  assert.match(done.args.p_error, /rejected 1 value/);
  assert.equal(done.args.p_snapshot, null);
});

await t("Channex being busy (429) stops the run and the other hotels wait", async () => {
  const calls = fakeJob({ due: [dueHotel(), dueHotel({ hotel_id: "h2", name: "Second" })], channex: () => new Response("{}", { status: 429 }) });
  const r = await runJob(jobEnv());
  assert.equal(r.failed, 2);
  // the first hotel is tried, waits as Channex asked, tries once more, then the run stops; the second hotel is not tried at all
  assert.equal(calls.filter((c) => c.fn === "channex").length, 2);
  assert.equal(calls.filter((c) => c.fn === "channex_job_done").length, 2);
});

await t("a missing secret is explained and nothing is called", async () => {
  const calls = fakeJob({ due: [dueHotel()] });
  const r = await runJob(env({ CHANNEX_JOB_TOKEN: undefined }));
  assert.equal(r.ok, false);
  assert.match(r.message, /CHANNEX_JOB_TOKEN/);
  assert.equal(calls.length, 0);
});

await t("a refused database call is reported without sending anything", async () => {
  const calls = fakeJob({ claimFails: true });
  const r = await runJob(jobEnv());
  assert.equal(r.ok, false);
  assert.match(r.message, /Check CHANNEX_JOB_TOKEN/);
  assert.ok(!calls.some((c) => c.fn === "channex"));
});

await t("run-now is for the platform owner only; the scheduled job runs on its own", async () => {
  fakeNet({ admin: false });
  const denied = await worker.fetch(req("/api/channex/run-now"), jobEnv());
  assert.equal(denied.status, 403);
  const calls = fakeJob({ due: [] });
  let waited: Promise<unknown> | null = null;
  await (worker as any).scheduled({}, jobEnv(), { waitUntil: (p: Promise<unknown>) => { waited = p; } });
  await waited;
  assert.ok(calls.some((c) => c.fn === "channex_job_claim"));
});

// ---- bringing in bookings ----
import { pollBookings } from "../worker/index.ts";
import { slimRevision } from "../worker/bookings.ts";

const revItem = (id: string, booking: string, status = "new", over: any = {}) => ({
  type: "booking_revision", id,
  attributes: {
    id, property_id: "P", booking_id: booking, unique_id: "BDC-" + booking, ota_reservation_code: booking, ota_name: "Booking.com", status,
    payment_collect: "ota", arrival_date: "2026-12-20", departure_date: "2026-12-22", amount: "6000.00", currency: "INR", notes: "Late arrival",
    occupancy: { adults: 2, children: 0, infants: 0 },
    guarantee: { card_number: "411111******1111", cvv: "***", cardholder_name: "Anita Rao" },
    customer: { name: "Anita", surname: "Rao", phone: "9811100001", mail: "anita@example.com", address: "Somewhere 1" },
    services: [{ name: "Breakfast" }],
    rooms: [{ room_type_id: "R1", rate_plan_id: "RP1", checkin_date: "2026-12-20", checkout_date: "2026-12-22", amount: "6000.00", days: { "2026-12-20": "3000.00", "2026-12-21": "3000.00" }, occupancy: { adults: 2, children: 0, infants: 0 }, guests: [{ name: "Anita" }] }],
    ...over,
  },
});

/** Fake Channex feed (replies with the given pages in turn, then empty) and fake database. */
function fakeFeed(opts: { pages?: any[][]; applyFails?: (rev: any) => string | null; ackFails?: boolean; feedStatus?: number } = {}) {
  const calls: { kind: string; path?: string; args?: any }[] = [];
  const pages = [...(opts.pages ?? [])];
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    const body = init?.body ? JSON.parse(init.body) : undefined;
    if (url.includes("/rest/v1/rpc/")) {
      const fn = url.split("/rpc/")[1];
      calls.push({ kind: fn, args: body });
      if (fn === "channex_apply_revision") {
        const bad = opts.applyFails?.(body.p_rev);
        if (bad) return new Response(JSON.stringify({ message: bad }), { status: 400 });
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      return new Response(null, { status: 204 });
    }
    const path = url.replace("https://staging.channex.io/api/v1", "");
    calls.push({ kind: "channex " + (init?.method ?? "GET"), path });
    if (path.startsWith("/booking_revisions/feed")) {
      if (opts.feedStatus) return new Response("{}", { status: opts.feedStatus });
      return new Response(JSON.stringify({ data: pages.shift() ?? [], meta: {} }), { status: 200 });
    }
    if (path.endsWith("/ack")) return opts.ackFails ? new Response("{}", { status: 500 }) : new Response(JSON.stringify({ meta: { message: "Success" } }), { status: 200 });
    return new Response("{}", { status: 404 });
  }) as any;
  return calls;
}

await t("a booking message is reduced to what we need: no card, no e-mail", () => {
  const s = slimRevision(revItem("rev1", "B1"))!;
  assert.equal(s.booking_id, "B1");
  assert.equal(s.customer.phone, "9811100001");
  assert.equal(s.rooms[0].days!["2026-12-20"], "3000.00");
  const text = JSON.stringify(s);
  assert.ok(!text.includes("411111") && !text.includes("cvv") && !text.includes("anita@example.com") && !text.includes("Somewhere"));
  assert.equal(slimRevision({ attributes: { id: "x" } }), null);
});

await t("new bookings are saved first and confirmed to Channex after", async () => {
  const calls = fakeFeed({ pages: [[revItem("rev1", "B1"), revItem("rev2", "B2")]] });
  const r = await pollBookings(jobEnv());
  assert.equal(r.ok, true);
  assert.equal(r.received, 2);
  const order = calls.map((c) => c.kind + (c.path?.endsWith("/ack") ? ":" + c.path : ""));
  assert.deepEqual(order.slice(0, 5), ["channex GET", "channex_apply_revision", "channex POST:/booking_revisions/rev1/ack", "channex_apply_revision", "channex POST:/booking_revisions/rev2/ack"]);
  const apply = calls.find((c) => c.kind === "channex_apply_revision")!;
  assert.equal(apply.args.p_token, "job-token");
  assert.ok(!JSON.stringify(apply.args).includes("411111"));
  const report = calls.find((c) => c.kind === "channex_bookings_report")!;
  assert.equal(report.args.p_received, 2);
  assert.equal(report.args.p_error, null);
});

await t("a booking that cannot be saved is not confirmed, and its later changes wait", async () => {
  const calls = fakeFeed({
    pages: [[revItem("rev1", "B1"), revItem("rev2", "B1", "modified"), revItem("rev3", "B2")]],
    applyFails: (rev) => (rev.id === "rev1" ? "room type R1 at Channex is not connected to a room type here" : null),
  });
  const r = await pollBookings(jobEnv());
  assert.equal(r.ok, false);
  assert.equal(r.received, 1);
  assert.equal(r.failed, 1);
  assert.match(r.message, /not connected to a room type/);
  const acks = calls.filter((c) => c.path?.endsWith("/ack")).map((c) => c.path);
  assert.deepEqual(acks, ["/booking_revisions/rev3/ack"]);
  assert.equal(calls.filter((c) => c.kind === "channex_apply_revision").length, 2);   // rev2 never tried
  const report = calls.find((c) => c.kind === "channex_bookings_report")!;
  assert.match(report.args.p_error, /not connected/);
});

await t("if Channex cannot be told, the booking is already saved and counted as a problem", async () => {
  const calls = fakeFeed({ pages: [[revItem("rev1", "B1")]], ackFails: true });
  const r = await pollBookings(jobEnv());
  assert.equal(r.ok, false);
  assert.match(r.message, /could not confirm/);
  assert.equal(calls.filter((c) => c.kind === "channex_apply_revision").length, 1);
});

await t("an empty feed is fine and is reported", async () => {
  const calls = fakeFeed({ pages: [] });
  const r = await pollBookings(jobEnv());
  assert.equal(r.ok, true);
  assert.equal(r.message, "No new bookings.");
  assert.equal(calls.find((c) => c.kind === "channex_bookings_report")!.args.p_received, 0);
});

await t("a Channex problem is reported and nothing is saved", async () => {
  const calls = fakeFeed({ feedStatus: 401 });
  const r = await pollBookings(jobEnv());
  assert.equal(r.ok, false);
  assert.match(r.message, /refused the key/);
  assert.ok(!calls.some((c) => c.kind === "channex_apply_revision"));
  assert.match(calls.find((c) => c.kind === "channex_bookings_report")!.args.p_error, /refused the key/);
});

await t("missing secrets are explained before anything is called", async () => {
  const calls = fakeFeed({});
  const r = await pollBookings(env({ CHANNEX_JOB_TOKEN: undefined }));
  assert.equal(r.ok, false);
  assert.match(r.message, /CHANNEX_JOB_TOKEN/);
  assert.equal(calls.length, 0);
});

await t("the schedule fetches bookings only every 10 minutes, rooms and prices every time", async () => {
  for (const [minute, expectFeed] of [[0, true], [2, false], [10, true], [14, false]] as const) {
    const calls = fakeFeed({ pages: [] });
    const waited: Promise<unknown>[] = [];
    await (worker as any).scheduled({ scheduledTime: Date.UTC(2026, 11, 10, 9, minute) }, jobEnv(), { waitUntil: (p: Promise<unknown>) => { waited.push(p); } });
    await Promise.all(waited);
    assert.equal(calls.some((c) => c.path?.startsWith("/booking_revisions/feed")), expectFeed, `minute ${minute}`);
    assert.ok(calls.some((c) => c.kind === "channex_job_claim"), `rooms and prices at minute ${minute}`);
  }
});

await t("run-now brings in bookings and sends rooms and prices", async () => {
  fakeNet({ admin: true });
  const base = globalThis.fetch;
  const calls = fakeFeed({ pages: [[revItem("rev1", "B1")]] });
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: any, init?: any) => {
    const url = String(input?.url ?? input);
    if (url.includes("am_platform_admin")) return new Response("true", { status: 200 });
    if (url.includes("channex_job_claim")) { calls.push({ kind: "channex_job_claim" }); return new Response("[]", { status: 200 }); }
    return inner(input, init);
  }) as any;
  const res = await worker.fetch(req("/api/channex/run-now"), jobEnv());
  const body: any = await res.json();
  assert.equal(body.ok, true);
  assert.match(body.message, /Bookings: Brought in 1/);
  assert.ok(calls.some((c) => c.kind === "channex_apply_revision"));
  void base;
});

// ---- the webhook and the sending limits ----
import { sameSecret, sendValues } from "../worker/index.ts";
import { Limiter } from "../worker/ari.ts";

const SECRET = "x".repeat(32);
const hook = (secret: string | null, method = "POST") => new Request("https://hms.test/api/channex/webhook", { method, headers: secret === null ? {} : { "x-channex-webhook-secret": secret }, body: method === "POST" ? "{}" : undefined });

await t("the webhook refuses a wrong or missing secret and never calls Channex", async () => {
  const calls = fakeNet({});
  assert.equal((await worker.fetch(hook("nope"), env({ CHANNEX_WEBHOOK_SECRET: SECRET }))).status, 401);
  assert.equal((await worker.fetch(hook(null), env({ CHANNEX_WEBHOOK_SECRET: SECRET }))).status, 401);
  assert.equal(calls.length, 0);
});

await t("the webhook is off until the secret is set", async () => {
  fakeNet({});
  assert.equal((await worker.fetch(hook("anything"), env())).status, 503);
});

await t("only POST is accepted", async () => {
  fakeNet({});
  assert.equal((await worker.fetch(hook(SECRET, "GET"), env({ CHANNEX_WEBHOOK_SECRET: SECRET }))).status, 405);
});

await t("a correct secret wakes the booking pick-up and answers 200 at once", async () => {
  const calls = fakeNet({ channex: () => new Response(JSON.stringify({ data: [] }), { status: 200 }) });
  let waited: Promise<unknown> | null = null;
  const r = await worker.fetch(hook(SECRET), env({ CHANNEX_WEBHOOK_SECRET: SECRET, CHANNEX_JOB_TOKEN: "j", SUPABASE_ANON_KEY: "a" }), { waitUntil: (p: Promise<unknown>) => { waited = p; } } as any);
  assert.equal(r.status, 200);
  await waited;
  assert.ok(calls.some((c) => c.url.includes("/booking_revisions/feed")));
});

await t("sameSecret compares whole texts", () => {
  assert.equal(sameSecret("abc", "abc"), true);
  assert.equal(sameSecret("abc", "abd"), false);
  assert.equal(sameSecret("abc", "abcd"), false);
  assert.equal(sameSecret("", ""), true);
});

await t("a 429 waits as long as Channex asked, then sends the same values again", async () => {
  let n = 0; const times: number[] = [];
  globalThis.fetch = (async () => { n++; times.push(n); return n === 1 ? new Response("{}", { status: 429, headers: { "retry-after": "3" } }) : new Response(JSON.stringify({}), { status: 200 }); }) as any;
  const slept: number[] = [];
  const lim = new Limiter(() => 0, async (ms) => { slept.push(ms); });
  const err = await sendValues(env(), lim, "/restrictions", [{ a: 1 }]);
  assert.equal(err, null);
  assert.equal(n, 2);
  assert.deepEqual(slept, [3000]);
});

await t("a second 429 gives up and says it will try again", async () => {
  globalThis.fetch = (async () => new Response("{}", { status: 429, headers: { "retry-after": "1" } })) as any;
  const lim = new Limiter(() => 0, async () => {});
  assert.match(String(await sendValues(env(), lim, "/availability", [{ a: 1 }])), /try again/);
});

await t("501 values go in two requests of at most 500", async () => {
  const sizes: number[] = [];
  globalThis.fetch = (async (_u: any, init: any) => { sizes.push(JSON.parse(init.body).values.length); return new Response("{}", { status: 200 }); }) as any;
  const lim = new Limiter(() => 0, async () => {});
  await sendValues(env(), lim, "/restrictions", Array.from({ length: 501 }, (_, i) => ({ i })));
  assert.deepEqual(sizes, [500, 1]);
});
