import { afterEach, describe, expect, it, vi } from 'vitest';
import { flowerCandidates } from '@/utils/flowerCandidates';
import {
  getFamilyRecipes, summarizeFlowerLayout,
  type SolveMultiRecipeParams as Params, type SolveMultiRecipeResult as Layout,
} from '@/utils/flowerHybrid';
import { inspectFlowerLayout, searchFlowerPlan, type FlowerCheckpoint } from '@/utils/flowerSearch';
import { solveFlowerPlan } from '@/utils/flowerSolver';

const winter = getFamilyRecipes('winter_adonis');
const pair: Params = {
  family: 'winter_adonis', recipes: winter.slice(0, 1), spaceMode: 'custom',
  boundaryMode: 'open_grass', rows: 3, cols: 3, quantityMode: 'fixed_pair',
  colorCounts: { orange: 4, white: 4 }, totalCount: 8, objective: 'max_expected',
  strictNoByproduct: true, effectiveRate: 0.08,
};
const mixed: Params = {
  ...pair, recipes: winter.slice(0, 2), objective: 'max_judgments',
  colorCounts: { orange: 4, white: 4, red: 2 },
  obstacles: Array.from({ length: 9 }, (_, i) => i === 0 || i === 2),
};
afterEach(() => { vi.restoreAllMocks(); });

describe('bounded flower search', () => {
  it('retains an unrounded floor even when checks are unchanged, and reports only verified layouts', () => {
    const quick = solveFlowerPlan(mixed, 'quick');
    const base = inspectFlowerLayout(mixed, solveFlowerPlan(mixed, 'deep', quick));
    const minimums = { blush: base.expected[1] + 0.0001 };
    const checkpoints: FlowerCheckpoint[] = [];
    const result = searchFlowerPlan(mixed, quick, {
      deadline: Date.now() + 5000, minimums, onCheckpoint: c => checkpoints.push(structuredClone(c)),
      onCandidate: c => {
        expect(c.expected[1]).toBeGreaterThanOrEqual(minimums.blush);
        expect(c.checks.every((n, i) => n >= base.checks[i])).toBe(true);
      },
    });
    expect(checkpoints[0].progress).toMatchObject({ baselineReady: true, feasible: false, proof: null });
    expect(checkpoints[0].layout).toEqual(quick);
    expect(result.progress).toMatchObject({ feasible: true, proof: 'optimal', rounds: 0 });
    const next = inspectFlowerLayout(mixed, result.layout);
    expect(next.checks).toEqual(base.checks);
    expect(next.expected[1]).toBeGreaterThanOrEqual(minimums.blush);
    expect(next.expected[0]).toBeLessThan(base.expected[0]);
    expect(result.resume).toBeUndefined();
  });

  it('distinguishes a failed attempt from proven infeasibility and never applies an unverified layout', () => {
    const quick = solveFlowerPlan(mixed, 'quick');
    const minimums = { cream: 3 };
    const deadline = Date.now();
    const expired = searchFlowerPlan(mixed, quick, { deadline, minimums });
    expect(expired.layout).toBe(quick);
    expect(expired.progress).toMatchObject({ timedOut: true, baselineReady: false, proof: null });
    const complete = searchFlowerPlan(mixed, quick, { deadline: deadline + 5000, minimums });
    expect(complete.layout).toBe(quick);
    expect(complete.progress).toMatchObject({ feasible: false, proof: 'infeasible', baselineReady: true });
  });

  it('resumes the actual enumeration stack, rejects stale terrain and ignores mismatched constraints', () => {
    const p: Params = { ...pair, rows: 3, cols: 4, quantityMode: 'unlimited', objective: 'max_judgments' };
    const quick = solveFlowerPlan(p, 'quick');
    let running = false, tick = 0;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => running ? tick++ : 0);
    const interrupted = searchFlowerPlan(p, quick, { deadline: 8, onCheckpoint: () => { running = true; } });
    expect(interrupted.progress).toMatchObject({ proof: null, timedOut: true, phase: 'exact' });
    expect(interrupted.resume?.cursor?.depth).toBeGreaterThan(0);
    const resume = structuredClone(interrupted.resume);
    clock.mockReturnValue(0);
    const final = searchFlowerPlan(p, interrupted.layout, { deadline: 5000, quick, resume });
    expect(final.progress.proof).toBe('optimal');
    expect(final.layout).toEqual(searchFlowerPlan(p, quick, { deadline: 5000 }).layout);
    const changed = searchFlowerPlan(p, quick, { deadline: 5000, resume, minimums: { cream: 30 } });
    expect(changed.progress.proof).toBe('infeasible');
    for (const input of [
      { ...p, rows: 4 }, { ...p, boundaryMode: 'walled' as const }, { ...p, obstacles: [true] },
    ]) expect(() => searchFlowerPlan(input, quick, { deadline: 5000 })).toThrow(RangeError);
  });

  it('keeps the complete DEEP floor and advances the seed across short open-ended searches', () => {
    const p: Params = { ...pair, spaceMode: 'unbounded', colorCounts: { orange: 23, white: 92 } };
    const quick = solveFlowerPlan(p, 'quick');
    const base = solveFlowerPlan(p, 'deep', quick);
    let running = false, tick = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => running ? tick++ : 0);
    let layout = quick;
    let resume: FlowerCheckpoint['resume'];
    for (let i = 0; i < 4; i++) {
      running = false;
      tick = 0;
      const next = searchFlowerPlan(p, layout, {
        quick, resume, deadline: 35, onCheckpoint: () => { running = true; },
      });
      expect(next.progress).toMatchObject({ baselineReady: true, proof: null, timedOut: true });
      expect(next.resume?.baseline).toEqual(base);
      expect(next.resume?.seeds.length).toBeLessThanOrEqual(5);
      if (resume && !resume.fork) expect(next.resume!.nextSeed).toBeGreaterThan(resume.nextSeed);
      expect(inspectFlowerLayout(p, next.layout).score.expectedYield)
        .toBeGreaterThanOrEqual(inspectFlowerLayout(p, layout).score.expectedYield - 1e-6);
      expect(Math.max(next.layout.rows, next.layout.cols)).toBeLessThanOrEqual(15);
      layout = next.layout;
      resume = structuredClone(next.resume);
    }
  });

  it('does not accumulate the yield tie tolerance across candidates or continuations', () => {
    const p = { ...pair, rows: 5, cols: 5, effectiveRate: 0.005, colorCounts: { orange: 99, white: 99 } };
    const make = (grid: string): Layout => {
      const cells = [...grid].map(v => v === '0' ? null :
        { family: p.family, color: v === '1' ? 'orange' as const : 'white' as const });
      return { ...summarizeFlowerLayout(p, cells), rows: 5, cols: 5, obstacles: Array(25).fill(false),
        boundaryMode: p.boundaryMode, cells };
    };
    const base = make('1211012100112002220022211');
    const peak = make('0120210220222222222101111');
    const compact = make('2011201102101111012101222');
    const pool = flowerCandidates(p, base, base, {});
    expect(pool.save(pool.verify(peak)!)).toBe(true);
    expect(pool.save(pool.verify(compact)!)).toBe(true);
    expect(pool.save(pool.verify(base)!)).toBe(false);
    const resumed = flowerCandidates(p, base, compact, {}, undefined, pool.peak);
    expect(resumed.best?.layout).toEqual(compact);
    expect(resumed.peak).toEqual(inspectFlowerLayout(p, peak).score.expectedYield);
  });

  it('stops an expensive baseline without publishing a partial result', () => {
    const p: Params = { ...pair, spaceMode: 'unbounded', quantityMode: 'auto_split', totalCount: 180 };
    const quick = solveFlowerPlan(p, 'quick');
    let tick = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => tick++);
    const onCheckpoint = vi.fn();
    const result = searchFlowerPlan(p, quick, { deadline: 7, onCheckpoint });
    expect(result.layout).toBe(quick);
    expect(result.progress).toMatchObject({ timedOut: true, baselineReady: false });
    expect(onCheckpoint).not.toHaveBeenCalled();
  });
});
