// Makes the key pair for push notifications. Run once on your own PC:   node tools/vapid-keys.mjs
// It prints two lines. Put each in Cloudflare (Workers > ofortthms > Settings > Variables and Secrets):
//   VAPID_PUBLIC_KEY   (plain text is fine)
//   VAPID_PRIVATE_KEY  (type: Secret)
// The private key is shown only here. Never paste it in chat, in an email or in the code.
import { generateKeyPairSync } from "node:crypto";
const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const pub = publicKey.export({ format: "jwk" });
const prv = privateKey.export({ format: "jwk" });
const raw = Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, "base64url"), Buffer.from(pub.y, "base64url")]);
console.log("VAPID_PUBLIC_KEY=" + raw.toString("base64url"));
console.log("VAPID_PRIVATE_KEY=" + prv.d);
