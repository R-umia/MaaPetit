import { describe, expect, it } from 'vitest';
import { createCropPlanSnapshot, type CropPlanInput, type CropStock } from '@/utils/cropPlannerInput';
import {
  cropAttemptChance, rateProbability, UNKNOWN_CROP_RATES, type CropRate, type CropTarget,
} from '@/utils/cropPlannerRates';

const wheat = 30212;
const tomato = 30213;
const goal = { seedId: wheat, kind: 'king', count: 1, owned: 0 } as const;
const variant = { ...goal, kind: 'variant', fruitId: 121058 } as const;
const stock: CropStock = { seeds: 100, giant: 30, alien: 30, keepGiant: 0, keepAlien: 0 };
const reset = Date.parse('2026-12-31T22:00:00Z');
function snapshot(patch: Partial<CropPlanInput> = {}) {
  return createCropPlanSnapshot({
    plots: 90, goals: [goal], stock: { [wheat]: stock }, plantingLevel: null, pity: null, ...patch,
  }, 'cn', reset);
}

describe('a single crop planning request', () => {
  it('captures only the current game day, quantities and explicit assumptions', () => {
    const seeds = { ...stock };
    const targets = [{ ...goal, count: 4, owned: 1 }];
    const rate = { source: 'assumption', percent: 25 } as const;
    const input = { ...UNKNOWN_CROP_RATES, king: { ...rate, percent: 25 } };
    const result = snapshot({ stock: { [wheat]: seeds }, goals: targets, rates: { [wheat]: input } });
    seeds.seeds = 0;
    targets[0].owned = 4;
    input.king.percent = 100;
    expect(result.gameDay).toBe('2027-01-01');
    expect(result.available[wheat]?.seeds).toBe(100);
    expect(result.goals[0].missing).toBe(3);
    expect(result.rates[wheat]?.king).toEqual(rate);
    expect(structuredClone(result)).toEqual(result);
    const sameInstant = createCropPlanSnapshot({
      plots: 4, goals: [goal], stock: {}, plantingLevel: 6, pity: 0,
    }, 'us', reset);
    expect(sameInstant.gameDay).toBe('2026-12-31');
    expect(sameInstant.maxKingSquares).toBe(0);
    expect(sameInstant.rates).toEqual({});
  });

  it('shares space across groups and never borrows an unavailable parent from another crop', () => {
    for (let plots = 1; plots <= 90; plots++) {
      expect(snapshot({ plots }).maxKingSquares).toBe(Math.floor(plots / 4));
    }
    const goals = [goal, variant, { ...goal, seedId: tomato }];
    const bag = {
      [wheat]: { ...stock, giant: 5, keepGiant: 3 },
      [tomato]: { ...stock, alien: 2, keepAlien: 1 },
    };
    const result = snapshot({ goals, stock: bag });
    expect(result.maxKingSquares).toBe(3);
    expect(result.available[wheat]).toEqual({ seeds: 100, giant: 2, alien: 30 });
    expect(result.available[tomato]).toEqual({ seeds: 100, giant: 30, alien: 1 });
    expect(snapshot({ stock: { [wheat]: { ...stock, seeds: 5 } } }).maxKingSquares).toBe(2);
    expect(snapshot({ plots: 8, goals, stock: bag }).maxKingSquares).toBe(2);
  });

  it('keeps workbench level separate from unverified unlock conditions and ignores completed goals', () => {
    expect(snapshot({ plantingLevel: 12, goals: [variant] }).maxKingSquares).toBe(22);
    const result = snapshot({ goals: [{ ...goal, owned: 3 }, { ...goal, kind: 'alien' }] });
    expect(result.goals.map(g => g.missing)).toEqual([0, 1]);
    expect(result.maxKingSquares).toBe(0);
  });

  it('rejects mismatched IDs, invalid counts and impossible reservations', () => {
    const malformed = { ...goal, kind: 'unknown' } as unknown as typeof goal;
    expect(() => snapshot({ goals: [malformed] })).toThrow(RangeError);
    expect(() => cropAttemptChance(malformed, {}, 0)).toThrow(RangeError);
    for (const patch of [
      { plots: 0 }, { plots: 91 }, { plots: 3.5 }, { pity: 5 }, { pity: -1 }, { plantingLevel: 13 },
      { goals: [] }, { goals: [{ ...variant, seedId: tomato }] }, { goals: [{ ...goal, owned: -1 }] },
      { goals: [{ ...goal, count: 1.5 }] }, { stock: { 123: stock } },
      { stock: { [wheat]: { ...stock, keepAlien: 31 } } }, { stock: { [wheat]: { ...stock, seeds: -1 } } },
      { rates: { [wheat]: { ...UNKNOWN_CROP_RATES, giant: { source: 'assumption', percent: NaN } } } },
    ] satisfies Partial<CropPlanInput>[]) expect(() => snapshot(patch)).toThrow(RangeError);
  });
});

describe('per-attempt crop rates', () => {
  it('never replaces unknown rates with zero or a sample percentage', () => {
    for (const kind of ['giant', 'alien', 'king', 'radiant'] as const) {
      const result = cropAttemptChance({ seedId: wheat, kind }, {}, 4);
      expect(result.probability).toBeNull();
      expect(result.source).toBe('unknown');
    }
    const unknown = cropAttemptChance(variant, {}, 4);
    expect(unknown.conditionalOnKing).toBeCloseTo(0.3);
    expect(unknown.probability).toBeNull();
    const zero = { ...UNKNOWN_CROP_RATES, king: { source: 'assumption', percent: 0 } } as const;
    expect(cropAttemptChance(variant, { [wheat]: zero }, null).probability).toBe(0);
  });

  it('leaves unmeasured events unknown when only one rate is available', () => {
    const { rates } = snapshot({ rates: {
      [wheat]: { giant: { source: 'observation', successes: 2, attempts: 25 } },
    } });
    expect(cropAttemptChance({ ...goal, kind: 'giant' }, rates, 0).probability).toBe(0.08);
    expect(cropAttemptChance({ ...goal, kind: 'alien' }, rates, 0).probability).toBeNull();
    expect(cropAttemptChance(goal, rates, 0).probability).toBeNull();
  });

  it('composes the square, pity and variant terms once and keeps their source', () => {
    const rates = { [wheat]: {
      giant: { source: 'observation', successes: 3, attempts: 20 },
      alien: { source: 'assumption', percent: 0.5 },
      king: { source: 'assumption', percent: 20 },
    } } as const;
    const chance = (target: CropTarget, pity: number | null = 0) => cropAttemptChance(target, rates, pity);
    expect(chance({ seedId: tomato, kind: 'giant' })).toMatchObject({ probability: null, source: 'unknown' });
    expect(chance({ ...goal, kind: 'giant' })).toMatchObject({ probability: 0.15, source: 'observation' });
    expect(chance({ ...goal, kind: 'alien' }).probability).toBe(0.005);
    expect(chance(goal, null).probability).toBe(0.2);
    expect(chance(variant, null).probability).toBeNull();
    expect(chance({ ...goal, kind: 'radiant' }).probability).toBeCloseTo(0.02);
    expect(chance(variant).probability).toBeCloseTo(0.006);
    expect(chance(variant, 4).probability).toBeCloseTo(0.06);
    expect(cropAttemptChance(variant, rates, 4, { 变异红: 2 }).probability).toBeCloseTo(0.1);
    expect(() => chance({ ...variant, seedId: tomato })).toThrow(RangeError);
    for (const count of [-1, 0.5, 9, Infinity, NaN]) {
      expect(() => cropAttemptChance(variant, rates, 4, { 变异红: count })).toThrow(RangeError);
    }
  });

  it('rejects invalid trial percentages and observations', () => {
    for (const rate of [
      { source: 'assumption', percent: -1 }, { source: 'assumption', percent: 100.01 },
      { source: 'observation', successes: 0, attempts: 0 },
      { source: 'observation', successes: 3, attempts: 2 },
      { source: 'observation', successes: 0.5, attempts: 1 },
    ] satisfies CropRate[]) expect(() => rateProbability(rate)).toThrow(RangeError);
  });
});
