import { genConfig } from "react-nice-avatar";

const cache = new Map<string, ReturnType<typeof genConfig>>();

/**
 * A stored react-nice-avatar config, made complete and stable.
 *
 * genConfig(object) fills any missing field with a *random* value, and so does
 * the avatar component itself on every render — so a partially-saved avatar
 * (no bgColor, say) would change colour on each mount or page load. Fill the
 * gaps from genConfig(string) instead, which seeds from a hash of the stored
 * text: the same saved avatar always comes out the same. Saved fields win.
 */
export function parseAvatar(stored?: string | null) {
  if (!stored) return null;
  const cached = cache.get(stored);
  if (cached) return cached;
  try {
    const saved = JSON.parse(stored);
    if (!saved || typeof saved !== "object") return null;
    // A null field counts as missing too — it would otherwise reach the
    // component and be re-randomised there.
    const present = Object.fromEntries(Object.entries(saved).filter(([, value]) => value != null));
    const cfg = { ...genConfig(stored), ...present } as ReturnType<typeof genConfig>;
    cache.set(stored, cfg);
    return cfg;
  } catch {
    return null;
  }
}
