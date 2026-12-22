import details from '@/data/handbook/cropDetails.json';
import { shiftDay } from './calendarTime';
import { CROP_CATALOG } from './cropPlantingData';

// 玩家确认的可用总地块上限。所有分组共用这份面积。
export const MAX_CROP_PLOTS = 90;

// 规划器选用互不重叠的 2×2，不把示意图中共享植株的相邻方阵重复计数。
// 同种成熟亲株各一株，空余两格补种。判定失败不会消耗田里的作物。
export const KING_SQUARE = {
  plots: 4,
  seeds: 2,
  giant: 1,
  alien: 1,
  consumedOnSuccess: 4,
  consumedOnFailure: 0,
  retryDays: null, // 尚未确认失败后哪次日切可以再次判定
} as const;

// singleDay 只能直接确认单日作物。其余按本次核对过的种子 ID 记录，
// 以后新增的多茬作物需核对首熟天数，不能从 stages 或 rounds 推断。
const twoDaySeeds = new Set([
  30213, 30259, 120006, 120038, 120052, 120066, // 番茄、百香果、甜瓜、土豆、菠萝、卷心菜
  120094, 120108, 120122, 120136, 120150, 120206, // 玉米、草莓、黄瓜、胡萝卜、茄子、蓝莓
]);

const crops = new Map(CROP_CATALOG.map(crop => [crop.seedId, crop]));
const handbook: Readonly<Record<number, (typeof details.crops)[keyof typeof details.crops]>> = details.crops;

export function getPlannerCrop(seedId: number) {
  const crop = crops.get(seedId);
  const entry = handbook[seedId];
  if (!crop || !entry) throw new RangeError(`Unknown crop seed: ${seedId}`);
  if (!crop.singleDay && !twoDaySeeds.has(seedId)) {
    throw new RangeError(`Unknown first harvest interval for seed: ${seedId}`);
  }
  return {
    crop,
    // 使用图鉴稳定的形态键。果实 ID 和 maxFruits 均不表示可移栽亲株数量。
    fruitIds: entry.fruits,
    firstHarvestDays: crop.singleDay ? 1 : 2,
    regrowthDays: null, // 目前没有独立的复熟间隔数据
  } as const;
}

/**
 * 首茬传播种日，后续每茬传实际采摘日。调用方用 petitServerDayKey(ms, server)
 * 取得日切后的日期键，计算线程无须访问账号或客户端时钟。
 */
export function cropHarvestDay(
  seedId: number, startGameDay: string, round = 1, assumedRegrowthDays?: number,
): string | null {
  const profile = getPlannerCrop(seedId);
  if (!Number.isInteger(round) || round < 1 || round > profile.crop.rounds) {
    throw new RangeError('Invalid harvest round');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startGameDay) || shiftDay(startGameDay, 0) !== startGameDay) {
    throw new RangeError('Invalid game day');
  }
  const days = round === 1 ? profile.firstHarvestDays : profile.regrowthDays ?? assumedRegrowthDays;
  if (days === undefined) return null;
  if (!Number.isSafeInteger(days) || days < 1) throw new RangeError('Invalid harvest interval');
  const harvest = shiftDay(startGameDay, days);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(harvest)) throw new RangeError('Harvest date out of range');
  return harvest;
}
