import { ServiceLocator } from '@app/engine/core/service-locator';
import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { ShortTermFences } from '@app/plugins/short-term-fences/short-term-fences';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { websiteInit } from '@test/generic-tests';
import { vi } from 'vitest';

describe('ShortTermFences active list click', () => {
  let stf: ShortTermFences;
  let sensorManager: { stfSensors: { objName: string }[]; removeStf: ReturnType<typeof vi.fn> };
  let refresh: ReturnType<typeof vi.spyOn>;
  const fenceA = { objName: 'fence-a' };
  const fenceB = { objName: 'fence-b' };

  const clickOn = (target: HTMLElement): void => {
    const list = document.getElementById('stf-active-list') as HTMLElement;

    list.replaceChildren(target.parentElement ?? target);
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  };
  const rowButton = (id: string): HTMLElement => {
    const row = document.createElement('div');
    const button = document.createElement('button');

    button.className = 'remove-fence';
    button.dataset.id = id;
    row.appendChild(button);

    return button;
  };

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager, SatInfoBox]);
    stf = new ShortTermFences();
    websiteInit(stf);
    sensorManager = { stfSensors: [fenceA, fenceB], removeStf: vi.fn() };
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue(sensorManager as never);
    refresh = vi.spyOn(stf as never, 'refreshActiveFences_' as never).mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  it('ignores clicks that are not on a remove button', () => {
    const row = document.createElement('div');
    const span = document.createElement('span');

    row.appendChild(span);
    clickOn(span);

    expect(sensorManager.removeStf).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('removes the fence named by the clicked row and refreshes the list', () => {
    clickOn(rowButton('fence-b'));

    expect(sensorManager.removeStf).toHaveBeenCalledTimes(1);
    expect(sensorManager.removeStf).toHaveBeenCalledWith(fenceB);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('removes nothing when no fence matches the row id', () => {
    clickOn(rowButton('missing'));

    expect(sensorManager.removeStf).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });
});
