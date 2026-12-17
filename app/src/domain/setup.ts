// First-login setup: the wizard's answers, and the payload that create_hotel_from_setup() takes.

export interface SetupType { id: string; name: string; rate: number }
export interface SetupArea { id: string; name: string; on: boolean }
export interface SetupGroup { id: string; name: string }

export interface SetupState {
  hotel: { name: string; city: string; phone: string; gstin: string; checkin: string; checkout: string };
  types: SetupType[];
  floors: number;
  /** Rooms on a floor unless that floor is listed in floorRooms. */
  perFloor: number;
  /** Floors that have a different number of rooms: floor number -> rooms. */
  floorRooms: Record<number, number>;
  ground: boolean;
  paint: Record<string, string>; // room number -> type id
  common: SetupArea[];
  groups: SetupGroup[];
  access: Record<string, boolean>; // "groupId|f1" or "groupId|areaId"
  guestAccess: Record<string, boolean>; // area id -> true
  tax: { thr: number; low: number; high: number; other: number };
  prefix: string;
  ownerName: string;
  nextId: number;
}

export const STEP_TITLES = [
  "Your hotel", "Room types and rates", "Floors and rooms", "Common areas with locks",
  "Key card access", "Billing and GST", "Review",
];

export function defaultSetup(): SetupState {
  const areas: Array<[string, boolean]> = [
    ["Main entrance", true], ["Lift", true], ["Reception back door", true], ["Staff room", false],
    ["Store room", true], ["Gym", false], ["Swimming pool", false], ["Terrace", false],
    ["Parking gate", false], ["Kitchen", false],
  ];
  return {
    hotel: { name: "", city: "", phone: "", gstin: "", checkin: "14:00", checkout: "12:00" },
    types: [
      { id: "t1", name: "Standard", rate: 2500 },
      { id: "t2", name: "Deluxe", rate: 3500 },
      { id: "t3", name: "Suite", rate: 5500 },
    ],
    floors: 3, perFloor: 8, floorRooms: {}, ground: false, paint: {},
    common: areas.map((a, i) => ({ id: "c" + (i + 1), name: a[0], on: a[1] })),
    groups: [
      { id: "g1", name: "Housekeeping" }, { id: "g2", name: "Manager" },
      { id: "g3", name: "Maintenance" }, { id: "g4", name: "Security" },
    ],
    access: {}, guestAccess: { c1: true, c2: true },
    // Demo values, not tax advice. Confirm with the hotel's accountant.
    tax: { thr: 7500, low: 5, high: 18, other: 18 },
    prefix: "INV", ownerName: "Hotel owner", nextId: 20,
  };
}

export const floorNumbers = (s: SetupState): number[] =>
  Array.from({ length: s.floors }, (_, i) => i + (s.ground ? 0 : 1));

/** How many rooms a floor has. */
export const roomsOnFloor = (s: SetupState, floor: number): number => s.floorRooms[floor] ?? s.perFloor;

/** 101, 102 ... ; the ground floor gives 001, 002 ... */
export const roomNumber = (floor: number, i: number): string => String(floor) + String(i).padStart(2, "0");

export const floorLabel = (f: number): string => (f === 0 ? "Ground floor" : "Floor " + f);

/** Without a painted choice: first half of each floor is the first type, the last room the last type. */
export function defaultTypeId(s: SetupState, i: number, count: number = s.perFloor): string {
  const k = s.types.length;
  if (k === 1) return s.types[0].id;
  if (i <= Math.ceil(count / 2)) return s.types[0].id;
  if (i === count) return s.types[k - 1].id;
  return s.types[1].id;
}

export function setupRooms(s: SetupState): Array<{ number: string; floor: number; typeId: string }> {
  const out: Array<{ number: string; floor: number; typeId: string }> = [];
  for (const f of floorNumbers(s)) {
    const count = roomsOnFloor(s, f);
    for (let i = 1; i <= count; i++) {
      const n = roomNumber(f, i);
      const painted = s.paint[n];
      const typeId = painted && s.types.some((t) => t.id === painted) ? painted : defaultTypeId(s, i, count);
      out.push({ number: n, floor: f, typeId });
    }
  }
  return out;
}

export const activeAreas = (s: SetupState): SetupArea[] => s.common.filter((c) => c.on);

/** Whether a card group opens a floor ("f1") or a common area (its id). Sensible defaults until ticked. */
export function groupOpens(s: SetupState, g: SetupGroup, key: string): boolean {
  const v = s.access[g.id + "|" + key];
  if (v !== undefined) return v;
  const isFloor = key[0] === "f";
  const nm = g.name.toLowerCase();
  if (nm.includes("manager") || nm.includes("maintenance")) return true;
  if (nm.includes("housekeep")) {
    const area = s.common.find((c) => c.id === key)?.name ?? "";
    return isFloor || ["Lift", "Store room", "Main entrance", "Staff room"].includes(area);
  }
  if (nm.includes("security")) return !isFloor;
  return false;
}

/** Returns a message if the step's answers are not good enough to go on, else null. */
export function validateStep(s: SetupState, step: number): string | null {
  if (step === 0) {
    if (!s.hotel.name.trim()) return "Please enter the hotel name.";
    if (s.hotel.gstin && !/^[0-9A-Z]{15}$/.test(s.hotel.gstin))
      return "A GSTIN has 15 letters and digits. Leave it blank for now if unsure.";
  }
  if (step === 1) {
    if (s.types.length === 0) return "Add at least one room type.";
    const names = s.types.map((t) => t.name.trim().toLowerCase());
    if (names.some((n) => !n) || s.types.some((t) => !(t.rate > 0))) return "Every room type needs a name and a rate above zero.";
    if (new Set(names).size !== names.length) return "Two room types have the same name.";
  }
  if (step === 3) {
    const names = s.common.map((c) => c.name.trim().toLowerCase());
    if (new Set(names).size !== names.length) return "Two common areas have the same name.";
  }
  if (step === 5) {
    const t = s.tax;
    if ([t.thr, t.low, t.high, t.other].some((x) => !Number.isFinite(x) || x < 0)) return "Tax values must be numbers, zero or more.";
  }
  return null;
}

/** The JSON that create_hotel_from_setup(p) takes (see supabase/migrations/0002_logic.sql). */
export function buildSetupPayload(s: SetupState): Record<string, unknown> {
  const typeName = (id: string) => s.types.find((t) => t.id === id)!.name.trim();
  const areas = activeAreas(s);
  return {
    owner_name: s.ownerName.trim() || "Owner",
    language: "en",
    invoice_prefix: s.prefix.trim() || "INV",
    hotel: {
      name: s.hotel.name.trim(), city: s.hotel.city.trim() || null, phone: s.hotel.phone.trim() || null,
      gstin: s.hotel.gstin || null, checkin: s.hotel.checkin, checkout: s.hotel.checkout,
    },
    types: s.types.map((t) => ({ name: t.name.trim(), rate: t.rate })),
    rooms: setupRooms(s).map((r) => ({ number: r.number, floor: r.floor, type: typeName(r.typeId) })),
    areas: areas.map((a) => a.name.trim()),
    guest_areas: areas.filter((a) => s.guestAccess[a.id]).map((a) => a.name.trim()),
    groups: s.groups.map((g) => ({
      name: g.name.trim(),
      floors: floorNumbers(s).filter((f) => groupOpens(s, g, "f" + f)),
      areas: areas.filter((a) => groupOpens(s, g, a.id)).map((a) => a.name.trim()),
    })),
    tax: s.tax,
  };
}

/** The first-login quick setup: floors, rooms on each floor, room numbers and one usual price. The platform owner already entered the hotel details. */
export interface QuickArgs {
  hotelName: string; ownerName: string;
  /** Rooms on floor 1, floor 2 ... (each floor can have a different number). */
  counts: number[];
  /** Rooms on the ground floor; 0 = none. */
  groundCount: number;
  /** 2 gives 101, 102 ... and 3 gives 1001, 1002 ... */
  digits: 2 | 3;
  /** Typed-over room numbers, keyed "floor:position" (see quickKey). */
  names: Record<string, string>;
  rate: number;
}

export interface QuickRoom { key: string; floor: number; index: number; auto: string; number: string }

export const quickKey = (floor: number, index: number): string => floor + ":" + index;
export const quickAutoNumber = (floor: number, index: number, digits: 2 | 3): string => String(floor) + String(index).padStart(digits, "0");

export function quickRooms(a: Pick<QuickArgs, "counts" | "groundCount" | "digits" | "names">): QuickRoom[] {
  const floors: Array<[number, number]> = [];
  if (a.groundCount > 0) floors.push([0, a.groundCount]);
  a.counts.forEach((c, i) => floors.push([i + 1, c]));
  const out: QuickRoom[] = [];
  for (const [f, count] of floors) {
    for (let i = 1; i <= count; i++) {
      const key = quickKey(f, i), auto = quickAutoNumber(f, i, a.digits), typed = a.names[key];
      out.push({ key, floor: f, index: i, auto, number: typed === undefined ? auto : typed.trim() });
    }
  }
  return out;
}

/** A message if the room numbers are not good enough, else null. */
export function checkQuickRooms(rooms: QuickRoom[]): string | null {
  if (rooms.length === 0) return "Add at least one room.";
  if (rooms.length > 600) return "That is more than 600 rooms. Please check the numbers.";
  const seen = new Set<string>();
  for (const r of rooms) {
    if (!r.number) return `A room on ${floorLabel(r.floor).toLowerCase()} has no number. Type one, or clear the box to get the usual number back.`;
    if (r.number.length > 12) return `"${r.number}" is too long for a room number (12 letters or digits at most).`;
    const k = r.number.toLowerCase();
    if (seen.has(k)) return `Two rooms are both called "${r.number}". Every room needs its own number.`;
    seen.add(k);
  }
  return null;
}

export function quickSetupState(a: QuickArgs): SetupState {
  const s = defaultSetup();
  s.hotel.name = a.hotelName; s.ownerName = a.ownerName;
  s.ground = a.groundCount > 0;
  s.floors = a.counts.length + (s.ground ? 1 : 0);
  s.types = [{ id: "t1", name: "Standard", rate: a.rate > 0 ? a.rate : 2500 }];
  return s;
}

export function buildQuickPayload(a: QuickArgs): Record<string, unknown> {
  const p = buildSetupPayload(quickSetupState(a));
  p.rooms = quickRooms(a).map((r) => ({ number: r.number, floor: r.floor, type: "Standard" }));
  // An empty owner name keeps the name the platform owner typed.
  if (!a.ownerName.trim()) p.owner_name = "";
  return p;
}
