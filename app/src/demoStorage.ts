// The public demo keeps nothing on the visitor's computer. The demo and the real app share one web address,
// so this stops the demo from touching the real app's saved settings (job, features, theme) in the same browser.
const mem = new Map<string, string>();
const fake = {
  getItem: (k: string) => (mem.has(k) ? mem.get(k)! : null),
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
  clear: () => mem.clear(),
  key: (i: number) => [...mem.keys()][i] ?? null,
  get length() { return mem.size; },
};
try { Object.defineProperty(window, "localStorage", { value: fake, configurable: true }); } catch { /* the browser refused: the demo then uses the real storage, which still works */ }
export {};
