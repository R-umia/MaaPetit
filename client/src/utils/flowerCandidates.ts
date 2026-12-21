import {
  createFastMultiEvalContext,
  CUSTOM_GARDEN_MAX_SIZE,
  EXPANDED_SEARCH_SIDE,
  fastEvaluateMultiGrid,
  getMultiRecipeTopology,
  isBetterScore,
  MAX_PLACEMENT_SIDE,
  summarizeFlowerLayout,
  type CandidateScore,
  type FlowerColorId,
  type SolveMultiRecipeParams as Params,
  type SolveMultiRecipeResult as Layout,
} from './flowerHybrid';
import { inspectFlowerLayout, preservesLayout } from './flowerSolver';

export type FlowerMinimums = Partial<Record<FlowerColorId, number>>;
export type FlowerCandidate = ReturnType<typeof inspectFlowerLayout> & { layout: Layout };

const TIE = 1e-6;
const ROUNDING = 1e-10;

export function matchesFlowerTerrain(params: Params, field: Layout) {
  const { rows, cols, cells, obstacles, boundaryMode } = field;
  if (cells.length !== rows * cols || obstacles.length !== cells.length) return false;
  if (params.spaceMode === 'unbounded') {
    return Math.max(rows, cols) <= EXPANDED_SEARCH_SIDE && boundaryMode === 'open_grass' && !obstacles.some(Boolean);
  }
  const side = (n: number) => Math.max(3, Math.min(CUSTOM_GARDEN_MAX_SIZE, n));
  return rows === side(params.rows) && cols === side(params.cols) && boundaryMode === params.boundaryMode &&
    obstacles.every((v, i) => v === !!params.obstacles?.[i]);
}

// 最高判定模式只有在总判定、副产物和优先级各档全部相同时才比较期望。
function sameTier(a: CandidateScore, b: CandidateScore) {
  return a.targetJudgments === b.targetJudgments && a.byproductJudgments === b.byproductJudgments &&
    (!a.checksByRank || a.checksByRank.every((n, i) => n === b.checksByRank?.[i]));
}

/** 只信任整阵复核。移动评分可以来自增量器，不能作为库存、受阻或逐色下限的证明。 */
export function flowerCandidates(
  params: Params, baseline: Layout, initial: Layout, minimums: FlowerMinimums,
  onCandidate?: (candidate: FlowerCandidate) => void, previousPeak?: number,
) {
  const { parentColors, targetColors } = getMultiRecipeTopology(params.recipes);
  const reference = inspectFlowerLayout(params, baseline);
  const maxByproduct = params.strictNoByproduct ? 0 : reference.score.byproductJudgments;
  const minChecks = reference.checks.map(n => reference.checks.length === 1 ? Math.min(1, n) : n);
  const floors = targetColors.map(c => minimums[c] ?? 0);
  const minTotal = floors.reduce((a, b) => a + b, 0);
  const byYield = params.objective === 'max_expected';
  const maxSide = Math.min(reference.side, Math.max(initial.rows, initial.cols)) <= MAX_PLACEMENT_SIDE
    ? MAX_PLACEMENT_SIDE : EXPANDED_SEARCH_SIDE;
  const yieldsEnough = (expected: number[]) => floors.every((n, i) => expected[i] + ROUNDING >= n);
  const legalScore = (score: CandidateScore) => score.byproductJudgments <= maxByproduct &&
    score.expectedYield + ROUNDING * floors.length >= minTotal;
  let best: FlowerCandidate | undefined;
  // 容差始终相对同档实际峰值。即使次级排序保留另一阵，也不能丢失该值。
  let peak = -Infinity;
  const competitive = (score: CandidateScore) => !best ||
    isBetterScore(score, best.score, params.strictNoByproduct, params.objective) ||
    ((byYield || sameTier(score, best.score)) && score.expectedYield > peak);

  function verify(field: Layout): FlowerCandidate | undefined {
    const { rows, cols, cells, obstacles } = field;
    if (Math.max(rows, cols) > maxSide || !matchesFlowerTerrain(params, field)) return;
    if (cells.some((cell, i) => cell && (obstacles[i] || cell.family !== params.family ||
        !parentColors.includes(cell.color)))) return;
    const summary = summarizeFlowerLayout(params, cells);
    if (summary.totalUnused < 0 || parentColors.some(c => summary.unusedByColor[c]! < 0)) return;
    const checked = field === baseline ? reference : inspectFlowerLayout(params, field);
    if (!legalScore(checked.score) || !preservesLayout(checked, reference) || !yieldsEnough(checked.expected)) return;
    return { layout: { ...field, ...summary }, ...checked };
  }

  function save(candidate: FlowerCandidate) {
    const { score } = candidate;
    onCandidate?.(candidate);
    if (best && (byYield || sameTier(score, best.score))) {
      if (score.expectedYield < peak - TIE) return false;
      peak = Math.max(peak, score.expectedYield);
      if (best.score.expectedYield >= peak - TIE &&
          !isBetterScore(score, best.score, params.strictNoByproduct, params.objective)) return false;
    } else {
      if (!competitive(score)) return false;
      peak = score.expectedYield;
    }
    best = candidate;
    return true;
  }

  const prior = verify(initial);
  if (prior) {
    save(prior);
    // 先恢复同档峰值再比较基线，防止续算时重复使用相邻容差，向较低期望漂移。
    if (previousPeak !== undefined && previousPeak <= peak + TIE) peak = Math.max(peak, previousPeak);
  }
  const base = initial === baseline ? prior : verify(baseline);
  if (base && base !== prior) save(base);

  // 复用一份逐色缓冲，在指定下限但尚无可行解时，避免为所有落选试探构造对象和 perCell。
  function considerGrid(field: Layout) {
    const { rows, cols, boundaryMode } = field;
    const ctx = minTotal > 0 ? createFastMultiEvalContext(
      rows, cols, boundaryMode === 'open_grass', params.family, parentColors, new Set(targetColors),
      params.effectiveRate, params.targetRanks, params.recipes[0]?.id,
    ) : undefined;
    const expected: number[] = [];
    return (grid: Int8Array, score: CandidateScore) => {
      if (!legalScore(score) || !competitive(score)) return false;
      if (ctx) {
        fastEvaluateMultiGrid(grid, ctx, undefined, expected);
        if (!yieldsEnough(expected)) return false;
      }
      const cells = Array.from(grid, v => v > 0 ? { family: params.family, color: parentColors[v - 1] } : null);
      const candidate = verify({ ...field, cells });
      return !!candidate && save(candidate);
    };
  }

  return {
    maxSide, minChecks, minTotal, maxByproduct, considerGrid, verify, save,
    get best() { return best; },
    get peak() { return peak; },
    lowerBound: () => !best ? -Infinity : byYield ? peak : best.score.targetJudgments,
  };
}
