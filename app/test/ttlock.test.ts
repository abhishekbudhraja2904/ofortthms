import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { missingSecrets, ttLockList, ttToken, type TtDeps } from "../worker/ttlock.ts";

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
console.log("ttlock: ok");
