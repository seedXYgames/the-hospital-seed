import { describe, expect, it } from 'vitest';
import { Sharpness } from '../src/render/sharpness';

describe('risoluzione dinamica', () => {
  const run = (s: Sharpness, frames: number, cost: (r: number) => number) => { for (let i = 0; i < frames; i++) s.frame(cost(s.ratio)); };
  it('resta piena se il computer tiene i 60 fotogrammi', () => { const s = new Sharpness(), r = s.ratio; run(s, 2000, () => 1 / 60); expect(s.ratio).toBe(r); });
  it('scende finché i fotogrammi tornano fluidi', () => { const s = new Sharpness(); run(s, 4000, (r) => 0.03 * r * r); expect(s.ratio).toBeLessThan(1); expect(0.03 * s.ratio ** 2).toBeLessThan(1 / 52); });
  it('torna piena se scendere non serve', () => { const s = new Sharpness(), r = s.ratio; run(s, 4000, () => 1 / 30); expect(s.ratio).toBe(r); });
});
