/** Pembangkit yang sama dengan createRng Rusun Takt. Konstanta 0x6d2b79f5. */
export function createRng(seed: number): () => number {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Undian bilangan bulat inklusif, sama dengan rollDice Rusun Takt. */
export function rollInt(rng: () => number, min: number, max: number): number {
  if (min >= max) return min;
  return min + Math.floor(rng() * (max - min + 1));
}

export const SEED_DEFAULT = 42;
export const RNG_CONSTANT = 0x6d2b79f5;
