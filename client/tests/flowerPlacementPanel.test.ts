import { act, createElement } from 'react';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FlowerPlacementPanel } from '@/components/FlowerPlacementPanel';
import { FlowerWorkbenchModal } from '@/components/FlowerWorkbenchModal';
import i18n from '@/i18n';
import { FLOWER_INVENTORY_KEY } from '@/utils/flowerBoard';
import { getFlowerIconName } from '@/utils/flowerHybrid';
import { getColorName, getFlowerDisplayName } from '@/utils/flowerLabels';
import { defaultFlowerPlan, FLOWER_PLAN_KEY } from '@/utils/flowerPlan';
import { makeWorkbenchDom, WorkbenchElement, WorkbenchEvent } from './stubs/workbenchDom';

const host = vi.hoisted(() => ({
  run: vi.fn<typeof import('@/services/workbenchTask').runWorkbenchTask>(),
  invoke: vi.fn(),
}));
vi.mock('@/services/workbenchTask', () => ({ runWorkbenchTask: host.run }));
vi.mock(import('@tauri-apps/api/core'), async original => ({ ...await original(), invoke: host.invoke }));
vi.mock('@/components/FlowerBreedingChart', () => ({ FlowerBreedingChart: () => null }));

let root: Root;
let dom: ReturnType<typeof makeWorkbenchDom>;

beforeEach(async () => {
  host.run.mockReset();
  host.invoke.mockReset();
  dom = makeWorkbenchDom();
  Object.assign(dom.document.defaultView, { __TAURI__: {}, setTimeout, clearTimeout });
  vi.stubGlobal('navigator', { platform: 'Win32', userAgent: '' });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('document', dom.document);
  vi.stubGlobal('window', dom.document.defaultView);
  vi.stubGlobal('HTMLElement', WorkbenchElement);
  vi.stubGlobal('requestAnimationFrame', dom.scheduleFrame);
  vi.stubGlobal('cancelAnimationFrame', dom.cancelFrame);
  const { createRoot } = await import('react-dom/client');
  root = createRoot(dom.document.body.appendChild(dom.document.createElement('div')) as unknown as HTMLElement);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const button = (key: string) => dom.document.body.elements('button')
  .find(el => el.textContent.trim() === i18n.t(`flowerWorkbench.${key}`));
const flower = { family: 'winter_adonis', color: 'cream' } as const;

function panel(rows = 3, cols = 3, blocked = false) {
  const cells = Array(rows * cols).fill(null);
  cells[1] = cells[2] = flower;
  const obstacles = Array(rows * cols).fill(false);
  obstacles[1] = true;
  obstacles[2] = blocked;
  act(() => root.render(createElement(FlowerPlacementPanel, {
    rows, cols, cells, obstacles, computing: false, reserve: { 奶黄冰凌花: 2 },
  })));
}

it.each(['web', 'linux'])('disables scanning and placement on %s', platform => {
  if (platform === 'web') Reflect.deleteProperty(window, '__TAURI__');
  else vi.stubGlobal('navigator', { platform: 'Linux', userAgent: '' });
  panel();
  expect(button('placement.check')!.matches(':disabled')).toBe(true);
  expect(button('placement.start')!.matches(':disabled')).toBe(true);
});

it('requires a non-obstacle flower and at most 15 cells per side without blocking scans', () => {
  panel(15, 15);
  expect(button('placement.start')!.matches(':disabled')).toBe(false);
  for (const [rows, cols] of [[3, 16], [16, 3]]) {
    panel(rows, cols);
    expect(button('placement.start')!.matches(':disabled')).toBe(true);
    expect(button('placement.check')!.matches(':disabled')).toBe(false);
    expect(dom.document.body.textContent).toContain(i18n.t('flowerWorkbench.placement.sizeLimit', { rows, cols, limit: 15 }));
  }
  panel(3, 3, true);
  expect(button('placement.start')!.matches(':disabled')).toBe(true);
});

it('blocks an unverified route, but allows a solved ordinary route with unsaved parent counts', async () => {
  // Use the real quick fallback to exercise both routes without a worker.
  vi.useFakeTimers();
  vi.stubGlobal('Worker', undefined);
  const family = 'winter_adonis';
  const plan = { ...defaultFlowerPlan(), simFamily: family, activeTargets: ['frostwhite'] };
  const stock = { 'winter_adonis:white': 2, 'winter_adonis:sky_blue': 2, 'winter_adonis:cream': 2 };
  const values = new Map([[FLOWER_PLAN_KEY, JSON.stringify({ plan, showSimulator: true })],
    [FLOWER_INVENTORY_KEY, JSON.stringify(stock)]]);
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem: values.set.bind(values) });
  await act(async () => root.render(createElement(FlowerWorkbenchModal, { open: true, onClose: vi.fn(), variant: 'page' })));
  const solve = () => act(() => { vi.advanceTimersByTime(75); });
  const blocked = () => button('placement.start')!.matches(':disabled');
  solve();
  expect(blocked()).toBe(false);
  const label = i18n.t('flowerWorkbench.parentCountLabel', { name: getColorName(family, 'white') });
  const count = dom.document.body.elements('input').find(el => el.getAttribute('aria-label') === label)!;
  act(() => count.input('3'));
  expect(blocked()).toBe(true);
  solve();
  expect(button('restoreInventory')).toBeDefined();
  expect(blocked()).toBe(false);

  const candidate = dom.document.body.elements('button')
    .find(el => el.textContent.endsWith(i18n.t('flowerWorkbench.trialOnly')))!;
  act(() => candidate.click());
  solve();
  // Only the candidate uses cream. Check that a planted layout has actually loaded.
  expect(dom.document.body.elements('button').some(el =>
    el.getAttribute('aria-label')?.includes(getFlowerDisplayName(family, 'cream')))).toBe(true);
  expect(blocked()).toBe(true);
  expect(button('placement.check')!.matches(':disabled')).toBe(false);
});

it('submits the visible grid with reserves and keeps a scan from starting during placement', async () => {
  host.run.mockImplementationOnce(({ signal }) => new Promise<void>(done => {
    signal.addEventListener('abort', () => done());
  }));
  panel();
  const scan = button('placement.check')!;
  act(() => { button('placement.start')!.click(); scan.click(); });
  expect(host.run).toHaveBeenCalledOnce();
  const { params, signal } = host.run.mock.calls[0][0];
  expect(params).toEqual({
    mode: 'place', rows: 3, cols: 3, track: true, resume: false, restart: false, reserve: { 奶黄冰凌花: 2 },
    cells: [null, null, '奶黄冰凌花', null, null, null, null, null, null],
    obstacles: [false, true, false, false, false, false, false, false, false],
  });
  expect(button('placement.check')).toBeUndefined();
  await act(async () => button('placement.stop')!.click());
  expect(signal.aborted).toBe(true);
  expect(button('placement.check')!.matches(':disabled')).toBe(false);
});

it.each(['dye', 'hidden'])('merges a delayed scan once into the latest inventory (%s)', async path => {
  const values = new Map([[FLOWER_INVENTORY_KEY, JSON.stringify({ 'winter_adonis:orange': 3 })]]);
  const setItem = vi.fn((key: string, value: string) => { values.set(key, value); });
  vi.stubGlobal('localStorage', { getItem: (key: string) => values.get(key) ?? null, setItem });
  let finish!: () => void;
  host.run.mockImplementationOnce(async ({ params, onSuccess }) => {
    await new Promise<void>(done => { finish = done; });
    host.invoke.mockResolvedValueOnce(JSON.stringify({
      id: params.scan_id, counts: { [getFlowerIconName('winter_adonis', 'orange')]: 8 },
    }));
    await onSuccess!();
  });
  const render = (open: boolean) => act(async () => {
    root.render(createElement(FlowerWorkbenchModal, { open, onClose: vi.fn(), variant: 'page' }));
  });
  await render(true);
  act(() => button('placement.check')!.click());
  const card = dom.document.body.elements('article').find(el => el.getAttribute('data-flower-card') === 'mauve')!;
  act(() => card.elements('button').find(el => el.getAttribute('data-flower-stock') !== null)!.click());
  const input = card.elements('input').find(el => el.getAttribute('data-flower-stock-input') !== null)!;
  act(() => { input.input('7'); input.dispatchEvent(new WorkbenchEvent('keydown', 'Enter')); });
  if (path === 'hidden') await render(false);
  else act(() => button('dye.title')!.click());
  expect(button('placement.stop')).toBeUndefined();
  setItem.mockClear();
  await act(async () => finish());
  if (path === 'hidden') {
    expect(setItem).not.toHaveBeenCalled();
    await render(true);
  }
  expect(JSON.parse(values.get(FLOWER_INVENTORY_KEY)!)).toEqual({ 'winter_adonis:orange': 8, 'moon_rose:mauve': 7 });
  act(() => button('tabRecipes')!.click());
  expect(host.invoke).toHaveBeenCalledWith('read_local_file', { filename: 'config/flower_scan.json' });
  expect(setItem.mock.calls.filter(([key]) => key === FLOWER_INVENTORY_KEY)).toHaveLength(1);
});

it.each(['stop', 'stale'])('ignores a scan that no longer belongs to the active task (%s)', async reason => {
  const setItem = vi.fn();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem });
  let finish!: () => void;
  host.run.mockImplementationOnce(async ({ params, onSuccess }) => {
    await new Promise<void>(done => { finish = done; });
    host.invoke.mockResolvedValueOnce(JSON.stringify({
      id: reason === 'stale' ? 'old-id' : params.scan_id,
      counts: { [getFlowerIconName('winter_adonis', 'orange')]: 8 },
    }));
    if (reason === 'stale') await expect(onSuccess!()).rejects.toThrow(i18n.t('flowerWorkbench.placement.noResult'));
    else await onSuccess!();
  });
  await act(async () => root.render(createElement(FlowerWorkbenchModal, { open: true, onClose: vi.fn(), variant: 'page' })));
  act(() => button('placement.check')!.click());
  if (reason === 'stop') act(() => button('placement.stop')!.click());
  await act(async () => finish());
  expect(host.invoke).toHaveBeenCalledOnce();
  expect(setItem.mock.calls.some(([key]) => key === FLOWER_INVENTORY_KEY)).toBe(false);
});
