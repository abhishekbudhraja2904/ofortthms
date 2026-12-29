import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cleanCardNumber, missingSecrets, ttAddCard, ttDeleteCard, ttAuthorizeEkey, ttDeleteChunk, ttSendStaffChunk, ttDeleteEkey, ttLockList, ttLockRecords, ttSendEkey, ttSendKey, ttToken, type TtDeps } from "../worker/ttlock.ts";

const md5 = async (s: string) => createHash("md5").update(s).digest("hex");
const env = { TTLOCK_CLIENT_ID: "cid", TTLOCK_CLIENT_SECRET: "csecret", TTLOCK_USERNAME: "me@example.com", TTLOCK_PASSWORD: "Pass1234" };

function fake(answers: Record<string, unknown>, seen: { url: string; body: string }[] = []): TtDeps {
  return {
    md5,
    fetch: (async (url: string, init: any) => {
      seen.push({ url, body: String(init.body) });
      const key = Object.keys(answers).find((k) => url.endsWith(k))!;
      return { json: async () => answers[key] } as Response;
    }) as unknown as typeof fetch,
  };
}

// 1. missing secrets are named, and nothing is called
{
  assert.deepEqual(missingSecrets({}), ["TTLOCK_CLIENT_ID", "TTLOCK_CLIENT_SECRET", "TTLOCK_USERNAME", "TTLOCK_PASSWORD"]);
  assert.deepEqual(missingSecrets({ ...env, TTLOCK_PASSWORD: undefined }), ["TTLOCK_PASSWORD"]);
  let called = false;
  const r = await ttToken({ TTLOCK_CLIENT_ID: "x" }, { md5, fetch: (async () => { called = true; return {} as Response; }) as unknown as typeof fetch });
  assert.equal(r.ok, false); assert.equal(called, false);
  assert.match((r as any).message, /TTLOCK_CLIENT_SECRET/);
}

// 2. the password goes out as a lower-case MD5, never as plain text, and the lock list is read
{
  const seen: { url: string; body: string }[] = [];
  const r = await ttLockList(env, fake({
    "/oauth2/token": { access_token: "tok123", uid: 1, expires_in: 7776000 },
    "/v3/lock/list": { list: [{ lockId: 11, lockAlias: "Room 100", electricQuantity: 90 }, { lockId: 12, lockName: "M1_abc" }], pageNo: 1 },
  }, seen), 1700000000000);
  assert.equal(r.ok, true);
  assert.deepEqual(r.locks, [{ id: 11, name: "Room 100", battery: 90 }, { id: 12, name: "M1_abc", battery: null }]);
  assert.equal(r.message, "Connected to TTLock. 2 locks in the account.");
  assert.ok(seen[0].body.includes("password=" + createHash("md5").update("Pass1234").digest("hex")));
  assert.ok(!seen[0].body.includes("Pass1234"));
  assert.ok(seen[1].body.includes("accessToken=tok123") && seen[1].body.includes("date=1700000000000"));
  // read only: only the sign-in and the list were called
  assert.equal(seen.length, 2);
}

// 3. wrong login or wrong application codes give plain advice, and the secrets never appear in the message
{
  const a = await ttLockList(env, fake({ "/oauth2/token": { errcode: 10007, errmsg: "invalid account or invalid password" } }));
  assert.equal(a.ok, false); assert.match(a.message, /phone-app username or password/);
  const b = await ttLockList(env, fake({ "/oauth2/token": { errcode: 10003, errmsg: "invalid client" } }));
  assert.match(b.message, /client ID or secret/);
  for (const m of [a.message, b.message]) { assert.ok(!m.includes("csecret")); assert.ok(!m.includes("Pass1234")); }
}

// 4. an empty account and an error from the list call are both said plainly; an unreachable TTLock too
{
  const e = await ttLockList(env, fake({ "/oauth2/token": { access_token: "t" }, "/v3/lock/list": { list: [] } }));
  assert.equal(e.ok, true); assert.deepEqual(e.locks, []); assert.match(e.message, /no locks/);
  const f = await ttLockList(env, fake({ "/oauth2/token": { access_token: "t" }, "/v3/lock/list": { errcode: -2018, errmsg: "no permission" } }));
  assert.equal(f.ok, false); assert.match(f.message, /-2018/);
  const down = await ttLockList(env, { md5, fetch: (async () => { throw new Error("net"); }) as unknown as typeof fetch });
  assert.equal(down.ok, false); assert.match(down.message, /Could not reach TTLock/);
}
// 5. sending a key: one lock is picked by itself, times are right, bad input is refused before anything is called
{
  const seen: { url: string; body: string }[] = [];
  const answers = { "/oauth2/token": { access_token: "t" }, "/v3/lock/list": { list: [{ lockId: 11, lockAlias: "A" }] }, "/v3/key/send": { errcode: 0, keyId: 5 } };
  const r = await ttSendKey(env, { receiver: " guest@example.com ", hours: 2 }, fake(answers, seen), 1700000000000);
  assert.equal(r.ok, true); assert.match(r.message, /guest@example.com for 2 hours/);
  const send = seen.find((s) => s.url.endsWith("/v3/key/send"))!.body;
  assert.ok(send.includes("lockId=11") && send.includes("receiverUsername=guest%40example.com"));
  assert.ok(send.includes("startDate=1700000000000") && send.includes("endDate=" + (1700000000000 + 7200000)));
  // two locks and none chosen: nothing is sent
  const seen2: { url: string; body: string }[] = [];
  const two = await ttSendKey(env, { receiver: "a@b.co", hours: 1 }, fake({ ...answers, "/v3/lock/list": { list: [{ lockId: 1 }, { lockId: 2 }] } }, seen2));
  assert.equal(two.ok, false); assert.ok(!seen2.some((s) => s.url.endsWith("/v3/key/send")));
  // bad input never reaches TTLock
  for (const bad of [{ receiver: "", hours: 2 }, { receiver: "a@b.co", hours: 0 }, { receiver: "a@b.co", hours: 500 }]) {
    const s3: { url: string; body: string }[] = [];
    assert.equal((await ttSendKey(env, bad, fake(answers, s3))).ok, false); assert.equal(s3.length, 0);
  }
  // TTLock refusing is passed on in plain words
  const refused = await ttSendKey(env, { receiver: "a@b.co", hours: 1, lockId: 11 }, fake({ ...answers, "/v3/key/send": { errcode: 10004, errmsg: "user does not exist" } }));
  assert.equal(refused.ok, false); assert.match(refused.message, /10004/);
}
// 6. phone keys for a stay: the key id comes back, times are passed as given, a missing id is not trusted, removal calls key/delete
{
  const seen: { url: string; body: string }[] = [];
  const ok = await ttSendEkey(env, { lockId: 11, receiver: "g@x.co", startMs: 1000, endMs: 9000, keyName: "Room 101" }, fake({ "/oauth2/token": { access_token: "t" }, "/v3/key/send": { keyId: 777 } }, seen), 5);
  assert.deepEqual(ok, { ok: true, keyId: 777 });
  const body = seen.find((x) => x.url.endsWith("/v3/key/send"))!.body;
  assert.ok(body.includes("startDate=1000") && body.includes("endDate=9000") && body.includes("lockId=11") && body.includes("keyName=Room+101"));
  const noId = await ttSendEkey(env, { lockId: 11, receiver: "g@x.co", startMs: 1, endMs: 2, keyName: "R" }, fake({ "/oauth2/token": { access_token: "t" }, "/v3/key/send": { errcode: 0 } }));
  assert.equal(noId.ok, false);
  const refused = await ttSendEkey(env, { lockId: 11, receiver: "g@x.co", startMs: 1, endMs: 2, keyName: "R" }, fake({ "/oauth2/token": { access_token: "t" }, "/v3/key/send": { errcode: -3002, errmsg: "no such user" } }));
  assert.equal(refused.ok, false); assert.match((refused as any).message, /-3002/);
  const s2: { url: string; body: string }[] = [];
  const del = await ttDeleteEkey(env, 777, fake({ "/oauth2/token": { access_token: "t" }, "/v3/key/delete": { errcode: 0 } }, s2), 5);
  assert.equal(del.ok, true); assert.ok(s2[1].body.includes("keyId=777"));
  const delBad = await ttDeleteEkey(env, 777, fake({ "/oauth2/token": { access_token: "t" }, "/v3/key/delete": { errcode: -2018 } }));
  assert.equal(delBad.ok, false);
}
// 7. staff keys in chunks: one sign-in for the whole chunk, one key per lock, stop at the first refusal; removal reports what it took back
{
  const seen: { url: string; body: string }[] = [];
  let n = 100;
  const counting: TtDeps = { md5, fetch: (async (url: string, init: any) => { seen.push({ url, body: String(init.body) }); return { json: async () => url.endsWith("/oauth2/token") ? { access_token: "tok" } : { keyId: n++ } } as Response; }) as unknown as typeof fetch };
  const r = await ttSendStaffChunk(env, [601, 602, 603], { receiver: "s@x.co", keyName: "Housekeeping", startMs: 1, endMs: 2 }, counting, 5);
  assert.deepEqual(r.sent, [{ lock: 601, key: 100 }, { lock: 602, key: 101 }, { lock: 603, key: 102 }]); assert.equal(r.failed, 0);
  assert.equal(seen.filter((x) => x.url.endsWith("/oauth2/token")).length, 1);
  assert.ok(seen.every((x) => !x.url.endsWith("/v3/key/send") || x.body.includes("accessToken=tok")));
  // stops at the first refusal
  let calls = 0;
  const flaky: TtDeps = { md5, fetch: (async (url: string) => { if (url.endsWith("/oauth2/token")) return { json: async () => ({ access_token: "t" }) } as Response; calls++; return { json: async () => (calls === 2 ? { errcode: -3002, errmsg: "no user" } : { keyId: calls }) } as Response; }) as unknown as typeof fetch };
  const f = await ttSendStaffChunk(env, [1, 2, 3], { receiver: "s@x.co", keyName: "Master", startMs: 1, endMs: 2 }, flaky);
  assert.equal(f.sent.length, 1); assert.equal(f.failed, 2); assert.match(f.message, /-3002/); assert.equal(calls, 2);
  // removal: some succeed, some fail
  let d = 0;
  const del: TtDeps = { md5, fetch: (async (url: string) => { if (url.endsWith("/oauth2/token")) return { json: async () => ({ access_token: "t" }) } as Response; d++; return { json: async () => (d === 2 ? { errcode: -2018 } : { errcode: 0 }) } as Response; }) as unknown as typeof fetch };
  const x = await ttDeleteChunk(env, [{ id: "a", key_id: 1 }, { id: "b", key_id: 2 }, { id: "c", key_id: 3 }], del);
  assert.deepEqual(x.doneIds, ["a", "c"]); assert.equal(x.failed, 1); assert.match(x.message, /-2018/);
}
// 8. deadbolt: each key is made an admin key; a failure keeps the sent key in the list so it can be removed
{
  const seen: { url: string; body: string }[] = [];
  let k = 500;
  const ok: TtDeps = { md5, fetch: (async (url: string, init: any) => { seen.push({ url, body: String(init.body) }); return { json: async () => url.endsWith("/oauth2/token") ? { access_token: "tk" } : url.endsWith("/v3/key/send") ? { keyId: k++ } : { errcode: 0 } } as Response; }) as unknown as typeof fetch };
  const r = await ttSendStaffChunk(env, [1, 2], { receiver: "s@x.co", keyName: "Master", startMs: 1, endMs: 2, deadbolt: true }, ok, 9);
  assert.equal(r.sent.length, 2); assert.equal(r.failed, 0);
  const auth = seen.filter((x) => x.url.endsWith("/v3/key/authorize"));
  assert.equal(auth.length, 2); assert.ok(auth[0].body.includes("keyId=500") && auth[0].body.includes("lockId=1") && auth[0].body.includes("accessToken=tk"));
  assert.equal(seen.filter((x) => x.url.endsWith("/oauth2/token")).length, 1);
  // without the flag nothing is authorized
  const s2: { url: string; body: string }[] = [];
  await ttSendStaffChunk(env, [1], { receiver: "s@x.co", keyName: "Master", startMs: 1, endMs: 2 }, { md5, fetch: (async (url: string, init: any) => { s2.push({ url, body: String(init.body) }); return { json: async () => url.endsWith("/oauth2/token") ? { access_token: "t" } : { keyId: 1 } } as Response; }) as unknown as typeof fetch });
  assert.ok(!s2.some((x) => x.url.endsWith("/v3/key/authorize")));
  // the authorize call refused
  const bad: TtDeps = { md5, fetch: (async (url: string) => ({ json: async () => url.endsWith("/oauth2/token") ? { access_token: "t" } : url.endsWith("/v3/key/send") ? { keyId: 77 } : { errcode: -2018, errmsg: "no" } }) as Response) as unknown as typeof fetch };
  const f = await ttSendStaffChunk(env, [1, 2], { receiver: "s@x.co", keyName: "Master", startMs: 1, endMs: 2, deadbolt: true }, bad);
  assert.deepEqual(f.sent, [{ lock: 1, key: 77 }]); assert.equal(f.failed, 2); assert.match(f.message, /could not be made an admin key/);
  assert.equal((await ttAuthorizeEkey(env, 1, 2, bad)).ok, false);
}
console.log("ttlock: ok");

// 9. test cards through the gateway: digits only, goes through addType 2, bad input never reaches TTLock, removal uses deleteType 2
{
  assert.equal(cleanCardNumber(" 1234-5678 "), "12345678"); assert.equal(cleanCardNumber("12"), null); assert.equal(cleanCardNumber("AB12CD"), null); assert.equal(cleanCardNumber(""), null);
  const answers = { "/oauth2/token": { access_token: "t" }, "/v3/identityCard/addForReversedCardNumber": { errcode: 0, cardId: 321 }, "/v3/identityCard/delete": { errcode: 0 } };
  const seen: { url: string; body: string }[] = [];
  const ok = await ttAddCard(env, { lockId: 11, cardNumber: "12345678", cardName: "HMS test card", startMs: 1000, endMs: 9000 }, fake(answers, seen), 1700000000000);
  assert.deepEqual(ok, { ok: true, cardId: 321 });
  const sent = seen.find((x) => x.url.endsWith("addForReversedCardNumber"))!.body;
  assert.ok(sent.includes("addType=2") && sent.includes("lockId=11") && sent.includes("cardNumber=12345678") && sent.includes("startDate=1000") && sent.includes("endDate=9000"));
  for (const bad of [{ lockId: 11, cardNumber: "abc", cardName: "x", startMs: 1, endMs: 2 }, { lockId: 0, cardNumber: "12345678", cardName: "x", startMs: 1, endMs: 2 }, { lockId: 11, cardNumber: "12345678", cardName: "x", startMs: 5, endMs: 5 }]) {
    const s2: { url: string; body: string }[] = [];
    assert.equal((await ttAddCard(env, bad, fake(answers, s2))).ok, false); assert.equal(s2.length, 0);
  }
  const refused = await ttAddCard(env, { lockId: 11, cardNumber: "12345678", cardName: "x", startMs: 1, endMs: 2 }, fake({ ...answers, "/v3/identityCard/addForReversedCardNumber": { errcode: -3003, errmsg: "gateway offline" } }));
  assert.equal(refused.ok, false); assert.match(refused.message, /-3003/); assert.match(refused.message, /gateway must be online/);
  const noId = await ttAddCard(env, { lockId: 11, cardNumber: "12345678", cardName: "x", startMs: 1, endMs: 2 }, fake({ ...answers, "/v3/identityCard/addForReversedCardNumber": { errcode: 0 } }));
  assert.equal(noId.ok, false);
  const seen3: { url: string; body: string }[] = [];
  assert.equal((await ttDeleteCard(env, 11, 321, fake(answers, seen3))).ok, true);
  assert.ok(seen3.find((x) => x.url.endsWith("/v3/identityCard/delete"))!.body.includes("deleteType=2"));
  assert.equal((await ttDeleteCard(env, 11, 0, fake(answers))).ok, false);
  const gone = await ttDeleteCard(env, 11, 321, fake({ ...answers, "/v3/identityCard/delete": { errcode: -1021, errmsg: "This IC Card does not exist." } }));
  assert.equal(gone.ok, true); assert.match(gone.message, /already gone/);
  assert.equal((await ttDeleteCard(env, 11, 321, fake({ ...answers, "/v3/identityCard/delete": { errcode: -3003, errmsg: "x" } }))).ok, false);
}

// door history: the records are read, a failed one keeps its flag, and a long list is read page by page
{
  const seen: { url: string; body: string }[] = [];
  const page = (n: number) => Array.from({ length: n }, (_, i) => ({ recordType: 7, success: i === 0 ? 0 : 1, username: "u", keyboardPwd: "920966394", lockDate: 1000 + i }));
  const r = await ttLockRecords(env, 5, 1, 2, 3, fake({ "/oauth2/token": { access_token: "tok" }, "/v3/lockRecord/list": { list: page(2), total: 2 } }, seen));
  assert.equal(r.ok, true);
  if (r.ok) { assert.equal(r.records.length, 2); assert.equal(r.records[0].ok, false); assert.equal(r.records[1].ok, true); assert.equal(r.records[0].type, 7); assert.equal(r.total, 2); }
  assert.match(seen[1].body, /lockId=5/); assert.match(seen[1].body, /pageSize=100/);
  const bad = await ttLockRecords(env, 5, 1, 2, 1, fake({ "/oauth2/token": { access_token: "tok" }, "/v3/lockRecord/list": { errcode: -3003, errmsg: "no" } }));
  assert.equal(bad.ok, false); assert.match((bad as any).message, /-3003|3003/);
  assert.equal((await ttLockRecords(env, 0, 1, 2, 1)).ok, false);
}
console.log("door history ok");
