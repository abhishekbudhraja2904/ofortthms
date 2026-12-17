import assert from "node:assert/strict";
import { seal, unseal } from "../worker/secretbox.ts";

const a = await seal("key-one", "My P@ss word 123");
assert.match(a, /^v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/);
assert.ok(!a.includes("P@ss"), "the password is not readable in the stored text");
assert.equal(await unseal("key-one", a), "My P@ss word 123");
assert.equal(await unseal("key-two", a), null, "a different key cannot open it");
assert.equal(await unseal("key-one", a.slice(0, -4) + "AAAA"), null, "damaged text is refused");
assert.equal(await unseal("key-one", "plain password"), null, "text we did not seal is refused");
assert.notEqual(await seal("key-one", "same"), await seal("key-one", "same"), "each seal is different");
assert.equal(await unseal("key-one", await seal("key-one", "")), "", "empty text round-trips");
assert.equal(await unseal("key-one", await seal("key-one", "पासवर्ड🔑")), "पासवर्ड🔑", "any characters work");
console.log("secretbox: ok");
