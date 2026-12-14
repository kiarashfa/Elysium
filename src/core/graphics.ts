/**
 * The visitor's graphics setting.
 *
 * Three presets (Low, Medium, High) map onto the quality tiers in `quality.ts`.
 * `auto` means "pick for this machine": the preset is chosen from the GPU the
 * browser reports, so an integrated GPU starts on Low and a discrete one on
 * High, and the visitor can still override it. The choice is stored on this
 * device only and is read once at boot, because the preset changes which
 * shaders are compiled (a change takes effect on the next load).
 */

export type GraphicsPreset = 'low' | 'medium' | 'high';
export type GraphicsChoice = 'auto' | GraphicsPreset;

export const GRAPHICS_PRESETS: readonly GraphicsPreset[] = ['low', 'medium', 'high'];

const STORAGE_KEY = 'elysium.graphics';

const TIER_OF_PRESET: Record<GraphicsPreset, number> = { low: 0, medium: 1, high: 2 };

/** What the GPU adapter reports about itself; every field may be empty. */
export interface AdapterSummary {
  vendor: string;
  architecture: string;
  description: string;
  isFallback: boolean;
}

export interface GraphicsResolution {
  /** Quality tier index handed to `QualityState`. */
  tier: number;
  preset: GraphicsPreset;
  /** What "auto" picks on this machine, shown next to the Auto option. */
  recommended: GraphicsPreset;
  /** The stored choice, `auto` when the visitor never picked one. */
  choice: GraphicsChoice;
}

function presetOfTier(tier: number): GraphicsPreset {
  return GRAPHICS_PRESETS[Math.max(0, Math.min(2, tier))];
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function isGraphicsChoice(value: unknown): value is GraphicsChoice {
  return value === 'auto' || value === 'low' || value === 'medium' || value === 'high';
}

export function readGraphicsChoice(storage: Storage | null = safeStorage()): GraphicsChoice {
  try {
    const stored = storage?.getItem(STORAGE_KEY);
    return isGraphicsChoice(stored) ? stored : 'auto';
  } catch {
    return 'auto';
  }
}

export function saveGraphicsChoice(
  choice: GraphicsChoice,
  storage: Storage | null = safeStorage(),
): void {
  try {
    if (choice === 'auto') storage?.removeItem(STORAGE_KEY);
    else storage?.setItem(STORAGE_KEY, choice);
  } catch {
    // Storage can be blocked; the choice then lasts for this visit only.
  }
}

/**
 * The preset suited to an adapter. This is a starting point, not a benchmark:
 * the browser does not say whether a GPU is integrated, so it goes by vendor
 * and generation. Unknown hardware lands on Medium, which every GPU that can
 * run WebGPU handles.
 */
export function recommendedPreset(adapter: AdapterSummary | null): GraphicsPreset {
  if (!adapter) return 'medium';
  if (adapter.isFallback) return 'low';
  const vendor = adapter.vendor.toLowerCase();
  const generation = `${adapter.architecture} ${adapter.description}`.toLowerCase();
  if (vendor.includes('intel')) {
    // Arc and newer Xe parts are discrete-class; earlier Intel is integrated.
    return /xe-hpg|xe2|arc|battlemage|alchemist/.test(generation) ? 'medium' : 'low';
  }
  if (vendor.includes('nvidia') || vendor.includes('apple')) return 'high';
  return 'medium';
}

/**
 * Settle the tier for this load. Precedence: the `?tier=` override (local
 * development only, already filtered by `parseFlags`), then the visitor's
 * stored choice, then the recommendation for this GPU.
 */
export function resolveGraphics(
  adapter: AdapterSummary | null,
  tierOverride: number | null,
  choice: GraphicsChoice = readGraphicsChoice(),
): GraphicsResolution {
  const recommended = recommendedPreset(adapter);
  const preset =
    tierOverride !== null ? presetOfTier(tierOverride) : choice === 'auto' ? recommended : choice;
  return { tier: TIER_OF_PRESET[preset], preset, recommended, choice };
}
