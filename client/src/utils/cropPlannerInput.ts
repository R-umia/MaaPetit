import { petitServerDayKey } from '@/stores/accountStateStore';
import type { GameServer } from '@/types/config';
import { getPlannerCrop, KING_SQUARE, MAX_CROP_PLOTS } from './cropPlannerData';
import { PLANTING_LEVELS } from './cropPlantingData';
import {
  checkCropTarget, checkPityCount, rateProbability, type CropRatesBySeed, type CropTarget,
} from './cropPlannerRates';

export type CropGoal = CropTarget & {
  count: number;
  owned: number; // 玩家已分配给这项目标的收获数，不是图鉴勾选数
};

export interface CropStock {
  seeds: number;
  giant: number; // 可移栽的成熟丰硕植株总数，含保留量
  alien: number; // 可移栽的成熟奇异植株总数，含保留量
  keepGiant: number;
  keepAlien: number;
}

export interface CropPlanInput {
  plots: number;
  goals: readonly CropGoal[];
  stock: Readonly<Partial<Record<number, CropStock>>>;
  plantingLevel: number | null; // 工作台显示等级。解锁发生在升级前还是升级后仍待核实。
  pity: number | null;
  rates?: CropRatesBySeed;
}

function checkCount(value: number, min = 0) {
  if (!Number.isSafeInteger(value) || value < min) throw new RangeError('Invalid crop quantity');
}

function checkedSeed(key: string) {
  const seedId = Number(key);
  if (String(seedId) !== key) throw new RangeError('Invalid seed ID');
  getPlannerCrop(seedId);
  return seedId;
}

function availableStock(item: CropStock) {
  const { seeds, giant, alien, keepGiant, keepAlien } = item;
  for (const amount of [seeds, giant, alien, keepGiant, keepAlien]) checkCount(amount);
  if (keepGiant > giant || keepAlien > alien) throw new RangeError('Reserved plants exceed stock');
  return { seeds, giant: giant - keepGiant, alien: alien - keepAlien };
}

/**
 * 在点击计算时生成一份可传给 Worker 的快照。每种作物只扣一次保留量，
 * 没有填入的种子或植株不参与分配。这里不读写本地进度或旧计划。
 */
export function createCropPlanSnapshot(input: CropPlanInput, server: GameServer, now: number) {
  const { plots, goals, stock, plantingLevel, pity, rates = {} } = input;
  if (!Number.isInteger(plots) || plots < 1 || plots > MAX_CROP_PLOTS) throw new RangeError('Invalid plot count');
  if (plantingLevel !== null && !PLANTING_LEVELS.some(row => row.level === plantingLevel)) {
    throw new RangeError('Invalid workbench planting level');
  }
  if (!goals.length) throw new RangeError('Missing crop goals');
  checkPityCount(pity);
  for (const [key, row] of Object.entries(rates)) {
    checkedSeed(key);
    if (!row) continue;
    for (const rate of [row.giant, row.alien, row.king]) rateProbability(rate ?? null);
  }

  const pending = new Set<number>();
  const targets = goals.map(goal => {
    checkCropTarget(goal);
    checkCount(goal.count, 1);
    checkCount(goal.owned);
    const missing = Math.max(0, goal.count - goal.owned);
    if (missing && goal.kind !== 'giant' && goal.kind !== 'alien') pending.add(goal.seedId);
    return { ...goal, missing };
  });

  const available: Partial<Record<number, ReturnType<typeof availableStock>>> = {};
  let squares = 0;
  for (const [key, item] of Object.entries(stock)) {
    if (!item) continue;
    const seedId = checkedSeed(key);
    const usable = availableStock(item);
    available[seedId] = usable;
    if (pending.has(seedId)) {
      squares += Math.min(
        Math.floor(usable.seeds / KING_SQUARE.seeds),
        Math.floor(usable.giant / KING_SQUARE.giant),
        Math.floor(usable.alien / KING_SQUARE.alien),
      );
    }
  }

  return {
    gameDay: petitServerDayKey(now, server), plots, goals: targets, available, plantingLevel, pity,
    rates: structuredClone(rates),
    // 仅表示本轮按现有库存可摆出的独占方阵上限，不保证成王，也不代表推荐数量。
    maxKingSquares: Math.min(squares, Math.floor(plots / KING_SQUARE.plots)),
  };
}

export type CropPlanSnapshot = ReturnType<typeof createCropPlanSnapshot>;
