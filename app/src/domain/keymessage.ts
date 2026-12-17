// Messages to tell a person their phone key is ready. Pure text and links: nothing is sent from here.
// The front desk presses WhatsApp or Email and the message opens ready to send from their own phone or mail app.

export type KeyKind = "guest" | "master" | "housekeeping";

export interface KeyMessageInput {
  kind: KeyKind;
  hotel: string;
  name: string;
  /** The email or phone number of their TTLock account, as typed when the key was sent. */
  receiver: string;
  /** Guest keys: the room. */
  room?: string | null;
  /** Housekeeping keys: floor labels, e.g. ["Floor 1", "Floor 2"]. */
  floors?: string[] | null;
  /** When the key stops working (ISO). */
  endsAt: string;
}

export const isEmail = (s: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());

/** Digits for a WhatsApp link. A 10-digit number is taken as Indian (+91). Returns null when it does not look like a phone number. */
export function whatsappNumber(s: string): number | string | null {
  const t = s.trim();
  if (!t || isEmail(t)) return null;
  const d = t.replace(/\D/g, "");
  if (t.startsWith("+")) return d.length >= 8 && d.length <= 15 ? d : null;
  if (d.length === 10) return "91" + d;
  if (d.length === 11 && d.startsWith("0")) return "91" + d.slice(1);
  if (d.length >= 11 && d.length <= 15) return d;
  return null;
}

const when = (iso: string): string => {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
};

export function buildKeyMessage(k: KeyMessageInput): { subject: string; text: string } {
  const first = k.name.trim().split(/\s+/)[0] || "there";
  const until = when(k.endsAt);
  const what =
    k.kind === "guest" ? `your phone key for room ${k.room ?? ""}`.trim()
    : k.kind === "master" ? "a master phone key"
    : `a housekeeping phone key${k.floors && k.floors.length ? " (" + k.floors.join(", ") + ")" : ""}`;
  const lines = [
    `Hello ${first},`,
    k.kind === "guest" ? `Welcome to ${k.hotel}. ${what[0].toUpperCase() + what.slice(1)} is ready.` : `${k.hotel} has sent you ${what}.`,
    "",
    "To use it:",
    "1. Install the free TTLock app. Android: https://play.google.com/store/apps/details?id=com.tongtongsuo.app  iPhone: https://apps.apple.com/app/id1033046018",
    `2. Sign up or log in with ${k.receiver.trim()}. Use exactly this email or phone number.`,
    "3. Your key appears in the app under eKeys.",
    "4. At the door, switch on Bluetooth, touch the lock to wake it, hold your phone close and tap the key.",
    "",
    until ? `The key works until ${until}.` : "",
  ].filter((l, i, a) => !(l === "" && (i === 0 || a[i - 1] === "")));
  return {
    subject: k.kind === "guest" ? `Your phone key for ${k.hotel}` : `Your ${k.kind === "master" ? "master" : "housekeeping"} phone key for ${k.hotel}`,
    text: lines.join("\n").trim(),
  };
}

export function whatsappLink(receiver: string, text: string): string {
  const n = whatsappNumber(receiver);
  return `https://wa.me/${n ? n : ""}?text=${encodeURIComponent(text)}`;
}

export function mailtoLink(receiver: string, subject: string, text: string): string {
  const to = isEmail(receiver) ? receiver.trim() : "";
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`;
}
