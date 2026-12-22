import { FlowerInsights } from './FlowerInsights';
import { reconcileStockNotes, availableStock } from '@/utils/flowerJournal';
import { Slider } from '@/components/ui/Slider';
import { PageFrame, PageHeader, PageHeaderTabs } from '@/components/ui/PageFrame';
import { useModalFocusTrap } from './ui/Modal';
import { WorkbenchModalShell } from './ui/WorkbenchModalShell';
import { DialogFrame } from './ui/DialogFrame';
import { useFlowerDye } from '@/features/flower-dye';
import { FlowerHandbookDetail } from './handbook/FlowerHandbookDetail';
import { useFlowerScan } from './FlowerPlacementPanel';
import { ColorChip } from './FlowerColorChip';
import {
  HandbookBack, HandbookProgressPill, HandbookSection, WorkbenchNavigationBack, handbookSelected,
} from './handbook/HandbookUI';
import { isShopFlower, withShopFlowers } from '@/utils/handbookFlowers';
import { getFlowerDisplayName } from '@/utils/flowerLabels';
import {
  KNOWN_FLOWER_KEYS, getParentStockUpdate, syncParentDraft, updateFlowerStock, type FlowerInventory,
} from '@/utils/flowerBoard';
import { useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useFlowerOptimization } from './FlowerOptimization';
import { AlbumControls } from './handbook/AlbumControls';
import clsx from 'clsx';
import { BarChart3, BookOpen, Flower2, Grid3X3, Info, X } from 'lucide-react';
import {
  buildBreedingTree, estimateYieldDistribution, flowerKey, trialRecipe, getWaterBonusPct, type FlowerColorId,
  type FlowerFamilyId, type FlowerRecipe,
} from '@/utils/flowerHybrid';
import { FlowerCatalog, totalCatalogColors, useCatalogFilters } from './flowerWorkbench/FlowerCatalog';
import { BreedingTreeView } from './flowerWorkbench/RecipeItems';
import { useFlowerInventory } from './flowerWorkbench/useFlowerInventory';
import { loadInitialFlowerPlan, useFlowerPlan } from './flowerWorkbench/useFlowerPlan';
import type { StockControls } from './flowerWorkbench/SimulatorControls';
import { useGardenView } from './flowerWorkbench/useGardenView';
import { SimulatorPanel } from './flowerWorkbench/SimulatorPanel';

type WorkbenchTab = 'recipes' | 'simulator' | 'dye';
type FlowerTarget = { family: FlowerFamilyId; color: FlowerColorId };

interface FlowerWorkbenchModalProps {
  open: boolean;
  onClose: () => void;
  navigationBack?: () => void;
  variant?: 'modal' | 'page';
  backBanner?: ReactNode;
  initialTarget?: (FlowerTarget & { openDetail?: boolean }) | null;
  jumpSeq?: number;
  onJumpToNeighbor?: (id: string) => void;
  onJumpToStarsea?: (id: string) => void;
  /** Opens the aggregator's shop channel with this search (a 格连商店 seed). */
  onSearchAggregator?: (query: string) => void;
}

export function FlowerWorkbenchModal({
  open,
  onClose,
  navigationBack,
  variant = 'modal',
  backBanner,
  initialTarget = null,
  jumpSeq,
  onJumpToNeighbor,
  onJumpToStarsea,
  onSearchAggregator,
}: FlowerWorkbenchModalProps) {
  const { t } = useTranslation();
  const isPage = variant === 'page';
  const [initial] = useState(loadInitialFlowerPlan);
  const [tab, setTab] = useState<WorkbenchTab>(initial.showSimulator ? 'simulator' : 'recipes');
  const openTab = (next: WorkbenchTab) => {
    setDetail(null);
    setTab(next);
  };
  const filters = useCatalogFilters();
  const dialog = useRef<HTMLDivElement>(null);
  // Details can belong to a different family than the current recipe search.
  const [detail, setDetail] = useState<FlowerTarget | null>(initialTarget?.openDetail ? initialTarget : null);
  const dye = useFlowerDye({
    active: open && tab === 'dye',
    onOpen: () => openTab('dye'),
    onDetail: (family, color) => setDetail({ family, color }),
  });
  const lastAppliedJumpSeqRef = useRef<number>(0);
  const initializedModalRef = useRef(false);

  useEffect(() => {
    if (!open) return;
    if (isPage && jumpSeq !== undefined) {
      if (jumpSeq === 0 || jumpSeq === lastAppliedJumpSeqRef.current) return;
      lastAppliedJumpSeqRef.current = jumpSeq;
    } else if (!isPage) {
      if (initializedModalRef.current) return;
      initializedModalRef.current = true;
    }
    if (initialTarget && KNOWN_FLOWER_KEYS.has(flowerKey(initialTarget.family, initialTarget.color))) {
      filters.resetForTarget(initialTarget.family, initialTarget.color);
      openTab('recipes');
      if (initialTarget.openDetail) setDetail(initialTarget);
    } else if (!isPage) {
      setDetail(null);
    }
  }, [open, isPage, jumpSeq, initialTarget]);

  useModalFocusTrap({
    active: open && !isPage,
    containerRef: dialog,
    onEscape: detail ? () => setDetail(null) : navigationBack ?? onClose,
  });

  const {
    owned, setOwned, toggleOwned, setFamilyOwnedAll, inventory, setInventory, ledger, setLedger, available,
    saveFailed, inventorySaveFailed, ledgerFailed,
  } = useFlowerInventory(open);
  const planModel = useFlowerPlan(initial, open, tab === 'simulator', available);
  const {
    simFamily, parentColors, colorCounts, updatePlan, reSolve, inputs, solveParams, spaceMode,
    manualCells, chooseRecipe, planSaveFailed, maxCountSaveFailed, plan, setPlan, activeRecipe,
    targetColors,
  } = planModel;
  const changeInventory = (next: FlowerInventory, keepLayout = false, nextLedger = reconcileStockNotes(ledger, inventory, next, false)) => {
    if (nextLedger !== ledger) setLedger(nextLedger);
    setInventory(next);
    // 和试算用的一样把商店花当无限：扫描改了商店花的手头数量，也不该冲掉试算里手填的值
    const previousAvailable = withShopFlowers(availableStock(inventory, ledger));
    const nextAvailable = withShopFlowers(availableStock(next, nextLedger));
    const { affectsPlan, remaining } = syncParentDraft(simFamily, parentColors, colorCounts, previousAvailable, nextAvailable);
    if (affectsPlan) (keepLayout ? updatePlan : reSolve)({ quantityMode: 'fixed_pair', colorCounts: remaining });
    else if (remaining !== colorCounts) updatePlan({ colorCounts: remaining });
  };
  useFlowerScan(open, inventory, next => changeInventory(next, true));

  const { pending, exceedsStockLimit } = useMemo(
    () => {
      const edited = { ...inputs.editedCounts };
      for (const color of Object.keys(edited) as FlowerColorId[]) {
        // 商店花的试算数量不写回手头数量
        if (isShopFlower(simFamily, color)) delete edited[color];
        else edited[color] = edited[color]! + (ledger[flowerKey(simFamily, color)]?.reserve ?? 0);
      }
      return getParentStockUpdate(inventory, simFamily, edited);
    },
    [inventory, simFamily, inputs.editedCounts, ledger],
  );

  const saveParentCounts = () => {
    if (!pending) return;
    setInventory(pending);
    updatePlan({ colorCounts: {} });
  };

  const solver = useFlowerOptimization(solveParams, spaceMode === 'custom' && manualCells !== null, open);
  const garden = useGardenView({
    open, plan, setPlan, activeRecipe, targetColors,
    solvedLayout: solver.layout, displayedParams: solver.params, computing: solver.computing,
  });
  const { displayRows, displayCols, displayCells, displayObstacles, displayBoundary, evaluation } = garden;
  const { computing } = solver;
  const { restoreGarden, baseRatePct, guestWaterCount, npcWaterCount } = planModel;
  const yieldInput = useMemo(() => ({
    rows: displayRows,
    cols: displayCols,
    cells: displayCells,
    obstacles: displayObstacles,
    boundaryMode: displayBoundary,
    trialRoute: trialRecipe(activeRecipe?.id)?.id,
    targetFamily: activeRecipe?.family,
    targetColors,
    baseRate: baseRatePct / 100,
    guestWaterCount,
    npcWaterCount,
  }), [displayRows, displayCols, displayCells, displayObstacles, displayBoundary,
    activeRecipe, targetColors, baseRatePct, guestWaterCount, npcWaterCount]);
  const deferredYieldInput = useDeferredValue(yieldInput);

  const yieldEstimate = useMemo(
    () =>
      estimateYieldDistribution(
        deferredYieldInput.rows,
        deferredYieldInput.cols,
        deferredYieldInput.cells,
        {
          obstacles: deferredYieldInput.obstacles,
          boundaryMode: deferredYieldInput.boundaryMode,
          trialRoute: deferredYieldInput.trialRoute,
          targetFamily: deferredYieldInput.targetFamily,
          targetColors: deferredYieldInput.targetColors,
          baseRate: deferredYieldInput.baseRate,
          guestWaterCount: deferredYieldInput.guestWaterCount,
          npcWaterCount: deferredYieldInput.npcWaterCount,
        },
      ),
    [deferredYieldInput],
  );

  const handleSimulateRecipe = (recipe: FlowerRecipe) => {
    chooseRecipe(recipe, true);
    openTab('simulator');
  };

  /** 卡片上改手头数量；填了大于 0 的数，这朵花一定收集过 */
  const setStock = (family: FlowerFamilyId, color: FlowerColorId, count: number) => {
    const next = updateFlowerStock(inventory, family, color, count);
    if (next !== inventory) changeInventory(next);
    if (count > 0) {
      const key = flowerKey(family, color);
      setOwned((prev) => (prev.has(key) ? prev : new Set(prev).add(key)));
    }
  };

  if (!open) return null;

  const stockControls: StockControls = {
    inventory, available, ledger, ledgerFailed, pending, exceedsStockLimit, saveParentCounts,
    editStock: (notes, stock) => changeInventory(stock, false, notes),
    editInventory: () => {
      filters.handleSelectFamily(simFamily);
      openTab('recipes');
    },
  };

  const detailContent = detail && (
    <>
      <FlowerHandbookDetail
        family={detail.family} color={detail.color}
        renderHairDye={dye.renderHairDye}
        owned={owned.has(flowerKey(detail.family, detail.color))}
        onToggle={() => toggleOwned(detail.family, detail.color)}
        onFlower={color => setDetail({ family: detail.family, color })}
        onSimulate={handleSimulateRecipe}
        onNeighbor={onJumpToNeighbor} onStarsea={onJumpToStarsea}
      />
      <HandbookSection title={t('flowerWorkbench.breedingTreeTitle')}>
        <BreedingTreeView node={buildBreedingTree(detail.family, detail.color)}
          owned={owned} onSimulateRecipe={handleSimulateRecipe} />
      </HandbookSection>
    </>
  );

  const flowerTabs = [
    {
      id: 'recipes',
      label: t('flowerWorkbench.tabRecipes'),
      badge: `${owned.size}/${totalCatalogColors}`,
      icon: BookOpen,
    },
    { id: 'simulator', label: t('flowerWorkbench.tabSimulator'), icon: Grid3X3 },
    dye.tab,
  ] as const;

  const workbenchContent = (
    <>
      {isPage ? (
        <PageHeader
          title={t('redesign.nav.flower')}
          backBanner={backBanner}
          navigation={
            <PageHeaderTabs
              overflowLabel={t('common.more')}
              ariaLabel={t('flowerWorkbench.title')}
              activeId={tab}
              items={flowerTabs.map((item) => ({
                id: item.id,
                content: item.label,
              }))}
              layoutKey={flowerTabs.map((item) => item.label).join('|')}
              onSelect={openTab}
            />
          }
          context={
            <HandbookProgressPill
              label={t('handbook.flowerColorPill', '花色收集')}
              current={owned.size}
              total={totalCatalogColors}
            />
          }
          actions={<AlbumControls />}
        />
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border bg-bg-secondary px-6 py-4">
          <div className="flex items-center gap-3.5 min-w-0">
            {navigationBack && <WorkbenchNavigationBack onBack={navigationBack} />}
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent/15 text-accent shrink-0 border border-accent/25">
              <Flower2 className="h-6 w-6" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-bold tracking-tight text-text-primary">
                {t('flowerWorkbench.title')}
              </h2>
              <p className="mt-0.5 text-xs text-text-secondary truncate">
                {t('flowerWorkbench.subtitle')}
              </p>
            </div>
          </div>

          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-border/80 bg-bg-tertiary/70 p-1">
              {flowerTabs.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => openTab(item.id)}
                    className={clsx(
                      'inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-all',
                      active
                        ? handbookSelected
                        : 'text-text-secondary hover:bg-bg-hover hover:text-text-primary',
                    )}
                  >
                    <Icon className="h-4 w-4" />
                    <span>{item.label}</span>
                    {'badge' in item && (
                      <span
                        className={clsx(
                          'rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
                          active
                            ? 'bg-[var(--mp-selected-bg)] text-text-primary'
                            : 'bg-bg-primary text-text-secondary',
                        )}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-transparent p-2 text-text-secondary hover:border-border hover:bg-bg-hover hover:text-text-primary transition-colors"
              aria-label={t('flowerWorkbench.closeAria')}
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}
      {(saveFailed || inventorySaveFailed || maxCountSaveFailed || planSaveFailed || solver.saveFailed) && (
        <p role="alert" className="shrink-0 border-b border-warning/30 bg-warning/10 px-6 py-2 text-sm text-text-primary">
          {inventorySaveFailed || planSaveFailed || maxCountSaveFailed || solver.saveFailed
            ? t('flowerWorkbench.planSaveFailed') : t('common.workbenchSaveFailed')}
        </p>
      )}

      {/* 主体滚动区 */}
      <div key={tab} className={clsx(isPage ? 'grow shrink-0' : 'flex-1 min-h-0 overflow-y-auto', 'px-[var(--mp-page-gutter,24px)] py-5 space-y-5')}>
        {tab === 'dye' && <div hidden={!isPage && !!detail}>{dye.panel}</div>}
        {!isPage && detail ? <div key={flowerKey(detail.family, detail.color)} className="space-y-4">
          <HandbookBack onBack={() => setDetail(null)} />
          {detailContent}
        </div> : <>

          {tab === 'recipes' && (
            <FlowerCatalog
              filters={filters} owned={owned} setOwned={setOwned} inventory={inventory} available={available}
              toggleOwned={toggleOwned} setStock={setStock} setFamilyOwnedAll={setFamilyOwnedAll}
              clearInventory={() => changeInventory({}, false, reconcileStockNotes(ledger, inventory, {}, true))}
              onSearchAggregator={onSearchAggregator} onDetail={setDetail} onSimulate={handleSimulateRecipe}
            />
          )}

          {tab === 'simulator' && (
            <SimulatorPanel model={planModel} solver={solver} stock={stockControls} garden={garden}>
              <>
                {/* 4 联核心统计 */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div className="mp-surface px-3.5 py-3">
                    <p className="text-xs font-medium text-text-secondary">
                      {t('flowerWorkbench.targetJudgments')}
                    </p>
                    <p className="mt-1 text-2xl font-bold text-text-primary tabular-nums">
                      {evaluation.targetJudgments}
                    </p>
                  </div>
                  <div className="mp-surface px-3.5 py-3">
                    <p className="text-xs font-medium text-text-secondary">
                      {t('flowerWorkbench.byproductJudgments')}
                    </p>
                    <p
                      className={clsx(
                        'mt-1 w-fit rounded px-1 text-2xl font-bold tabular-nums text-text-primary',
                        evaluation.byproductJudgments > 0 ? 'bg-warning/15' : 'bg-success/15',
                      )}
                    >
                      {evaluation.byproductJudgments}
                    </p>
                  </div>
                  <div className="mp-surface px-3.5 py-3">
                    <p className="text-xs font-medium text-text-secondary">
                      {t('flowerWorkbench.plantedAndSlots')}
                    </p>
                    <p className="mt-1 text-2xl font-bold text-text-primary tabular-nums">
                      {evaluation.plantedCount}{' '}
                      <span className="text-sm font-medium text-text-secondary">
                        / {evaluation.activeSpawnSlots}
                      </span>
                    </p>
                  </div>
                  <div className="mp-surface px-3.5 py-3">
                    <p className="text-xs font-medium text-text-secondary">
                      {t('flowerWorkbench.blockedCount')}
                    </p>
                    <p
                      className={clsx(
                        'mt-1 w-fit rounded px-1 text-2xl font-bold tabular-nums text-text-primary',
                        evaluation.blockedCount > 0 ? 'bg-error/15' : 'bg-success/15',
                      )}
                    >
                      {evaluation.blockedCount}
                    </p>
                  </div>
                </div>

                {/* 次日产出期望与概率分布估算卡片 */}
                <div className="mp-surface p-4 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <BarChart3 className="h-4.5 w-4.5 text-accent" />
                      <h3 className="text-sm font-semibold text-text-primary">
                        {t('flowerWorkbench.probPanelTitle')}
                      </h3>
                    </div>
                    <span className="rounded-lg bg-accent/12 px-2.5 py-1 text-xs font-semibold text-text-primary tabular-nums">
                      {t('flowerWorkbench.effectiveRateLabel')}：
                      {(yieldEstimate.effectiveRate * 100).toFixed(1)}%
                    </span>
                  </div>

                  {/* 出苗规则与产量估算说明 */}
                  <div className="flex items-start gap-2 px-3 py-2 text-xs text-text-secondary leading-relaxed">
                    <Info className="h-4 w-4 mt-0.5 shrink-0 text-accent" />
                    <span>{t('flowerWorkbench.probDisclaimer')}</span>
                  </div>

                  {/* 浇水加成选择 + 单次基础成功率参考滑块 */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-text-secondary">
                          {t('flowerWorkbench.friendWater')}
                        </span>
                        <span className="font-semibold text-text-primary tabular-nums">
                          +{getWaterBonusPct('guest', guestWaterCount)}%
                        </span>
                      </div>
                      <div className="grid grid-cols-5 gap-1">
                        {[0, 1, 2, 3, 4].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => updatePlan({ guestWaterCount: n })}
                            className={clsx(
                              'rounded-lg border py-1 text-xs font-semibold tabular-nums transition-colors',
                              guestWaterCount === n
                                ? handbookSelected
                                : 'border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover',
                            )}
                          >
                            {n === 0 ? '0' : t('flowerWorkbench.waterCount', { count: n })}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-text-secondary">
                          {t('flowerWorkbench.npcWater')}
                        </span>
                        <span className="font-semibold text-text-primary tabular-nums">
                          +{getWaterBonusPct('npc', npcWaterCount)}%
                        </span>
                      </div>
                      <div className="grid grid-cols-5 gap-1">
                        {[0, 1, 2, 3, 4].map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => updatePlan({ npcWaterCount: n })}
                            className={clsx(
                              'rounded-lg border py-1 text-xs font-semibold tabular-nums transition-colors',
                              npcWaterCount === n
                                ? handbookSelected
                                : 'border-border bg-bg-secondary text-text-secondary hover:bg-bg-hover',
                            )}
                          >
                            {n === 0 ? '0' : t('flowerWorkbench.waterCount', { count: n })}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-text-secondary">
                        {t('flowerWorkbench.baseRateLabel')}
                      </span>
                      <span className="font-mono font-semibold text-text-primary tabular-nums">
                        {baseRatePct}%
                      </span>
                    </div>
                    <Slider
                      label={t('flowerWorkbench.baseRateLabel')}
                      min={2}
                      max={25}
                      step={1}
                      percent
                      value={baseRatePct}
                      onChange={next => updatePlan({ baseRatePct: next })}
                      className="w-full"
                    />
                  </div>

                  {/* 期望 / 不空军率 / 撞格损耗 */}
                  <div className="grid grid-cols-3 gap-2.5">
                    <div className="px-3 py-2.5">
                      <p className="text-caption font-medium text-text-secondary">
                        {t('flowerWorkbench.expectedDailyYield')}
                      </p>
                      <p className="mt-0.5 text-lg font-bold text-text-primary tabular-nums">
                        {t('flowerWorkbench.expectedUnit', {
                          value: yieldEstimate.expectedTargetYield.toFixed(2),
                        })}
                      </p>
                    </div>
                    <div className="px-3 py-2.5">
                      <p className="text-caption font-medium text-text-secondary">
                        {t('flowerWorkbench.atLeastOneProb')}
                      </p>
                      <p className="mt-0.5 text-lg font-bold text-text-primary tabular-nums">
                        {(yieldEstimate.atLeastOneProb * 100).toFixed(1)}%
                      </p>
                    </div>
                    <div className="px-3 py-2.5">
                      <p className="text-caption font-medium text-text-secondary">
                        {t('flowerWorkbench.collisionLossLabel')}
                      </p>
                      <p
                        className={clsx(
                          'mt-0.5 w-fit rounded px-1 text-lg font-bold tabular-nums text-text-primary',
                          yieldEstimate.collisionLoss >= 0.15 && 'bg-warning/15',
                        )}
                      >
                        {t('flowerWorkbench.collisionLossValue', {
                          value: yieldEstimate.collisionLoss.toFixed(2),
                        })}
                      </p>
                    </div>
                  </div>

                  {/* 多目标各花色预计日产细分（多色混种模式下展示） */}
                  {yieldEstimate.perTargetYields.length > 1 && (
                    <div className="space-y-1.5">
                      <p className="text-xs font-semibold text-text-secondary">
                        {t('flowerWorkbench.perTargetYieldTitle')}
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {yieldEstimate.perTargetYields.map((item) => (
                          <div
                            key={flowerKey(item.family, item.color)}
                            className="inline-flex items-center gap-1.5 rounded-xl border border-accent/35 bg-accent/8 px-2.5 py-1 text-xs"
                          >
                            <ColorChip family={item.family} color={item.color} size="sm" />
                            <span className="font-mono font-bold text-text-primary tabular-nums">
                              {t('flowerWorkbench.expectedUnit', {
                                value: item.expectedYield.toFixed(2),
                              })}
                            </span>
                            <span className="text-caption text-text-secondary tabular-nums">
                              ({t('flowerWorkbench.judgmentsCount', { count: item.judgments })})
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 概率分布柱状图 */}
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-text-secondary">
                        {t('flowerWorkbench.distributionChartTitle')}
                      </p>
                      <span
                        className="rounded-md bg-bg-tertiary px-2 py-0.5 text-micro font-medium text-text-secondary tabular-nums"
                        data-mp-tooltip={
                          yieldEstimate.estimationMethod === 'exact'
                            ? t('flowerWorkbench.estimationMethodExactHint')
                            : t('flowerWorkbench.estimationMethodSampledHint', {
                                count: yieldEstimate.sampleCount ?? 4096,
                              })
                        }
                      >
                        {yieldEstimate.estimationMethod === 'exact'
                          ? t('flowerWorkbench.estimationMethodExact')
                          : t('flowerWorkbench.estimationMethodSampled', {
                              count: yieldEstimate.sampleCount ?? 4096,
                            })}
                      </span>
                    </div>
                    <div className="space-y-1.5">
                      {yieldEstimate.distribution.map((bin) => {
                        const pct = Math.max(0, Math.min(100, bin.prob * 100));
                        return (
                          <div key={bin.label} className="flex items-center gap-2.5 text-xs">
                            <span className="w-12 shrink-0 text-right font-medium text-text-secondary tabular-nums">
                              {t('flowerWorkbench.distributionBinLabel', { label: bin.label })}
                            </span>
                            <div className="h-3.5 flex-1 overflow-hidden rounded-md bg-bg-tertiary">
                              <div
                                className={clsx(
                                  'h-full rounded-md transition-all duration-200',
                                  bin.count === 0 ? 'bg-text-muted/45' : 'bg-accent',
                                )}
                                style={{ width: `${Math.max(pct > 0.2 ? 1.5 : 0, pct)}%` }}
                              />
                            </div>
                            <span className="w-12 shrink-0 font-mono font-semibold text-text-primary tabular-nums">
                              {pct.toFixed(1)}%
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 可触发杂交产出明细 */}
                {evaluation.outcomeCounts.length > 0 && (
                  <div className="mp-surface p-4 space-y-3">
                    <h3 className="text-sm font-semibold text-text-primary">
                      {t('flowerWorkbench.outcomesTitle')}
                    </h3>
                    <div className="flex flex-wrap gap-2">
                      {evaluation.outcomeCounts.map((item) => (
                        <div
                          key={flowerKey(item.family, item.color)}
                          className={clsx(
                            'inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs',
                            item.isTarget
                              ? 'border-accent/45 bg-accent/10'
                              : 'border-warning/40 bg-warning/10',
                          )}
                        >
                          <ColorChip family={item.family} color={item.color} size="sm" showFamily />
                          <span
                            className={clsx(
                              'rounded px-1.5 py-0.5 text-micro font-semibold',
                              item.isTarget
                                ? handbookSelected
                                : 'bg-warning/20 text-text-primary',
                            )}
                          >
                            {item.isTarget
                              ? t('flowerWorkbench.targetTag')
                              : t('flowerWorkbench.byproductTag')}
                          </span>
                          <span className="font-mono font-bold text-text-primary tabular-nums">
                            {t('flowerWorkbench.judgmentsCount', { count: item.judgments })}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <fieldset className="min-w-0 space-y-3" disabled={deferredYieldInput !== yieldInput || computing}><FlowerInsights
                  input={deferredYieldInput} estimate={yieldEstimate} available={available}
                  restore={restoreGarden} /></fieldset>
              </>
            </SimulatorPanel>
          )}
          </>}
      </div>
      {isPage && detail && (
        <DialogFrame
          open
          onClose={() => setDetail(null)}
          title={getFlowerDisplayName(detail.family, detail.color)}
          width={780}
          closeLabel={t('common.close')}
          bodyClassName="space-y-4"
        >
          {detailContent}
        </DialogFrame>
      )}
    </>
  );

  if (isPage) {
    return (
      <PageFrame scrollKey={tab}>
        {workbenchContent}
      </PageFrame>
    );
  }

  return (
    <WorkbenchModalShell
      title={t('flowerWorkbench.title')}
      onClose={onClose}
      dialogRef={dialog}
    >
      {workbenchContent}
    </WorkbenchModalShell>
  );
}
