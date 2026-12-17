import assert from "node:assert/strict";
import { checkInvoice, checkRates, checkTax, missingHmsSteps, taxPayload } from "../src/domain/hmsdetails.ts";

assert.deepEqual(missingHmsSteps(undefined), [], "the demo is never asked");
assert.deepEqual(missingHmsSteps([]), ["rates", "tax", "invoice"]);
assert.deepEqual(missingHmsSteps(["tax"]), ["rates", "invoice"]);
assert.deepEqual(missingHmsSteps(["rates", "tax", "invoice"]), []);

assert.equal(checkRates([{ name: "Standard", rate: "2500" }]), null);
assert.match(checkRates([{ name: "Deluxe", rate: "" }])!, /Deluxe/);
assert.match(checkRates([{ name: "Suite", rate: "0" }])!, /above zero/);
assert.match(checkRates([])!, /no room types/);

const ok = { thr: "7500", low: "5", high: "18", other: "18" };
assert.equal(checkTax(ok), null);
assert.match(checkTax({ ...ok, low: "-1" })!, /zero or more/);
assert.match(checkTax({ ...ok, high: "" })!, /above the limit/);
assert.match(checkTax({ ...ok, other: "180" })!, /100/);
assert.deepEqual(taxPayload(ok), { thr: 7500, low: 5, high: 18, other: 18 });

const inv = { gstin: "", address: "", city: "", phone: "", invoice_prefix: "INV" };
assert.equal(checkInvoice(inv), null, "a hotel without GST registration can leave the GSTIN blank");
assert.equal(checkInvoice({ ...inv, gstin: "07abcde1234f1z5" }), null);
assert.match(checkInvoice({ ...inv, gstin: "123" })!, /15/);
assert.match(checkInvoice({ ...inv, invoice_prefix: "bad prefix!" })!, /prefix/);
console.log("hmsdetails: ok");
