// The setup guides shown in the HMS ("Setup guide" in the menu). Plain words, one small job per step.
// Pure data and helpers so they can be tested. `go` is the page the step's button opens.

export type GuideId = "start" | "phone";

export interface GuideStep {
  id: string;
  title: string;
  /** Short lines. Each line is one paragraph. */
  lines: string[];
  go?: { page: string; label: string };
  /** A file the step needs, shown as a download button. */
  download?: { href: string; label: string };
  /** Only for full HMS hotels (not lock-software-only hotels). */
  hmsOnly?: boolean;
  /** Only the owner can do it. */
  ownerOnly?: boolean;
  /** What a lock-software-only hotel sees instead. */
  hlsVersion?: { lines: string[]; go?: { page: string; label: string } };
}

export const TTLOCK_ANDROID = "https://play.google.com/store/apps/details?id=com.tongtongsuo.app";
export const TTLOCK_IOS = "https://apps.apple.com/app/id1033046018";

export const START_STEPS: GuideStep[] = [
  { id: "hotel", title: "Check your hotel details", go: { page: "hotelstaff", label: "Open Hotel and staff" },
    lines: ["Your hotel's name, address, phone number and GSTIN are printed on every bill and invoice.", "Open Hotel and staff, read them once, and fix anything that is wrong."] },
  { id: "rooms", title: "Check your rooms and floors", go: { page: "rooms", label: "Open Rooms and floors" },
    lines: ["Every room should be there, on the right floor.", "Missing rooms? Use Add rooms: choose the floor, how many rooms, and the room type."] },
  { id: "locknos", title: "Type each room's lock number", go: { page: "rooms", label: "Open Rooms and floors" },
    lines: ["The key card encoder needs the lock number of each room. Without it, no key card can be made for that room.", "Type it next to each room, or paste them all at once with Lock numbers in bulk."] },
  { id: "rates", title: "Check your rates and items", go: { page: "rates", label: "Open Rates and items" }, hmsOnly: true, ownerOnly: true,
    lines: ["Check the price of each room type. Add the things you sell on the bill, like food, laundry and minibar.", "Check the GST rates too. They decide the tax on every bill."] },
  { id: "staff", title: "Add your team", go: { page: "hotelstaff", label: "Open Hotel and staff" }, ownerOnly: true,
    lines: ["Press Add staff for each person. Choose their job: manager, front desk, housekeeping or accountant.", "Each person signs in with their own email, and sees only what their job needs."] },
  { id: "helper", title: "Set up the key card helper on the front desk PC", download: { href: "/downloads/ofortt-key-helper.zip", label: "Download key card helper" }, go: { page: "keys", label: "Open Check-in and keys" },
    lines: ["On the front desk PC, press Download key card helper below. Right-click the zip and choose Extract All.", "Plug in the card encoder. In the new folder, double-click Install.bat.", "Put a card that opens one of your doors on the encoder when it asks.", "It shows a pairing code. In Check-in and keys, press Set up the key-card helper and paste the code.", "After this the helper starts by itself every time you sign in to Windows."] },
  { id: "testkey", title: "Make one test key card", go: { page: "keys", label: "Open Check-in and keys" },
    lines: ["Press + Walk-in. Enter a name, choose a free room and make the key card.", "Try the card on that room's door. When it opens, you are set.", "Then check the test guest out, so the room is free again."],
    hlsVersion: { go: { page: "desk", label: "Open Front desk" }, lines: ["Open Front desk, then the Rooms tab. Tap a free room, press Book, enter a name and the days, then press Make guest card.", "Try the card on that room's door. When it opens, you are set.", "Then check the test guest out, so the room is free again."] } },
  { id: "booking", title: "Try one booking and one bill", go: { page: "reservations", label: "Open Reservations" }, hmsOnly: true,
    lines: ["Make a test booking, check the guest in, and add a charge like a meal.", "Take a payment and make the GST invoice. This shows you the full path from booking to bill.", "Then check the guest out."] },
  { id: "daily", title: "Learn the daily routine", go: { page: "dayclose", label: "Open Day close and cash" }, hmsOnly: true,
    lines: ["Morning: look at Today and Front desk for arrivals and departures.", "During the day: check guests in and out, and add charges to their bills.", "Night: do Day close, so the cash and the day's totals are saved."] },
  { id: "help", title: "Know where to get help", go: { page: "service", label: "Open Service" },
    lines: ["Lock or encoder problem? Open Service and press Report a problem. It opens WhatsApp to your OFORT service executive with everything written.", "Anything else about the HMS: Help and support."] },
];

export const PHONE_STEPS: GuideStep[] = [
  { id: "feature", title: "Check that Phone keys is switched on", go: { page: "phonekeys", label: "Open Phone keys" },
    lines: ["Phone keys work with Bluetooth locks, using the free TTLock app. OFORT switches the feature on for your hotel.", "If Phone keys is not in your Setup menu, ask OFORT to switch it on."] },
  { id: "account", title: "Make a TTLock account for the hotel", ownerOnly: true,
    lines: ["Install the free TTLock app on your phone (Android or iPhone, links below) and sign up with the hotel's email or phone number.", "Keep the password safe. This account owns your hotel's locks.", "If OFORT looks after the locks for you from its own account, skip this step and the next two."] },
  { id: "addlocks", title: "Add each lock in the TTLock app", ownerOnly: true,
    lines: ["In the TTLock app press the + button and choose the lock type. Stand next to the lock and touch it so it wakes up.", "Name each lock after its room, like 101 or 202. This makes matching them easy later.", "Do this for every lock. Your installer can do it for you at installation."] },
  { id: "connect", title: "Connect your TTLock account to the HMS", go: { page: "phonekeys", label: "Open Phone keys" }, ownerOnly: true,
    lines: ["In Phone keys, find Your TTLock account. Type the same email or phone number and password you use in the TTLock app, then press Connect.", "The HMS checks the login with TTLock and shows how many locks it found. Your password is stored locked away and never shown again.", "Added a lock later? Press Refresh locks."] },
  { id: "map", title: "Say which lock is on which room", go: { page: "phonekeys", label: "Open Phone keys" },
    lines: ["In Phone keys, the card called Lock on each room lists your rooms. Pick the matching lock for each one.", "A guest's phone key only opens the lock for their own room."] },
  { id: "staffkeys", title: "Give keys to your staff", go: { page: "phonekeys", label: "Open Phone keys" },
    lines: ["In Staff phone keys, choose Master (every lock) or Housekeeping (only the floors you tick).", "Type the person's name and the email or phone number of their TTLock account. They must sign up in the TTLock app with exactly that.", "Choose how many days the key lasts, then send. Press WhatsApp or Email next to their name to tell them it is ready."] },
  { id: "guestkeys", title: "Give a key to a guest", go: { page: "keys", label: "Open Check-in and keys" },
    lines: ["Open the guest's stay and the Keys sheet. In the Phone key box type the guest's email or phone number and send.", "The key works until check-out, and is removed by itself when you check the guest out.", "Press WhatsApp or Email under the key. It tells the guest to install TTLock and sign up with the same email or number."] },
  { id: "test", title: "Test it with your own phone first", go: { page: "phonekeys", label: "Open Phone keys" },
    lines: ["Send a key to your own TTLock account. At the door: turn Bluetooth on, touch the lock to wake it, hold your phone close and tap the key in the app.", "It must open before you give keys to real guests."] },
  { id: "tips", title: "Good to know", lines: [
    "A door with the deadbolt thrown (the app says the door is double-locked) cannot be opened by any phone key. Keep the emergency key for those.",
    "If a stay is made longer, the guest's phone key does not grow with it. Remove it and send a new one.",
    "The lock must have battery. Change batteries when the app warns you.",
    "Staff and guests need the free TTLock app and their own account. There is no way around that."] },
];

export const guideSteps = (id: GuideId, opts: { hls: boolean; owner: boolean }): GuideStep[] =>
  (id === "start" ? START_STEPS : PHONE_STEPS).filter((s) => !(opts.hls && s.hmsOnly)).map((s) => (opts.hls && s.hlsVersion ? { ...s, ...s.hlsVersion } : s));

/** Steps the person's job can do. Others stay in the list, marked "ask the owner". */
export const canDoStep = (s: GuideStep, owner: boolean): boolean => !s.ownerOnly || owner;

export const progress = (steps: GuideStep[], done: readonly string[]): { done: number; total: number; next: GuideStep | null } => {
  const set = new Set(done);
  const n = steps.filter((s) => set.has(s.id)).length;
  return { done: n, total: steps.length, next: steps.find((s) => !set.has(s.id)) ?? null };
};
