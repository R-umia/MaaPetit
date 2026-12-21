import { describe, expect, it } from 'vitest';
import { annealFlowerCandidate, exploreFlowerBatch } from '@/utils/flowerAnneal';
import {
  createFastMultiEvalContext,
  fastEvaluateMultiGrid,
  getFamilyRecipes,
  getMultiRecipeTopology,
  solveMultiRecipeFlowerLayout,
  summarizeFlowerLayout,
  TRIAL_RECIPES,
  type SolveMultiRecipeParams,
} from '@/utils/flowerHybrid';
import { rearrangeFlowerNeighborhood } from '@/utils/flowerNeighborhood';

const base: SolveMultiRecipeParams = {
  family: 'winter_adonis', recipes: getFamilyRecipes('winter_adonis').slice(0, 2),
  rows: 7, cols: 8, boundaryMode: 'walled', spaceMode: 'custom',
  quantityMode: 'fixed_pair', colorCounts: { orange: 9, white: 18, red: 7 }, totalCount: 34,
  strictNoByproduct: true, objective: 'max_expected', effectiveRate: 0.16,
  targetRanks: { cream: 0, blush: 1 },
};

describe('flower exploration batches', () => {
  it('replays the same completed batch, advances the seed, and never edits the starting layout', () => {
    const field = solveMultiRecipeFlowerLayout(base);
    const saved = structuredClone(field);
    function run(round: number) {
      const trace: string[] = [];
      let seen = 0;
      const complete = exploreFlowerBatch(base, field, {
        round, stop: () => false,
        consider(grid, score) {
          if (seen++ % 127 === 0) trace.push(grid.join('') + '/' + score.expectedYield);
          return seen % 443 === 0;
        },
      });
      expect(complete).toBe(true);
      expect(trace.length).toBeGreaterThan(2);
      return trace;
    }
    const first = run(0);
    expect(run(0)).toEqual(first);
    expect(run(1)).not.toEqual(first);
    expect(field).toEqual(saved);
  });

  it.each([
    [8, 8, 'unlimited'], [13, 20, 'fixed_pair'], [9, 29, 'auto_split'], [17, 17, 'unlimited'],
  ] as const)('checks full scores, color floors and inventory through reheats on %i × %i', (rows, cols, quantityMode) => {
    const obstacles = Array.from({ length: rows * cols }, (_, i) => i % 7 === 0 || i % 11 === 2);
    const params = { ...base, rows, cols, quantityMode, obstacles };
    const field = solveMultiRecipeFlowerLayout(params);
    const { targetColors, parentColors } = getMultiRecipeTopology(params.recipes);
    const ctx = createFastMultiEvalContext(rows, cols, false, params.family, parentColors,
      new Set(targetColors), params.effectiveRate, params.targetRanks, params.recipes[0].id);
    let seen = 0;
    const complete = exploreFlowerBatch(params, field, {
      round: 0, stop: () => false, minChecks: [3, 4], minimums: { blush: 0.5 },
      consider(grid, score) {
        // Sample throughout both temperature cycles and the final neighborhood sweep.
        if (seen++ % 23) return false;
        const expected: number[] = [];
        const checks: number[] = [];
        const full = fastEvaluateMultiGrid(grid, ctx, undefined, expected, checks);
        expect(score.expectedYield).toBeCloseTo(full.expectedYield, 9);
        expect({ ...score, expectedYield: full.expectedYield }).toEqual(full);
        expect(score.byproductJudgments).toBe(0);
        expect(checks[0]).toBeGreaterThanOrEqual(3);
        expect(checks[1]).toBeGreaterThanOrEqual(4);
        expect(expected[1]).toBeGreaterThanOrEqual(0.5 - 1e-10);
        expect(grid.every((v, i) => (v < 0) === obstacles[i])).toBe(true);
        const cells = Array.from(grid, v => v > 0 ? { family: params.family, color: parentColors[v - 1] } : null);
        const stock = summarizeFlowerLayout(params, cells);
        expect(stock.totalUnused).toBeGreaterThanOrEqual(0);
        expect(parentColors.every(c => stock.unusedByColor[c]! >= 0)).toBe(true);
        return true;
      },
    });
    expect(complete).toBe(true);
    expect(seen).toBeGreaterThan(23);
  });

  it('does not replace a per-color minimum with total yield or judgment count', () => {
    // One red plant can contribute at most 7 outgoing and 8 incoming checks for blush.
    const params = { ...base, colorCounts: { ...base.colorCounts, red: 1 } };
    const field = solveMultiRecipeFlowerLayout(params);
    const ctx = createFastMultiEvalContext(field.rows, field.cols, false, params.family, field.parentColors,
      new Set(['cream', 'blush']), params.effectiveRate, params.targetRanks);
    const grid = Int8Array.from(field.cells, c => c ? field.parentColors.indexOf(c.color) + 1 : 0);
    const checks: number[] = [];
    const score = fastEvaluateMultiGrid(grid, ctx, undefined, undefined, checks);
    expect(score.expectedYield).toBeGreaterThan(2.5);
    expect(checks[1]).toBeGreaterThan(2.5);
    let seen = 0;
    expect(exploreFlowerBatch(params, field, {
      round: 0, minimums: { blush: 2.5 }, stop: () => false,
      consider() { seen++; return true; },
    })).toBe(true);
    expect(seen).toBe(0);
  });

  it('stops baseline and extended annealing without publishing later trial candidates', () => {
    const trial = TRIAL_RECIPES[1];
    const params = { ...base, recipes: [trial], colorCounts: { white: 12, cream: 10 } };
    const field = solveMultiRecipeFlowerLayout(params);
    expect(annealFlowerCandidate(params, field, () => true, () => true)).toBe(false);
    let seen = 0;
    const done = exploreFlowerBatch(params, field, {
      round: 0, minChecks: [1], stop: () => seen >= 5,
      consider(_, score) {
        expect(score.targetJudgments).toBeGreaterThan(0);
        expect(score.byproductJudgments).toBe(0);
        seen++;
        return false;
      },
    });
    expect(done).toBe(false);
    expect(seen).toBeGreaterThanOrEqual(5);
    expect(seen).toBeLessThan(5 + 64);
  });

  it('enumerates all affordable local recolorings and vacancies while keeping exterior cells fixed', () => {
    const params = { ...base, rows: 3, cols: 3, recipes: base.recipes.slice(0, 1) };
    const field = solveMultiRecipeFlowerLayout(params);
    const grid = Int8Array.from([1, 2, 0, 0, 1, -1, 0, 0, 0]);
    const before = grid.slice();
    const seen: string[] = [];
    const search = (stop: () => boolean) => rearrangeFlowerNeighborhood(
      params, field, grid, [0, 1, 2, 3], [Infinity, 0, 1], 1, [false, false, false], () => 0, stop,
      () => {
        expect(grid.slice(4)).toEqual(before.slice(4));
        seen.push(grid.slice(0, 4).join(''));
      },
    );
    expect(search(() => false)).toBe(true);
    const affordable = Array.from({ length: 3 ** 4 }, (_, i) => i.toString(3).padStart(4, '0'))
      .filter(s => s.includes('0') && s.split('1').length <= 2 && s.split('2').length <= 3);
    expect(seen.sort()).toEqual(affordable);
    expect(grid).toEqual(before);
    seen.length = 0;
    expect(search(() => seen.length > 0)).toBe(false);
    expect(grid).toEqual(before);
    expect(seen.length).toBeLessThan(affordable.length);
  });
});
