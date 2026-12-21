import { describe, expect, it } from 'vitest';
import { flowerCandidates } from '@/utils/flowerCandidates';
import {
  computeEffectiveBreedingRate, getFamilyRecipes, summarizeFlowerLayout,
  type SolveMultiRecipeParams as Params, type SolveMultiRecipeResult as Layout,
} from '@/utils/flowerHybrid';
import { flowerPatterns } from '@/utils/flowerPatterns';
import { inspectFlowerLayout, solveFlowerPlan } from '@/utils/flowerSolver';

const rose: Params = {
  family: 'moon_rose', recipes: getFamilyRecipes('moon_rose').filter(r => r.result === 'cream'),
  spaceMode: 'unbounded', boundaryMode: 'open_grass', rows: 7, cols: 7,
  quantityMode: 'fixed_pair', colorCounts: { teal: 64 }, totalCount: 64,
  objective: 'max_expected', strictNoByproduct: false, effectiveRate: computeEffectiveBreedingRate(0.25, 4, 4),
};

describe('unbounded flower patterns', () => {
  it('finds separated self-cross blocks under a high yield floor within automatic placement bounds', () => {
    const base = solveFlowerPlan(rose, 'deep');
    const pool = flowerCandidates(rose, base, base, { cream: 72 });
    const [blocks] = flowerPatterns(rose, base, pool.maxSide);
    expect(blocks).toMatchObject({ rows: 14, cols: 14, totalUsed: 64, totalUnused: 0 });
    const checked = pool.verify(blocks)!;
    expect(checked.score.expectedYield).toBeCloseTo(72.63871875, 8);
    expect(checked).toMatchObject({ blocked: 0, isolated: [], score: { byproductJudgments: 0 } });
  });

  it('spends shared stock on outside strips without changing any original cell or reducing any target', () => {
    const p: Params = {
      ...rose, family: 'portulaca', recipes: getFamilyRecipes('portulaca'),
      quantityMode: 'auto_split', totalCount: 999, colorCounts: {},
      targetRanks: { fuchsia: 5, tangerine: 4, blush: 3, sunset: 2, pink_sunset: 1 },
      effectiveRate: computeEffectiveBreedingRate(0.08, 0, 4),
    };
    const base = solveFlowerPlan(p, 'deep');
    const pool = flowerCandidates(p, base, base, {});
    const reference = inspectFlowerLayout(p, base);
    const saved = structuredClone(base);
    const patterns = [...flowerPatterns(p, base, pool.maxSide)];
    expect(patterns).toHaveLength(p.recipes.length);
    expect(base).toEqual(saved);
    for (const field of patterns) {
      expect(field.totalUsed).toBe(999);
      expect(field.bestSplitByColor).toEqual(field.usedByColor);
      for (let r = 0; r < base.rows; r++) {
        expect(field.cells.slice(r * field.cols, r * field.cols + base.cols))
          .toEqual(base.cells.slice(r * base.cols, (r + 1) * base.cols));
      }
      const checked = pool.verify(field)!;
      expect(checked.expected.every((n, i) => n >= reference.expected[i] - 1e-9)).toBe(true);
    }
    expect(pool.verify(patterns[0])!.score.expectedYield).toBeGreaterThan(395);
  }, 20_000);

  it('honors fixed stock, odd tails and forbidden self-cross byproducts', () => {
    const p: Params = {
      ...rose, family: 'dahlia', recipes: getFamilyRecipes('dahlia').filter(r => r.result === 'blush'),
      strictNoByproduct: true, colorCounts: { cream: 11, pastel_pink: 5 },
    };
    const cells = Array(9).fill(null);
    const field: Layout = {
      rows: 3, cols: 3, cells, obstacles: Array(9).fill(false), boundaryMode: 'open_grass',
      ...summarizeFlowerLayout(p, cells),
    };
    const pool = flowerCandidates(p, field, field, {});
    const patterns = [...flowerPatterns(p, field, 15)];
    expect(patterns.length).toBeGreaterThan(0);
    for (const candidate of patterns) {
      expect(candidate.usedByColor).toEqual({ cream: 5, pastel_pink: 5 });
      expect(pool.verify(candidate)).toMatchObject({ isolated: [], score: { byproductJudgments: 0 } });
    }
    expect([...flowerPatterns({ ...p, spaceMode: 'custom' }, field, 15)]).toEqual([]);
    expect([...flowerPatterns(p, { ...field, boundaryMode: 'walled' }, 15)]).toEqual([]);
    expect([...flowerPatterns(p, { ...field, obstacles: [true, ...field.obstacles.slice(1)] }, 15)]).toEqual([]);
    expect([...flowerPatterns(p, field, 2)]).toEqual([]);
  });
});
