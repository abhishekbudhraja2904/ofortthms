// Guest wifi gateway handler: field names, answers, list file, guest page. The database call is faked.
import assert from "node:assert/strict";
import { DEFAULT_WIFI, checkLogin, stayCode, surnameOf, wifiNorm, type WifiData } from "../src/domain/wifi.ts";
import { answer, handleWifi, listCsv, portalPage, readCreds } from "../worker/wifi.ts";

const t = async (name: string, f: () => unknown | Promise<unknown>) => {
  try { await f(); console.log("ok  ", name); } catch (e) { console.log("FAIL", name, "\n   ", (e as Error).message); process.exitCode = 1; }
};
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => new Request("https://x.test" + path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
const calls: { fn: string; args: any }[] = [];
const fake = (result: any) => async (fn: string, args: any) => { calls.push({ fn, args }); return result; };

await t("the usual field names are all understood, from JSON and from a form post", async () => {
  assert.deepEqual(await readCreds(post("/", { room: "101", surname: "Sharma" })), { user: "101", secret: "Sharma", code: "" });
  assert.deepEqual(await readCreds(post("/", { username: "101", password: "x" })), { user: "101", secret: "x", code: "" });
  const form = new Request("https://x.test/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "username=101&password=Sharma" });
  assert.deepEqual(await readCreds(form), { user: "101", secret: "Sharma", code: "" });
  assert.deepEqual(await readCreds(new Request("https://x.test/", { method: "POST", body: "not json" })), { user: "", secret: "", code: "" });
});
await t("answers: 200 lets in, 401 no match, 429 locked, 503 off; the secret only when asked", async () => {
  const ok = { ok: true, kind: "guest", user: "101", name: "Rahul", until: "2026-01-01T06:30:00Z", max_devices: 3, secret: "sharma" };
  assert.equal(answer(ok).status, 200);
  assert.equal((await answer(ok).json()).secret, undefined);
  assert.equal((await answer(ok, true).json()).secret, "sharma");
  assert.equal(answer({ ok: false, reason: "no_match" }).status, 401);
  assert.equal(answer({ ok: false, reason: "bad_key" }).status, 401);
  assert.equal(answer({ ok: false, reason: "locked" }).status, 429);
  assert.equal(answer({ ok: false, reason: "off" }).status, 503);
  assert.equal(answer(null).status, 401);
});
await t("check: needs the key, passes the login on, never passes a device", async () => {
  calls.length = 0;
  const r0 = await handleWifi(post("/api/wifi/check", { room: "101", surname: "s" }), fake({ ok: true }), null);
  assert.equal(r0!.status, 401); assert.equal(calls.length, 0);
  const r = await handleWifi(post("/api/wifi/check", { room: "101", surname: "Sharma" }, { "x-wifi-key": "wk_abc" }), fake({ ok: true, user: "101", name: "Rahul" }), "1.1.1.1");
  assert.equal(r!.status, 200);
  assert.deepEqual(calls[0], { fn: "wifi_check_key", args: { p_key: "wk_abc", p_user: "101", p_secret: "Sharma", p_ip: null } });
  const r2 = await handleWifi(post("/api/wifi/check", { room: "101", surname: "x" }, { authorization: "Bearer wk_zzz" }), fake({ ok: false, reason: "no_match" }), null);
  assert.equal(r2!.status, 401); assert.equal(calls[1].args.p_key, "wk_zzz");
  const g = await handleWifi(new Request("https://x.test/api/wifi/check"), fake({}), null);
  assert.equal(g!.status, 405);
});
await t("a database failure is a 502, not a leak", async () => {
  const r = await handleWifi(post("/api/wifi/check", { room: "1", surname: "x" }, { "x-wifi-key": "k" }), async () => { throw new Error("secret detail"); }, null);
  assert.equal(r!.status, 502); assert.ok(!(await r!.text()).includes("secret detail"));
});
await t("list: csv by default, json on request, quotes handled, bad key refused", async () => {
  const accounts = [{ user: "101", password: "sharma", until: "2026-01-01T06:30:00Z", name: "Rahul", kind: "guest" }, { user: "wed", password: "a,b", until: "x", name: 'He said "hi"', kind: "voucher" }];
  const r = await handleWifi(new Request("https://x.test/api/wifi/list", { headers: { "x-wifi-key": "k" } }), fake({ ok: true, accounts }), null);
  const text = await r!.text();
  assert.equal(r!.headers.get("content-type"), "text/csv; charset=utf-8");
  assert.equal(text.split("\n")[0], "user,password,until,name,kind");
  assert.ok(text.includes('wed,"a,b",x,"He said ""hi""",voucher'));
  const j = await handleWifi(new Request("https://x.test/api/wifi/list?format=json", { headers: { "x-wifi-key": "k" } }), fake({ ok: true, accounts }), null);
  assert.equal((await j!.json()).accounts.length, 2);
  const bad = await handleWifi(new Request("https://x.test/api/wifi/list", { headers: { "x-wifi-key": "k" } }), fake({ ok: false, reason: "bad_key" }), null);
  assert.equal(bad!.status, 401);
  assert.equal(listCsv([]), "user,password,until,name,kind\n");
});
await t("guest page: passes the device address, returns the secret for the gateway form", async () => {
  calls.length = 0;
  const r = await handleWifi(post("/api/wifi/portal", { code: "abc123def4", user: "101", password: "Sharma" }), fake({ ok: true, kind: "guest", user: "101", name: "Rahul", secret: "sharma" }), "5.5.5.5");
  assert.equal(r!.status, 200); assert.equal((await r!.json()).secret, "sharma");
  assert.equal(calls[0].args.p_ip, "5.5.5.5"); assert.equal(calls[0].args.p_code, "abc123def4");
  const none = await handleWifi(post("/api/wifi/portal", { user: "1", password: "x" }), fake({}), null);
  assert.equal(none!.status, 404);
});
await t("guest page is plain html, escapes the hotel name and message, and 404s for an unknown code", async () => {
  const html = portalPage("abc123def4", { name: "<b>Hotel</b> & Co", welcome: '"><script>alert(1)</script>', mode: "surname", login_url: "https://gw.example/login" });
  assert.ok(!html.includes("<script>alert(1)</script>") && !html.includes("<b>Hotel</b>"));
  assert.ok(html.includes("Surname") && html.includes('"https://gw.example/login"'));
  const sneaky = portalPage("abc123def4", { name: "H", welcome: "", mode: "surname", login_url: "https://a.example/</script><script>alert(2)</script>" });
  assert.ok(!sneaky.includes("</script><script>alert(2)"));
  assert.ok(portalPage("abc123def4", { name: "H", welcome: "", mode: "code", login_url: "" }).includes("Wifi code"));
  const ok = await handleWifi(new Request("https://x.test/wifi/abc123def4"), fake({ name: "H", welcome: "", mode: "surname", login_url: "" }), null);
  assert.equal(ok!.status, 200); assert.ok((await ok!.text()).includes("<form"));
  const miss = await handleWifi(new Request("https://x.test/wifi/abc123def4"), fake(null), null);
  assert.equal(miss!.status, 404);
  assert.equal(await handleWifi(new Request("https://x.test/api/other"), fake({}), null), null);
});

// ---- the matching rule used by the demo (same rule as the database)
const now = new Date("2026-12-31T08:00:00Z");
const data: WifiData = {
  settings: { ...DEFAULT_WIFI, enabled: true },
  guests: [{ room: "101", guest: "Rahul Sharma", surname: "Sharma", code: "AB12CD", until: "2026-12-31T09:00:00Z", reservation_id: "r1" }, { room: "102", guest: "Anita D'Souza", surname: "D'Souza", code: "ZZ99ZZ", until: "2026-12-30T09:00:00Z", reservation_id: "r2" }],
  vouchers: [{ id: "v1", label: "Hall", username: "hall1", secret: "Party-2026", expires_at: "2027-01-01T00:00:00Z", revoked: false, created_at: "" }, { id: "v2", label: "Old", username: "old1", secret: "abcdef", expires_at: "2026-12-01T00:00:00Z", revoked: false, created_at: "" }],
  attempts: [],
};
await t("names are compared without case, spaces or symbols", () => {
  assert.equal(wifiNorm(" D'Souza "), "dsouza"); assert.equal(surnameOf("Anita  D'Souza "), "D'Souza"); assert.equal(surnameOf(""), "");
  assert.equal(wifiNorm("Müller"), "müller");
});
await t("surname login: case, spaces and the full name all work; wrong name, empty room and expired stay do not", () => {
  assert.equal(checkLogin(data, "101", "SHARMA", now).ok, true);
  assert.equal(checkLogin(data, " 101 ", " Rahul Sharma", now).ok, true);
  assert.equal(checkLogin(data, "101", "Verma", now).ok, false);
  assert.equal(checkLogin(data, "103", "Sharma", now).ok, false);
  assert.equal(checkLogin(data, "102", "dsouza", now).ok, false);
  assert.equal(checkLogin(data, "101", "Sharma", new Date("2026-12-31T09:00:01Z")).ok, false);
  assert.equal(checkLogin(data, "", "x", now).ok, false);
});
await t("code mode accepts the stay code only; vouchers work until they end; off and locked are reported", () => {
  const c = { ...data, settings: { ...data.settings, mode: "code" as const } };
  assert.equal(checkLogin(c, "101", "ab12cd", now).ok, true); assert.equal(checkLogin(c, "101", "Sharma", now).ok, false);
  assert.deepEqual(checkLogin(data, "hall1", "party2026", now), { ok: true, kind: "voucher", name: "Hall", until: "2027-01-01T00:00:00Z" });
  assert.equal(checkLogin(data, "old1", "abcdef", now).ok, false);
  assert.equal(checkLogin({ ...data, vouchers: [{ ...data.vouchers[0], revoked: true }] }, "hall1", "party2026", now).ok, false);
  assert.deepEqual(checkLogin({ ...data, settings: { ...data.settings, enabled: false } }, "101", "sharma", now), { ok: false, reason: "off" });
  assert.deepEqual(checkLogin(data, "101", "sharma", now, 8), { ok: false, reason: "locked" });
});
await t("stay codes are six characters and stable", () => { assert.equal(stayCode("abc").length, 6); assert.equal(stayCode("abc"), stayCode("abc")); assert.notEqual(stayCode("abc"), stayCode("abd")); });
