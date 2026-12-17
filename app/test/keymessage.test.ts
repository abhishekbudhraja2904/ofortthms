import assert from "node:assert/strict";
import { buildKeyMessage, isEmail, mailtoLink, whatsappLink, whatsappNumber } from "../src/domain/keymessage.ts";

// phone numbers for WhatsApp
assert.equal(whatsappNumber("98765 43210"), "919876543210");
assert.equal(whatsappNumber("+91 98765-43210"), "919876543210");
assert.equal(whatsappNumber("09876543210"), "919876543210");
assert.equal(whatsappNumber("+44 7700 900123"), "447700900123");
assert.equal(whatsappNumber("guest@example.com"), null);
assert.equal(whatsappNumber("12345"), null);
assert.equal(whatsappNumber(""), null);
assert.ok(isEmail("a@b.co") && !isEmail("98765") && !isEmail("a@b"));

// guest message
const g = buildKeyMessage({ kind: "guest", hotel: "Hotel Sunrise", name: "Abhishek Budhraja", receiver: " guest@example.com ", room: "101", endsAt: "2026-12-18T06:30:00.000Z" });
assert.match(g.text, /^Hello Abhishek,/);
assert.match(g.text, /Welcome to Hotel Sunrise\. Your phone key for room 101 is ready\./);
assert.match(g.text, /Sign up or log in with guest@example\.com\./);
assert.match(g.text, /works until 18 Dec, 12:00 pm/i);
assert.ok(g.text.includes("https://play.google.com/store/apps/details?id=com.tongtongsuo.app") && g.text.includes("https://apps.apple.com/app/id1033046018"), "both app links are in the message");
assert.equal(g.subject, "Your phone key for Hotel Sunrise");
assert.ok(!g.text.includes("  ,") && !g.text.includes("\n\n\n"));

// staff messages
const h = buildKeyMessage({ kind: "housekeeping", hotel: "Hotel Sunrise", name: "Sunita", receiver: "9876543210", floors: ["Floor 1", "Floor 2"], endsAt: "2026-12-30T06:30:00.000Z" });
assert.match(h.text, /sent you a housekeeping phone key \(Floor 1, Floor 2\)\./);
assert.equal(h.subject, "Your housekeeping phone key for Hotel Sunrise");
const m = buildKeyMessage({ kind: "master", hotel: "Hotel Sunrise", name: "", receiver: "boss@example.com", endsAt: "2026-12-30T06:30:00.000Z" });
assert.match(m.text, /^Hello there,/); assert.match(m.text, /sent you a master phone key\./);
// a bad date never prints a half sentence
assert.ok(!buildKeyMessage({ kind: "master", hotel: "H", name: "X", receiver: "x@y.co", endsAt: "nonsense" }).text.includes("works until"));

// links
assert.equal(whatsappLink("98765 43210", "Hi there & more").startsWith("https://wa.me/919876543210?text="), true);
assert.ok(whatsappLink("98765 43210", "Hi there & more").endsWith(encodeURIComponent("Hi there & more")));
assert.equal(whatsappLink("guest@example.com", "x"), "https://wa.me/?text=x");
assert.equal(mailtoLink("guest@example.com", "Sub ject", "Line1\nLine2"), "mailto:guest@example.com?subject=Sub%20ject&body=Line1%0ALine2");
assert.equal(mailtoLink("9876543210", "S", "B"), "mailto:?subject=S&body=B");
console.log("keymessage: ok");
