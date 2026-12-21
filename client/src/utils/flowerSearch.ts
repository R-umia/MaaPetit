import { exploreFlowerBatch } from './flowerAnneal';
import { flowerCandidates, matchesFlowerTerrain, type FlowerCandidate, type FlowerMinimums } from './flowerCandidates';
import { searchFlowerExact, type FlowerExactCursor } from './flowerExact';
import {
  FlowerSearchInterrupted, flowerBudget,
  type SolveMultiRecipeParams as Params, type SolveMultiRecipeResult as Layout,
} from './flowerHybrid';
import { polishFlowerLayout, refinePairs, solveFlowerPlan } from './flowerSolver';
import { flowerInputKey } from './flowerTimeBudget';

export { inspectFlowerLayout } from './flowerSolver';
export type { FlowerCandidate, FlowerMinimums } from './flowerCandidates';

export interface FlowerProgress {
  rounds: number;
  phase: 'baseline' | 'exact' | 'search';
  proof: 'optimal' | 'infeasible' | null;
  feasible: boolean;
  baselineReady: boolean;
  timedOut: boolean;
}

/** 只保留一次同输入的断点。不保存可变网格、回调或时钟。 */
export interface FlowerResume {
  key: string;
  baseline: Layout;
  fork?: Layout;
  cursor?: FlowerExactCursor;
  rounds: number;
  nextSeed: number;
  peak: number;
  seeds: Layout[];
}

export interface FlowerCheckpoint {
  layout: Layout;
  progress: FlowerProgress;
  resume?: FlowerResume;
}

interface SearchOptions {
  /** 跨线程绝对截止时间，单位与 Date.now() 一致。调用方可给本轮更短的时间片。 */
  deadline: number;
  quick?: Layout;
  minimums?: FlowerMinimums;
  resume?: FlowerResume;
  onProgress?: (progress: FlowerProgress) => void;
  onCheckpoint?: (checkpoint: FlowerCheckpoint) => void;
  /** 只交付经过复核的完整候选，普通工作台仅订阅阶段最佳。 */
  onCandidate?: (candidate: FlowerCandidate) => void;
}

// 在开放外沿加一行或一列，原阵得分不变。允许在新的长方形窗口重新安排余量。
function extend(field: Layout, limit: number, vertical: boolean): Layout {
  const rows = Math.min(limit, field.rows + Number(vertical));
  const cols = Math.min(limit, field.cols + Number(!vertical));
  if (rows < field.rows || cols < field.cols || rows * cols === field.cells.length) return field;
  const cells = Array.from({ length: rows * cols }, (_, i) => {
    const r = Math.floor(i / cols);
    const c = i % cols;
    return r < field.rows && c < field.cols ? field.cells[r * field.cols + c] : null;
  });
  return { ...field, rows, cols, cells, obstacles: Array<boolean>(rows * cols).fill(false) };
}

/** QUICK 仅用于重建完整 DEEP 保护条件，initial 是本次点击前必须能恢复的方案。 */
export function searchFlowerPlan(input: Params, initial: Layout, options: SearchOptions): FlowerCheckpoint {
  const params = flowerBudget(input);
  const key = flowerInputKey(input, options.minimums);
  const saved = options.resume?.key === key ? options.resume : undefined;
  const start = Date.now();
  const reserve = Math.min(50, Math.max(1, (options.deadline - start) * 0.04));
  const end = options.deadline - reserve;
  const progress: FlowerProgress = {
    rounds: saved?.rounds ?? 0, phase: 'baseline', proof: null,
    feasible: false, baselineReady: false, timedOut: false,
  };
  let lastReport = start;
  let report = () => options.onProgress?.({ ...progress });
  const stop = () => {
    const now = Date.now();
    if (now >= end) return true;
    if (now - lastReport >= 175) {
      lastReport = now;
      report();
    }
    return false;
  };
  report();
  const timeout = () => ({ layout: initial, progress: { ...progress, timedOut: true }, resume: saved });
  if (params.insufficient || !params.recipes.length) return { layout: initial, progress };
  if (stop()) return timeout();
  // 复用接口的调用方也必须绑定原始地形，不能在旧画布上给新问题出具证明。
  if (!matchesFlowerTerrain(params, initial) ||
      (options.quick && !matchesFlowerTerrain(params, options.quick)) ||
      (saved && !matchesFlowerTerrain(params, saved.baseline))) {
    throw new RangeError('Flower layout does not match the requested terrain');
  }

  let fork = saved?.fork;
  let upper = Infinity;
  let baseline: Layout;
  try {
    baseline = saved?.baseline ?? solveFlowerPlan(params, 'deep', options.quick ?? initial, {
      stop, onFork: layout => { fork = layout; }, onEnumerated: value => { upper = value; },
    });
  } catch (error) {
    if (error instanceof FlowerSearchInterrupted) return timeout();
    throw error;
  }
  if (stop()) return timeout();

  const pool = flowerCandidates(params, baseline, initial, options.minimums ?? {}, options.onCandidate, saved?.peak);
  const seeds = saved?.seeds.slice() ?? [];
  const remember = (layout: Layout) => {
    seeds.push(layout);
    if (seeds.length > 5) seeds.shift();
  };
  let cursor = saved?.cursor;
  let nextSeed = saved?.nextSeed ?? 0;
  progress.baselineReady = true;
  progress.phase = params.spaceMode === 'custom' && !nextSeed ? 'exact' : 'search';
  const snapshot = (): FlowerCheckpoint => ({
    layout: pool.best?.layout ?? initial,
    progress: { ...progress, feasible: !!pool.best },
    resume: progress.proof ? undefined : {
      key, baseline, fork, rounds: progress.rounds, nextSeed, cursor, peak: pool.peak, seeds: seeds.slice(),
    },
  });
  let published: FlowerCandidate | undefined | null = null;
  report = () => {
    if (pool.best !== published) {
      published = pool.best;
      options.onCheckpoint?.(snapshot());
    } else options.onProgress?.({ ...progress, feasible: !!pool.best });
  };
  report();

  if (progress.phase === 'exact') {
    // 旧枚举的无约束上界仅在已达到时足以证明，否则按现在的保护条件重新定界。
    const exact = pool.lowerBound() >= upper - 1e-10 ? { status: 'complete' as const } :
      searchFlowerExact({ ...params, rows: baseline.rows, cols: baseline.cols, obstacles: baseline.obstacles }, {
        resume: cursor, stop, consider: pool.considerGrid(baseline), lowerBound: pool.lowerBound,
        minimumYield: pool.minTotal, maxByproduct: pool.maxByproduct,
      });
    if (exact.status === 'complete') {
      progress.proof = pool.best ? 'optimal' : 'infeasible';
      return snapshot();
    }
    if (exact.status === 'interrupted') {
      cursor = exact.cursor;
      progress.timedOut = true;
      return snapshot();
    }
    progress.phase = 'search';
    report();
  }

  if (fork && !stop()) {
    const start = fork;
    fork = undefined;
    const alternative = polishFlowerLayout(params, start, stop);
    const checked = pool.verify(alternative);
    if (checked) {
      pool.save(checked);
      remember(checked.layout);
    }
  }

  // 完整批次使用固定的种子序列。续算从下一个种子开始，保护基线不随本轮提升改变。
  const large = baseline.cells.length > 260;
  const until = progress.rounds + (large ? 12 : 64);
  let lastImprovement = progress.rounds;
  while (progress.rounds < until && !stop()) {
    // 时间片可能短于一轮。已试探的种子不再重播，界面只累计完整轮数。
    const round = nextSeed++;
    const before = pool.best;
    let field = before?.layout ?? baseline;
    if (round % 3 === 2) field = baseline;
    if (seeds.length && round % 5 === 3) field = seeds[Math.floor(round / 5) % seeds.length];
    if (params.spaceMode === 'unbounded' && round % 8 === 1) {
      field = extend(field, pool.maxSide, round % 16 === 1);
    }
    const complete = exploreFlowerBatch(params, field, {
      round, stop, consider: pool.considerGrid(field), maxByproduct: pool.maxByproduct,
      minChecks: pool.minChecks, minimums: options.minimums,
    });
    if (!complete) break;
    progress.rounds++;
    if (pool.best && pool.best !== before) {
      lastImprovement = progress.rounds;
      const improved = pool.best.layout;
      if (!stop()) refinePairs(params, improved, pool.considerGrid(improved), stop);
      remember(pool.best.layout);
    }
    const stagnant = progress.rounds - lastImprovement;
    if (large && stagnant >= 4) break;
    if (Date.now() - start >= 1500 && stagnant >= (large ? 1 : 16)) break;
  }
  progress.timedOut = stop();
  return snapshot();
}
