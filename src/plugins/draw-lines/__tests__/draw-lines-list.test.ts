import { lineManagerInstance } from '@app/engine/rendering/line-manager';
import { DrawLinesPlugin } from '@app/plugins/draw-lines/draw-lines';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Priv = {
  t_: (key: string) => string;
  lineTypeLabel_: (kind: string, detail?: string) => string;
  groupLines_: () => { kind: string; detail?: string; label: string; count: number }[];
  refreshActiveList_: () => void;
  scheduleListRefresh_: () => void;
  isListRefreshPending_: boolean;
};

const fakeLine = (kind: string, detail?: string) => ({ getDescription: () => ({ kind, detail }) });

describe('DrawLinesPlugin active-lines list', () => {
  let plugin: DrawLinesPlugin;
  let p: Priv;

  beforeEach(() => {
    setupStandardEnvironment();
    plugin = new DrawLinesPlugin();
    p = plugin as unknown as Priv;
    plugin.isMenuButtonActive = true;
    vi.spyOn(p, 't_').mockImplementation((key: string) => (key === 'lineTypes.unknown' ? '' : `T(${key})`));
    lineManagerInstance.lines = [];
    document.body.innerHTML = '<div id="draw-lines-active-list"><span>stale</span></div>';
  });

  afterEach(() => {
    lineManagerInstance.lines = [];
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lineTypeLabel_ appends a non-empty detail, falls back to the generic label', () => {
    expect(p.lineTypeLabel_('grid')).toBe('T(lineTypes.grid)');
    expect(p.lineTypeLabel_('grid', '')).toBe('T(lineTypes.grid)');
    expect(p.lineTypeLabel_('grid', 'x')).toBe('T(lineTypes.grid): x');
    expect(p.lineTypeLabel_('unknown', 'y')).toBe('T(lineTypes.generic): y');
  });

  it('groupLines_ merges lines with the same kind and detail', () => {
    lineManagerInstance.lines = [fakeLine('grid', 'x'), fakeLine('grid', 'x'), fakeLine('grid', 'z'), fakeLine('sat')] as never;

    expect(p.groupLines_()).toEqual([
      { kind: 'grid', detail: 'x', label: 'T(lineTypes.grid): x', count: 2 },
      { kind: 'grid', detail: 'z', label: 'T(lineTypes.grid): z', count: 1 },
      { kind: 'sat', detail: undefined, label: 'T(lineTypes.sat)', count: 1 },
    ]);
  });

  it('refreshActiveList_ shows the empty message when there are no lines', () => {
    p.refreshActiveList_();

    const list = document.getElementById('draw-lines-active-list') as HTMLElement;

    expect(list.children).toHaveLength(1);
    expect(list.querySelector('.draw-lines-empty')?.textContent).toBe('T(emptyList)');
  });

  it('refreshActiveList_ renders one row per group with a count and a working remove button', () => {
    const remove = vi.spyOn(lineManagerInstance, 'removeLinesByKind').mockImplementation(() => undefined);

    lineManagerInstance.lines = [fakeLine('grid', 'x'), fakeLine('grid', 'x'), fakeLine('sat')] as never;
    p.refreshActiveList_();

    const rows = document.querySelectorAll('.draw-lines-row');

    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector('.draw-lines-row-label')?.textContent).toBe('T(lineTypes.grid): x (2)');
    expect(rows[1].querySelector('.draw-lines-row-label')?.textContent).toBe('T(lineTypes.sat)');
    expect(document.querySelector('.draw-lines-empty')).toBeNull();

    (rows[0].querySelector('.draw-lines-remove') as HTMLButtonElement).click();
    expect(remove).toHaveBeenCalledWith('grid', 'x');
  });

  it('refreshActiveList_ does nothing when the list element is absent', () => {
    document.body.innerHTML = '';
    expect(() => p.refreshActiveList_()).not.toThrow();
    expect(document.querySelector('.draw-lines-row')).toBeNull();
  });

  it('scheduleListRefresh_ coalesces calls into one animation frame', () => {
    let frame: FrameRequestCallback | null = null;
    const raf = vi.fn((cb: FrameRequestCallback) => {
      frame = cb;

      return 1;
    });
    const refresh = vi.spyOn(p, 'refreshActiveList_').mockImplementation(() => undefined);

    vi.stubGlobal('requestAnimationFrame', raf);
    p.scheduleListRefresh_();
    expect(p.isListRefreshPending_).toBe(true);
    expect(refresh).not.toHaveBeenCalled();

    // Calls while one is pending add nothing: a network of sensors adds hundreds of lines a second
    p.scheduleListRefresh_();
    p.scheduleListRefresh_();
    expect(raf).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();

    (frame as unknown as FrameRequestCallback)(0);
    expect(p.isListRefreshPending_).toBe(false);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('scheduleListRefresh_ does nothing while the menu is closed', () => {
    const raf = vi.fn();

    vi.stubGlobal('requestAnimationFrame', raf);
    plugin.isMenuButtonActive = false;
    p.scheduleListRefresh_();
    expect(raf).not.toHaveBeenCalled();
    expect(p.isListRefreshPending_).toBe(false);
  });

  it('scheduleListRefresh_ refreshes synchronously without requestAnimationFrame', () => {
    const refresh = vi.spyOn(p, 'refreshActiveList_').mockImplementation(() => undefined);

    vi.stubGlobal('requestAnimationFrame', undefined);
    p.scheduleListRefresh_();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(p.isListRefreshPending_).toBe(false);
  });
});
