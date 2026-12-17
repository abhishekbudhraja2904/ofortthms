// The HMS details a hotel fills in (in pop-ups) when it moves from the lock software (HLS) to the full HMS.

export const HMS_STEPS = ["rates", "tax", "invoice"] as const;
export type HmsStep = typeof HMS_STEPS[number];

/** Steps not done yet. `done` missing (the demo, or an old server) means nothing is asked. */
export const missingHmsSteps = (done: readonly string[] | undefined): HmsStep[] =>
  done === undefined ? [] : HMS_STEPS.filter((s) => !done.includes(s));

const num = (v: string): number => (v.trim() === "" ? NaN : Number(v));

export function checkRates(rows: Array<{ name: string; rate: string }>): string | null {
  if (rows.length === 0) return "There are no room types yet. Add rooms in Hotel setup first.";
  for (const r of rows) if (!(num(r.rate) > 0)) return `Enter a price above zero for ${r.name}.`;
  return null;
}

export interface TaxForm { thr: string; low: string; high: string; other: string }

export function checkTax(t: TaxForm): string | null {
  for (const [label, v] of [["the room price limit", t.thr], ["the GST rate up to the limit", t.low], ["the GST rate above the limit", t.high], ["the GST rate on other services", t.other]] as const) {
    const n = num(v);
    if (!Number.isFinite(n) || n < 0) return `Enter ${label} as a number, zero or more.`;
  }
  if (num(t.low) > 100 || num(t.high) > 100 || num(t.other) > 100) return "A GST rate cannot be more than 100.";
  return null;
}

export interface InvoiceForm { gstin: string; address: string; city: string; phone: string; invoice_prefix: string }

export function checkInvoice(f: InvoiceForm): string | null {
  const g = f.gstin.trim().toUpperCase();
  if (g && !/^[0-9A-Z]{15}$/.test(g)) return "A GSTIN has exactly 15 letters and digits. Leave it blank if the hotel is not GST registered.";
  if (!/^[A-Za-z0-9/-]{1,10}$/.test(f.invoice_prefix.trim() || "INV")) return "The invoice prefix can have letters, digits, / and -, up to 10 characters.";
  return null;
}

export const taxPayload = (t: TaxForm) => ({ thr: num(t.thr), low: num(t.low), high: num(t.high), other: num(t.other) });
