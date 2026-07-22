/** Deterministic PRNG so drill sequences are reproducible in tests. */
export type Rng = () => number;

/** mulberry32 — small, fast, good enough for shuffling drill items. */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeed(): number {
  return (Math.random() * 2 ** 32) >>> 0;
}

export function pick<T>(items: readonly T[], rng: Rng): T {
  return items[Math.floor(rng() * items.length)];
}

export function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Sample `count` distinct items with probability proportional to `weights`.
 * Zero-weight items are only drawn if there is nothing else left.
 */
export function weightedSample<T>(
  items: readonly T[],
  weights: readonly number[],
  count: number,
  rng: Rng,
): T[] {
  const pool = items.map((item, i) => ({ item, weight: Math.max(weights[i], 1e-9) }));
  const out: T[] = [];
  const n = Math.min(count, pool.length);
  for (let k = 0; k < n; k++) {
    const total = pool.reduce((sum, p) => sum + p.weight, 0);
    let target = rng() * total;
    let idx = pool.length - 1;
    for (let i = 0; i < pool.length; i++) {
      target -= pool[i].weight;
      if (target <= 0) {
        idx = i;
        break;
      }
    }
    out.push(pool[idx].item);
    pool.splice(idx, 1);
  }
  return out;
}
