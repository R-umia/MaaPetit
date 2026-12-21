import { useLayoutEffect, useMemo, useState } from 'react';
import { FlowerSolverWorker, type FlowerSolution } from '@/services/flowerSolverWorker';
import { flowerInputKey } from '@/utils/flowerTimeBudget';
import type { SolveMultiRecipeParams } from '@/utils/flowerHybrid';
import type { FlowerMinimums, FlowerProgress } from '@/utils/flowerSearch';
import { solveFlowerPlan } from '@/utils/flowerSolver';

// 只调整数量时保留上一帧。不能把旧布局套用到新地形、配方或成功率上。
function canPreview(a: SolveMultiRecipeParams, b: SolveMultiRecipeParams) {
  return a.family === b.family && a.spaceMode === b.spaceMode && a.boundaryMode === b.boundaryMode &&
    a.rows === b.rows && a.cols === b.cols && a.obstacles === b.obstacles &&
    a.quantityMode === b.quantityMode && a.strictNoByproduct === b.strictNoByproduct &&
    a.effectiveRate === b.effectiveRate && a.objective === b.objective && a.targetRanks === b.targetRanks &&
    a.recipes.length === b.recipes.length && a.recipes.every((r, i) => r.id === b.recipes[i].id);
}

export function useFlowerSolver(
  params: SolveMultiRecipeParams,
  manual: boolean,
  { seconds, minimums }: { seconds: number; minimums: FlowerMinimums },
) {
  const [solution, setSolution] = useState<FlowerSolution | null>(null);
  const [pending, setPending] = useState<{ key: string; progress?: FlowerProgress } | null>(null);
  const key = useMemo(() => flowerInputKey(params, minimums), [params, minimums]);
  const [worker] = useState(() => new FlowerSolverWorker(
    result => {
      setSolution(result);
      setPending(null);
    },
    input => solveFlowerPlan(input, 'quick'),
    progress => setPending(current => current && { ...current, progress }),
  ));
  const active = !manual && params.recipes.length > 0;
  const ready = active && solution?.params === params;

  // 在提交新输入时立即作废旧消息，手动编辑、切换花系和关闭工作台都不能被覆盖。
  useLayoutEffect(() => () => worker.cancel(), [worker]);
  useLayoutEffect(() => {
    setPending(null);
    if (active) worker.run(params);
    else {
      worker.cancel();
      setSolution(null);
    }
  }, [worker, params, active]);

  // 下限变化只取消在途深度优化。保留当前阵型和最初的 QUICK，重新求解时重建保护条件。
  useLayoutEffect(() => {
    if (ready && pending && pending.key !== key) {
      worker.cancel();
      setPending(null);
    }
  }, [worker, ready, pending, key]);

  const search = ready && solution.search?.inputKey === key ? solution.search : null;
  const optimizing = pending !== null;
  const shown = active && solution && (ready || canPreview(solution.params, params)) ? solution : null;
  const layout = useMemo(
    () => shown?.layout ?? solveFlowerPlan({ ...params, recipes: [] }, 'quick'),
    [shown, params],
  );
  const optimize = () => {
    if (!ready || optimizing || solution.unavailable || search?.progress?.proof) return;
    setPending({ key });
    worker.run(params, solution.layout, {
      seconds, minimums, quick: solution.search?.quick, resume: search?.resume,
    });
  };
  const cancel = () => {
    if (!ready || !optimizing) return;
    worker.cancel();
    setPending(null);
  };

  return {
    layout,
    params: shown?.params ?? params,
    computing: active && (!ready || optimizing),
    optimizing: ready && optimizing,
    optimize,
    cancel,
    unavailable: solution?.unavailable ?? false,
    outcome: ready && search && !optimizing ? solution.outcome : null,
    previous: !optimizing ? search?.previous ?? null : null,
    progress: ready ? (pending ? pending.progress : search?.progress) ?? null : null,
    canContinue: Boolean(!optimizing && search?.resume && !search.progress?.proof),
  };
}
