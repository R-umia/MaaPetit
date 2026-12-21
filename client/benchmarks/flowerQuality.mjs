// Node 24+。用独立模块 URL 加载同一次 Git 快照、仅替换评分器的快照和工作树。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { flowerCases } from './flowerCases.mjs';

const base = '69d41856835a7ae970c7f8fa69969ad399605840';
const root = new URL('../../', import.meta.url);
const { values, positionals } = parseArgs({
  options: {
    seconds: { type: 'string', default: '5' }, shard: { type: 'string', default: '1/1' },
    score: { type: 'boolean' }, protect: { type: 'boolean' }, 'protect-quick': { type: 'boolean' },
    json: { type: 'boolean' },
  },
  allowPositionals: true,
});
const seconds = Number(values.seconds);
const [shard, shards, extra] = values.shard.split('/').map(Number);
assert(Number.isInteger(seconds) && seconds >= 1 && seconds <= 30, '--seconds 1..30');
assert(extra === undefined && Number.isInteger(shard) && Number.isInteger(shards) && shard >= 1 && shard <= shards, '--shard i/n');
const protectQuick = values['protect-quick'];
assert([values.score, values.protect, protectQuick].filter(Boolean).length <= 1,
  'Choose only one of --score, --protect and --protect-quick');

registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('bench:') || (context.parentURL?.startsWith('bench:') && name.startsWith('./'))) {
      return { shortCircuit: true, url: new URL(name, context.parentURL).href };
    }
    return next(name, context);
  },
  load(url, context, next) {
    if (!url.startsWith('bench:')) return next(url, context);
    const { hostname: edition, pathname: file } = new URL(url);
    const filename = 'client/src/utils' + file + '.ts';
    const legacy = edition === 'original' ||
      (edition === 'score' && !['/flowerHybrid', '/flowerYield'].includes(file));
    const source = legacy
      ? execFileSync('git', ['show', base + ':' + filename], { cwd: root, encoding: 'utf8' })
      : readFileSync(new URL(filename, root), 'utf8');
    return { shortCircuit: true, format: 'module-typescript', source };
  },
});
const hy = await import('bench://original/flowerHybrid');
const original = await import('bench://original/flowerSolver');
const test = values.score ? await import('bench://score/flowerSolver') : {
  ...await import('bench://current/flowerSolver'), ...await import('bench://current/flowerSearch'),
};

// 用基线展示端的解析期望独立核验，不使用其概率分布或采样估计作比较。
function audit(p, layout) {
  const { rows, cols, cells, obstacles, boundaryMode } = layout;
  const budget = hy.flowerBudget(p);
  const { parentColors, targetColors } = hy.getMultiRecipeTopology(budget.recipes);
  const used = hy.summarizeFlowerLayout(budget, cells);
  assert.equal(used.totalUsed, layout.totalUsed);
  assert.equal(used.totalUnused, layout.totalUnused);
  assert(used.totalUnused >= 0 && parentColors.every(c => used.unusedByColor[c] >= 0), 'inventory');
  assert.equal(cells.length, rows * cols);
  assert.equal(obstacles.length, cells.length);
  assert(cells.every((c, i) => !c || (c.family === p.family && parentColors.includes(c.color) && !obstacles[i])));
  if (p.spaceMode === 'custom') {
    assert(rows === p.rows && cols === p.cols && boundaryMode === p.boundaryMode);
    assert(obstacles.every((v, i) => v === !!p.obstacles?.[i]));
  } else assert(boundaryMode === 'open_grass' && !obstacles.some(Boolean));
  const options = { ...p, obstacles, boundaryMode, targetFamily: p.family, targetColors,
    trialRoute: budget.recipes[0]?.id, sampleCount: 64 };
  const garden = hy.evaluateGarden(rows, cols, cells, options);
  const estimate = hy.estimateYieldDistribution(rows, cols, cells, options);
  const checks = targetColors.map(c => garden.outcomeCounts.find(o => o.color === c)?.judgments ?? 0);
  const expected = targetColors.map(c => estimate.perTargetYields.find(o => o.color === c)?.expectedYield ?? 0);
  const judgments = garden.targetJudgments;
  const daily = estimate.expectedTargetYield;
  const isolated = cells.filter((plant, i) => {
    if (!plant) return false;
    const r = Math.floor(i / cols), c = i % cols;
    for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++) {
      for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++) {
        if (y * cols + x !== i && cells[y * cols + x]) return false;
      }
    }
    return true;
  }).length;
  return { primary: p.objective === 'max_expected' ? daily : judgments, judgments, daily, targetColors, checks,
    expected, byproduct: garden.byproductJudgments, blocked: garden.blockedCount, isolated, rows, cols };
}

const eps = 1e-6;
function compare(p, row, reversed) {
  function execute(engine, current) {
    const start = performance.now();
    const quick = engine.solveFlowerPlan(p, 'quick');
    const middle = performance.now();
    let first;
    const result = current && !values.score
      ? engine.searchFlowerPlan(p, quick, {
        quick, deadline: Date.now() + seconds * 1000, minimums: row.minimums,
        onCheckpoint: x => { if (x.progress.feasible) first ??= performance.now() - middle; },
      })
      : { layout: engine.solveFlowerPlan(p, 'deep', quick) };
    const ms = performance.now() - middle;
    return { ...result, quick, quickMs: middle - start, ms, first: first ?? (result.progress?.feasible ? ms : null) };
  }
  const early = reversed && !values.protect && !protectQuick ? execute(test, true) : null;
  const before = execute(original, false);
  if (!values.score) row.before = audit(p, before.layout);
  if (values.protect) row.minimums = Object.fromEntries(row.before.targetColors.map((c, i) => [c, row.before.expected[i]]));
  const budget = hy.flowerBudget(p);
  if (protectQuick) {
    // 模拟在 QUICK 预览上逐色点“保留”。界面跳过零值，使用未四舍五入的解析期望。
    row.deep = row.before;
    row.before = audit(p, before.quick);
    const { expected } = test.inspectFlowerLayout(budget, before.quick);
    assert(row.before.expected.every((v, i) => Math.abs(v - expected[i]) < 1e-8), 'QUICK expectation');
    row.minimums = Object.fromEntries(row.before.targetColors.flatMap((c, i) => expected[i] > 0 ? [[c, expected[i]]] : []));
  }
  const after = early ?? execute(test, true);
  Object.assign(row, { oldQuickMs: before.quickMs, oldMs: before.ms, quickMs: after.quickMs, ms: after.ms });
  assert(isDeepStrictEqual(before.quick, after.quick), 'QUICK mismatch');
  if (values.score) return assert(isDeepStrictEqual(before.layout, after.layout), 'DEEP mismatch');
  const a = row.deep ?? row.before;
  const b = audit(p, after.layout);
  row.after = b;
  row.first = after.first;
  row.progress = after.progress;
  if (protectQuick) {
    const { baselineReady, feasible, proof } = after.progress;
    assert(b.primary >= row.before.primary - eps, 'QUICK primary objective');
    if (proof) assert(baselineReady && proof === (feasible ? 'optimal' : 'infeasible'), 'invalid proof');
    if (!feasible) {
      // 原阵本身满足用户设的期望下限，但可能不满足 DEEP 的判定、受阻等保护条件。
      assert.equal(after.first, null, 'lost feasible checkpoint');
      assert(isDeepStrictEqual(before.quick, after.layout), 'changed QUICK without a feasible candidate');
      if (baselineReady) return;
    } else {
      assert(baselineReady, 'feasible without DEEP baseline');
      row.deltaDeep = b.primary - a.primary;
    }
  }
  // --protect-quick 的回退不计入可行解的得分变化，其余模式仍统计所有返回值。
  if (!protectQuick || after.progress.feasible) {
    row.delta = b.primary - row.before.primary;
    row.drop = row.before.expected.some((v, i) => b.expected[i] < v - eps);
  }
  if (!after.progress.baselineReady) {
    assert(after.progress.timedOut || budget.insufficient || !budget.recipes.length, 'missing DEEP result');
    return assert(isDeepStrictEqual(after.quick, after.layout), 'unverified fallback');
  }
  assert(after.progress.feasible, 'lost feasible baseline');
  const scanned = test.inspectFlowerLayout(budget, after.layout);
  assert.equal(scanned.score.targetJudgments, b.judgments);
  assert(Math.abs(scanned.score.expectedYield - b.daily) < 1e-8, 'total expectation');
  assert(b.expected.every((v, i) => Math.abs(scanned.expected[i] - v) < 1e-8), 'per-color expectation');
  assert(row.delta >= -eps, 'primary objective');
  assert(b.byproduct <= (p.strictNoByproduct ? 0 : a.byproduct), 'byproducts');
  assert(b.blocked <= a.blocked && b.isolated <= a.isolated, 'blocked or isolated');
  assert(Math.max(a.rows, a.cols) > hy.MAX_PLACEMENT_SIDE || Math.max(b.rows, b.cols) <= hy.MAX_PLACEMENT_SIDE, 'placement');
  assert(a.checks.every((v, i) => b.checks[i] >= (a.checks.length > 1 ? v : Math.min(1, v))), 'per-color checks');
  if (row.minimums) assert(b.targetColors.every((c, i) => b.expected[i] >= (row.minimums[c] ?? 0) - 1e-9), 'per-color floor');
}

function summary(rows) {
  const count = f => rows.filter(f).length;
  const output = { n: rows.length, failed: count(r => r.error) };
  if (!values.score) Object.assign(output, {
    up: count(r => r.delta > eps), same: count(r => Math.abs(r.delta) <= eps), down: count(r => r.delta < -eps),
    yieldDown: count(r => r.after?.daily < r.before?.daily - eps),
    mixed: count(r => r.before?.expected.length > 1), mixedDown: count(r => r.drop && r.before.expected.length > 1),
    proof: count(r => r.progress?.proof), timeout: count(r => r.progress?.timedOut),
    noBaseline: count(r => !r.progress?.baselineReady),
  });
  if (protectQuick) Object.assign(output, {
    feasible: count(r => r.progress?.feasible),
    unmet: count(r => r.progress?.baselineReady && !r.progress.feasible),
    infeasible: count(r => r.progress?.proof === 'infeasible'),
    optimal: count(r => r.progress?.proof === 'optimal'),
    belowDeep: count(r => r.deltaDeep < -eps),
  });
  for (const field of values.score ? ['oldQuickMs', 'quickMs', 'oldMs', 'ms'] : ['oldMs', 'first', 'ms']) {
    const times = rows.map(r => r[field]).filter(Number.isFinite).sort((a, b) => a - b);
    for (const p of [50, 95]) output[field + 'P' + p] = times[Math.ceil(times.length * p / 100) - 1]?.toFixed(1);
  }
  return output;
}

const cases = flowerCases(hy);
const groups = positionals.length ? positionals : Object.keys(cases);
const rows = [];
for (const group of groups) {
  assert(Object.hasOwn(cases, group), 'Unknown group ' + group);
  for (const [i, p] of cases[group].entries()) {
    if (i % shards !== shard - 1) continue;
    const row = { group, i, objective: p.objective, kind: hy.getMultiRecipeTopology(p.recipes).kind };
    try {
      compare(p, row, rows.length % 2 === 1);
    } catch (e) {
      row.error = e.message;
      console.error(group, i, e.message);
      process.exitCode = 1;
    }
    rows.push(row);
    if (values.json) console.log(JSON.stringify(row));
  }
}
const results = Object.fromEntries(groups.map(group => [group, summary(rows.filter(r => r.group === group))]));
results.all = summary(rows);
if (values.json) console.log(JSON.stringify({ base, node: process.version, values, results }));
else console.table(results);
