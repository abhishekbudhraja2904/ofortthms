/** After search sends someone to a screen, find the heading on it, open the right inner tab, scroll there and flash it. */
const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().toLowerCase();

export function findHeading(root: ParentNode, heading: string): HTMLElement | null {
  const want = clean(heading);
  for (const sel of ["h1,h2,h3", "summary,b"]) {
    const hit = Array.from(root.querySelectorAll<HTMLElement>(sel)).find((e) => { const t = clean(e.textContent); return t === want || t.startsWith(want + " ("); });
    if (hit) return hit;
  }
  return null;
}

export function jumpTo(heading: string, tab?: string): void {
  let tries = 0, clicked = false;
  const step = () => {
    tries++;
    if (tab && !clicked) {
      // "Setup>Tables": the inner tab first, then a chip inside it.
      const [first, ...chips] = tab.split(">");
      const t = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]')).find((e) => clean(e.textContent) === clean(first));
      if (t) {
        if (t.getAttribute("aria-selected") !== "true") { t.click(); setTimeout(step, 150); return; }
        const chip = chips.length ? Array.from(document.querySelectorAll<HTMLElement>("button[aria-pressed]")).find((e) => clean(e.textContent) === clean(chips[0])) : null;
        if (chip && chip.getAttribute("aria-pressed") !== "true") { chip.click(); chips.shift(); setTimeout(step, 150); return; }
        if (!chips.length || chip) clicked = true;
      }
    }
    const el = findHeading(document.querySelector(".main") ?? document, heading);
    if (el) {
      for (let p: HTMLElement | null = el; p; p = p.parentElement) if (p instanceof HTMLDetailsElement) p.open = true;
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      const box = el.closest<HTMLElement>(".card") ?? el;
      box.classList.add("srchflash");
      setTimeout(() => box.classList.remove("srchflash"), 2600);
      return;
    }
    if (tries < 60) setTimeout(step, 120);
  };
  setTimeout(step, 80);
}
