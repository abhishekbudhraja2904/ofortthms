// The look-and-feel effects. The platform owner switches each one on or off for every hotel (Platform page, "Look and feel").
// An effect that has no saved value is ON. Pure helpers live here so the maths can be tested.

export const FX_KEYS = ["toggle_squash", "hold_confirm", "magnetic", "pill_glide", "skeleton", "button_progress", "origin_menu", "search_expand", "velocity_tilt"] as const;
export type FxKey = (typeof FX_KEYS)[number];
export type FxFlags = Record<FxKey, boolean>;

export const FX_INFO: Record<FxKey, { label: string; blurb: string }> = {
  toggle_squash: { label: "Toggle squash", blurb: "The knob of an on/off switch stretches as it slides." },
  hold_confirm: { label: "Hold to confirm", blurb: "Delete and cancel buttons fill while you hold them, and act only when full. Off: tap twice to confirm." },
  magnetic: { label: "Magnetic buttons", blurb: "Big buttons lean slightly towards the mouse pointer. Mouse only." },
  pill_glide: { label: "Tap pill glide", blurb: "The highlight slides from one menu item or tab to the next." },
  skeleton: { label: "Skeleton loading", blurb: "Grey placeholder shapes that fade into the real page, instead of the word Loading." },
  button_progress: { label: "Button to progress", blurb: "A button shows a moving progress bar while it saves." },
  origin_menu: { label: "Origin-aware pop-ups", blurb: "Pop-ups and result lists open out of the place you tapped." },
  search_expand: { label: "Search expand", blurb: "The search box is compact until you click it or press /, then opens wide." },
  velocity_tilt: { label: "Velocity tilt", blurb: "Cards tilt a little when the mouse sweeps quickly over them. Mouse only." },
};

export const allOn = (): FxFlags => Object.fromEntries(FX_KEYS.map((k) => [k, true])) as FxFlags;

/** Anything that is not exactly false is on, so a new effect is on everywhere until it is switched off. */
export function parseFx(raw: unknown): FxFlags {
  const out = allOn();
  if (raw && typeof raw === "object") for (const k of FX_KEYS) if ((raw as Record<string, unknown>)[k] === false) out[k] = false;
  return out;
}

/** The effects that actually run: the saved ones, and none when the person's device asks for less motion. */
export const effectiveFx = (saved: FxFlags, reducedMotion: boolean): FxFlags =>
  reducedMotion ? (Object.fromEntries(FX_KEYS.map((k) => [k, false])) as FxFlags) : saved;

/** A space-separated list of the effects that are on, for the data-fx attribute. */
export const fxAttr = (f: FxFlags): string => FX_KEYS.filter((k) => f[k]).join(" ");

/** How full a hold button is, 0 to 1. */
export const holdProgress = (elapsedMs: number, durationMs: number): number => (durationMs <= 0 ? 1 : Math.max(0, Math.min(1, elapsedMs / durationMs)));

/** How far a magnetic button leans (px) towards the pointer. Nothing outside the pull zone; never more than max. */
export function magnetOffset(rect: { left: number; top: number; width: number; height: number }, px: number, py: number, zone = 36, strength = 0.22, max = 7): { x: number; y: number } {
  const cx = rect.left + rect.width / 2, cy = rect.top + rect.height / 2;
  const inside = px >= rect.left - zone && px <= rect.left + rect.width + zone && py >= rect.top - zone && py <= rect.top + rect.height + zone;
  if (!inside) return { x: 0, y: 0 };
  const c = (v: number) => Math.max(-max, Math.min(max, v));
  return { x: c((px - cx) * strength), y: c((py - cy) * strength) };
}

/** Card tilt in degrees from the pointer speed (px per ms). Fast to the right tips the card right. Small and capped. */
export function tiltFrom(vx: number, vy: number, gain = 1.6, max = 4): { rx: number; ry: number } {
  const c = (v: number) => Math.max(-max, Math.min(max, v));
  return { rx: c(-vy * gain), ry: c(vx * gain) };
}
