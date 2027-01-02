// "Download a full backup to my computer": asks the server for the tables one page at a time and writes them into one file.
// Each line of the file is one page of one table. With BACKUP_KEY set on the server every line arrives already scrambled ("enc:...").
import type { BackupPart } from "./types.ts";

export const BACKUP_EVERY_DAYS = 8;

export interface BackupSource { backupPart(p: { list?: boolean; table?: string; after?: string | null }): Promise<BackupPart> }

export function backupDue(lastMs: number | null, nowMs: number): boolean {
  return lastMs === null || !Number.isFinite(lastMs) || nowMs - lastMs >= BACKUP_EVERY_DAYS * 86400000;
}
export function backupFileName(nowMs: number, encrypted: boolean): string {
  return `OFORT HMS backup ${new Date(nowMs + 5.5 * 3600000).toISOString().slice(0, 10)}.${encrypted ? "backup" : "ndjson"}`;
}

export async function buildBackupFile(api: BackupSource, progress: (done: number, total: number) => void = () => {}, nowMs = Date.now()): Promise<{ text: string; tables: number; rows: number; encrypted: boolean }> {
  const head = await api.backupPart({ list: true });
  const tables = head.tables ?? [];
  const encrypted = !!head.encrypted;
  const lines: string[] = [JSON.stringify({ format: "ofort-backup-1", created: new Date(nowMs).toISOString(), tables, encrypted })];
  let rows = 0;
  for (let i = 0; i < tables.length; i++) {
    progress(i, tables.length);
    let after: string | null = null;
    for (let guard = 0; guard < 100000; guard++) {
      const r = await api.backupPart({ table: tables[i], after });
      if (r.line === undefined) throw new Error("The server sent an empty answer for " + tables[i]);
      // count rows only when the line is readable here (plain); scrambled lines are counted by the restore tool
      if (!encrypted) rows += (JSON.parse(r.line).rows as unknown[]).length;
      lines.push(r.line);
      if (r.done || !r.next) break;
      after = r.next;
    }
  }
  progress(tables.length, tables.length);
  lines.push(JSON.stringify({ end: true, tables: tables.length }));
  return { text: lines.join("\n") + "\n", tables: tables.length, rows, encrypted };
}
