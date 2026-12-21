/* eslint-disable dot-notation */
import { PluginRegistry } from '@app/engine/core/plugin-registry';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { EventBus } from '@app/engine/events/event-bus';
import { EventBusEvent } from '@app/engine/events/event-bus-events';
import { compressToGzip } from '@app/engine/utils/compression';
import { getEl } from '@app/engine/utils/get-el';
import { ScenarioManagementPlugin } from '@app/plugins/scenario-management/scenario-management';
import { ScenarioManagementMenu } from '@app/plugins/scenario-management/scenario-management-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

vi.mock('file-saver', () => ({ __esModule: true, default: vi.fn(), saveAs: vi.fn() }));
vi.mock('@app/engine/utils/compression', () => ({
  compressToGzip: vi.fn(() => Promise.resolve(new Uint8Array([1, 2, 3]))),
  decompressFromGzip: vi.fn(() => Promise.resolve('{}')),
}));

// The facade re-exports these from the mocked module; overlay the mock so plugin code importing through
// '@keeptrack/plugin-api' still sees it (test/environment/facade-overlay.ts).
vi.mock('@keeptrack/plugin-api', async (importOriginal) => {
  const { overlayFacade } = await import('@test/environment/facade-overlay');

  return overlayFacade(await importOriginal<object>(), [
    [await import('@app/engine/utils/compression'), { compressToGzip: 'compressToGzip', decompressFromGzip: 'decompressFromGzip' }],
  ]);
});

const PREFIX = 'scenario-management-form';

describe('ScenarioManagementMenu extra coverage', () => {
  let menu: ScenarioManagementMenu;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const p = () => menu as any;

  beforeEach(() => {
    setupStandardEnvironment([ScenarioManagementPlugin]);
    menu = new ScenarioManagementMenu();
    document.body.insertAdjacentHTML(
      'beforeend',
      `<form id="${PREFIX}-form"><input id="${PREFIX}-name" /><input id="${PREFIX}-description" />` +
        `<input id="${PREFIX}-start-date" class="invalid" /><input id="${PREFIX}-end-date" class="valid" />` +
        `<button id="${PREFIX}-clear-bounds"></button><button id="${PREFIX}-save"></button><button id="${PREFIX}-load"></button></form>`
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.getElementById(`${PREFIX}-form`)?.remove();
  });

  it('addHtml seeds the name and description from the core plugin and wires the buttons', () => {
    const core = new ScenarioManagementPlugin();
    const base = Object.getPrototypeOf(ScenarioManagementMenu.prototype);

    // Skip the base-class DOM building, which needs a full UI
    vi.spyOn(base, 'addHtml').mockImplementation(() => undefined);
    vi.spyOn(PluginRegistry, 'getPlugin').mockReturnValue(core);

    menu.addHtml();
    expect((getEl(`${PREFIX}-name`) as HTMLInputElement).value).toBe(core.defaultScenarioName);
    expect((getEl(`${PREFIX}-description`) as HTMLInputElement).value).toBe(core.defaultScenarioDescription);

    const clear = vi.spyOn(p(), 'onClearBounds_').mockImplementation(() => undefined);

    EventBus.getInstance().emit(EventBusEvent.uiManagerFinal);
    getEl(`${PREFIX}-clear-bounds`)!.click();
    expect(clear).toHaveBeenCalled();
  });

  describe('onClearBounds_', () => {
    it('empties both date fields and toasts when the update succeeds', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);
      toast.mockClear();
      const updateScenario = vi.fn(() => true);

      p().corePlugin_ = { updateScenario };
      (getEl(`${PREFIX}-start-date`) as HTMLInputElement).value = '2026-01-01 00:00:00';
      p().onClearBounds_();
      expect((getEl(`${PREFIX}-start-date`) as HTMLInputElement).value).toBe('');
      expect(getEl(`${PREFIX}-start-date`)!.classList.contains('invalid')).toBe(false);
      expect(getEl(`${PREFIX}-end-date`)!.classList.contains('valid')).toBe(false);
      expect(updateScenario).toHaveBeenCalledWith({ startTime: null, endTime: null });
      expect(toast).toHaveBeenCalledTimes(1);
    });

    it('does not toast when the core plugin rejects the update', () => {
      const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);
      toast.mockClear();

      p().corePlugin_ = { updateScenario: vi.fn(() => false) };
      p().onClearBounds_();
      expect(toast).not.toHaveBeenCalled();
    });
  });

  describe('onSave_', () => {
    const setup = (scenario: object) => {
      p().corePlugin_ = { scenario, updateScenario: vi.fn(() => true) };
      (getEl(`${PREFIX}-name`) as HTMLInputElement).value = 'n';
    };
    const lastJson = () => JSON.parse(vi.mocked(compressToGzip).mock.calls.at(-1)![0] as string);

    it('writes the bounds into the saved file when both are set', async () => {
      setup({ name: 'n', description: 'd', startTime: new Date('2026-01-01T00:00:00Z'), endTime: new Date('2026-01-02T00:00:00Z') });
      await p().onSave_({ preventDefault: vi.fn() });
      expect(lastJson().scenario.startTime).toBe('2026-01-01T00:00:00.000Z');
      expect(lastJson().scenario.endTime).toBe('2026-01-02T00:00:00.000Z');
    });

    it('omits missing bounds', async () => {
      setup({ name: 'n', description: 'd', startTime: null, endTime: null });
      await p().onSave_({ preventDefault: vi.fn() });
      expect(lastJson().scenario).toEqual({ name: 'n', description: 'd' });
    });

    it('survives a compression failure', async () => {
      vi.mocked(compressToGzip).mockRejectedValueOnce(new Error('boom'));
      setup({ name: 'n', description: 'd', startTime: null, endTime: null });
      await expect(p().onSave_({ preventDefault: vi.fn() })).resolves.toBeUndefined();
    });
  });
});

describe('ScenarioManagementPlugin simulation-time clamp', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });
  afterEach(() => vi.restoreAllMocks());

  const run = (start: Date | null, end: Date | null, at: Date) => {
    const plugin = new ScenarioManagementPlugin();
    const tm = ServiceLocator.getTimeManager();
    const toast = vi.spyOn(ServiceLocator.getUiManager(), 'toast').mockImplementation(() => undefined);
    toast.mockClear();
    const pause = vi.spyOn(tm, 'changePropRate').mockImplementation(() => undefined);
    const sync = vi.spyOn(tm, 'synchronize').mockImplementation(() => undefined);
    let handler: ((d: Date) => void) | null = null;

    vi.spyOn(EventBus.getInstance(), 'on').mockImplementation(((evt: EventBusEvent, cb: (d: Date) => void) => {
      if (evt === EventBusEvent.calculateSimulationTime) {
        handler = cb;
      }
    }) as never);
    plugin.scenario.startTime = start;
    plugin.scenario.endTime = end;
    plugin.addJs();
    const time = new Date(at);

    handler!(time);

    return { time, toast, pause, sync };
  };

  it('clamps a time before the start and pauses', () => {
    const start = new Date('2026-01-01T00:00:00Z');
    const { time, toast, pause, sync } = run(start, null, new Date('2025-01-01T00:00:00Z'));

    expect(time.getTime()).toBe(start.getTime());
    expect(toast).toHaveBeenCalledTimes(1);
    expect(pause).toHaveBeenCalledWith(0, false);
    expect(sync).toHaveBeenCalled();
  });

  it('clamps a time after the end', () => {
    const end = new Date('2026-01-02T00:00:00Z');
    const { time, toast } = run(null, end, new Date('2027-01-01T00:00:00Z'));

    expect(time.getTime()).toBe(end.getTime());
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it('leaves an in-window time alone', () => {
    const { time, pause } = run(new Date('2026-01-01T00:00:00Z'), new Date('2026-01-03T00:00:00Z'), new Date('2026-01-02T00:00:00Z'));

    expect(time.toISOString()).toBe('2026-01-02T00:00:00.000Z');
    expect(pause).not.toHaveBeenCalled();
  });
});
