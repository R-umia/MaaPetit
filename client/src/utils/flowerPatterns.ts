import {
  EXPANDED_SEARCH_SIDE, getMultiRecipeByproductColors, summarizeFlowerLayout,
  type FlowerColorId, type FlowerRecipe, type SolveMultiRecipeParams as Params, type SolveMultiRecipeResult as Layout,
} from './flowerHybrid';

/**
 * 不限空间的构造起点。相隔两格的区块不会配对，也不会争用同一落点。
 * 单配方尝试整阵重排，混种只在原阵外补种。逐色门槛和优劣仍由调用方全盘复核。
 */
export function* flowerPatterns(params: Params, field: Layout, maxSide: number): Generator<Layout> {
  if (params.spaceMode !== 'unbounded' || field.boundaryMode !== 'open_grass' || field.obstacles.some(Boolean)) return;
  const side = Math.min(maxSide, EXPANDED_SEARCH_SIDE);
  if (side < Math.max(2, field.rows, field.cols)) return;
  const targets = new Set(params.recipes.map(r => r.result));
  const stock = summarizeFlowerLayout(params, field.cells);

  function build(recipe: FlowerRecipe, mode: 'blocks' | 'strips' | 'extend'): Layout | undefined {
    const extend = mode === 'extend';
    const budget = extend ? stock : summarizeFlowerLayout(params, []);
    const { parentA, parentB } = recipe;
    const self = parentA === parentB;
    const a = budget.unusedByColor[parentA]!;
    const b = budget.unusedByColor[parentB]!;
    let left = params.quantityMode === 'auto_split' ? budget.totalUnused :
      self ? a : 2 * Math.min(a, b) + Number(a !== b);
    if (left < 2) return;

    // 某亲本自交会串色时，亲本对之间空一列，避免同色相邻。
    const separate = !self && getMultiRecipeByproductColors([recipe], params.recipes[0].id)
      .some(c => !targets.has(c));
    const cells: Layout['cells'] = Array(side * side).fill(null);
    if (extend) field.cells.forEach((cell, i) => {
      if (cell) cells[Math.floor(i / field.cols) * side + i % field.cols] = { ...cell };
    });
    let rows = extend ? field.rows : 2;
    let cols = extend ? field.cols : 2;
    const plant = (row: number, col: number, color: FlowerColorId) => {
      cells[row * side + col] = { family: params.family, color };
      rows = Math.max(rows, row + 1);
      cols = Math.max(cols, col + 1);
      left--;
    };
    const blocks = mode === 'blocks';
    const span = blocks ? Math.min(side, Math.ceil(Math.sqrt(left / 4)) * 4 - 2) : side;
    const strip = (offset: number, length: number, vertical: boolean) => {
      for (let i = 0; i < length && left; i += separate ? 2 : 1) {
        if (blocks && i % 4 >= 2) continue;
        // 奇数余量只能接在已有配对旁，不能单独起一块。
        if (left === 1 && (separate || i === 0 || (blocks && i % 4 === 0))) break;
        const row = vertical ? i : offset;
        const col = vertical ? offset : i;
        plant(row, col, a >= b ? parentA : parentB);
        if (left) plant(row + Number(!vertical), col + Number(vertical), a >= b ? parentB : parentA);
      }
    };
    const before = left;
    for (let r = extend ? field.rows + 2 : 0; r + 1 < side && left >= 2; r += 4) strip(r, span, false);
    if (extend) {
      for (let c = field.cols + 2; c + 1 < side && left >= 2; c += 4) strip(c, field.rows, true);
    }
    if (left === before) return;
    const trimmed = Array.from({ length: rows * cols }, (_, i) => cells[Math.floor(i / cols) * side + i % cols]);
    return {
      rows, cols, cells: trimmed, obstacles: Array(trimmed.length).fill(false), boundaryMode: 'open_grass',
      ...summarizeFlowerLayout(params, trimmed),
    };
  }

  const [first] = params.recipes;
  if (params.recipes.length === 1) {
    if (first.parentA === first.parentB) {
      const blocks = build(first, 'blocks');
      if (blocks) yield blocks;
    }
    const strips = build(first, 'strips');
    if (strips) yield strips;
  }
  if (stock.totalUnused < 2) return;
  // 自交带通常能获得更多配对。同类候选先尝试用户优先的目标。
  const rank = (r: FlowerRecipe) => params.targetRanks?.[r.result] ?? 0;
  const recipes = [...params.recipes].sort((a, b) =>
    Number(b.parentA === b.parentB) - Number(a.parentA === a.parentB) || rank(b) - rank(a));
  for (const recipe of recipes) {
    const added = build(recipe, 'extend');
    if (added) yield added;
  }
}
