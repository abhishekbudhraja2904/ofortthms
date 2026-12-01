// Bulk entry of lock numbers: staff paste lines like "101 01010101" (room, lock number).
// Checks every line first; nothing is saved unless the whole list is clean.

export type BulkRoom = { room_id: string; number: string; lock_no: string | null };
export type BulkLine = { line: number; text: string; room?: string; roomId?: string; lockNo?: string; problem?: string };
export type BulkResult = { lines: BulkLine[]; ok: BulkLine[]; problems: BulkLine[]; unchanged: number };

export function parseBulkLockNumbers(input: string, rooms: BulkRoom[]): BulkResult {
  const byNumber = new Map(rooms.map((r) => [r.number.trim().toLowerCase(), r]));
  const lines: BulkLine[] = [];
  input.split(/\r?\n/).forEach((raw, i) => {
    const text = raw.trim();
    if (!text) return;
    const l: BulkLine = { line: i + 1, text };
    const parts = text.split(/[\s,;:=\t]+/).filter(Boolean);
    if (parts.length !== 2) { l.problem = "Needs two things: the room number and the lock number."; lines.push(l); return; }
    const [rn, ln] = parts;
    l.room = rn; l.lockNo = ln;
    const room = byNumber.get(rn.toLowerCase());
    if (!room) l.problem = `There is no room ${rn} in the HMS.`;
    else if (!/^\d+$/.test(ln)) l.problem = "The lock number should be digits only.";
    else if (ln.length !== 8) l.problem = `The lock number should be 8 digits, this has ${ln.length}.`;
    else l.roomId = room.room_id;
    lines.push(l);
  });
  // duplicates inside the pasted list
  const roomSeen = new Map<string, BulkLine>();
  const lockSeen = new Map<string, BulkLine>();
  for (const l of lines) {
    if (l.problem || !l.roomId || !l.lockNo) continue;
    const rp = roomSeen.get(l.roomId);
    if (rp) { l.problem = `Room ${l.room} is already on line ${rp.line}.`; continue; }
    const lp = lockSeen.get(l.lockNo);
    if (lp) { l.problem = `Lock number ${l.lockNo} is already used on line ${lp.line} (room ${lp.room}).`; continue; }
    roomSeen.set(l.roomId, l); lockSeen.set(l.lockNo, l);
  }
  // clash with rooms NOT in this paste that already hold the number
  const pastedRooms = new Set([...roomSeen.keys()]);
  for (const l of lines) {
    if (l.problem || !l.roomId || !l.lockNo) continue;
    const other = rooms.find((r) => r.lock_no === l.lockNo && r.room_id !== l.roomId && !pastedRooms.has(r.room_id));
    if (other) l.problem = `Lock number ${l.lockNo} already belongs to room ${other.number}.`;
  }
  const problems = lines.filter((l) => l.problem);
  const good = lines.filter((l) => !l.problem);
  const current = new Map(rooms.map((r) => [r.room_id, r.lock_no]));
  const ok = good.filter((l) => current.get(l.roomId!) !== l.lockNo);
  return { lines, ok, problems, unchanged: good.length - ok.length };
}

// Order the saves so a number moving between two pasted rooms never clashes midway:
// first clear the lock numbers of rooms that will change, then set the new ones.
export function bulkSaveOrder(ok: BulkLine[]): { clear: string[]; set: { roomId: string; lockNo: string }[] } {
  return { clear: ok.map((l) => l.roomId!), set: ok.map((l) => ({ roomId: l.roomId!, lockNo: l.lockNo! })) };
}
