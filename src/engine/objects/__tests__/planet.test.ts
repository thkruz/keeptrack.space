import { ServiceLocator } from '@app/engine/core/service-locator';
import { Planet } from '@app/engine/objects/planet';
import { DotEditLog } from '@app/engine/rendering/dot-edits';
import { vi } from 'vitest';

const makePlanet = (id: number) => {
  const planet = new Planet({ id } as never);

  planet.id = id;

  return planet;
};

describe('Planet.setHoverDotSize', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('updates the CPU array and schedules a Three.js status upload', () => {
    const sizeBuffer = {};
    const dots = { edits: new DotEditLog(), sizeData: new Int8Array(5), buffers: { size: sizeBuffer } };

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots as never);
    makePlanet(3).setHoverDotSize(4);

    expect(dots.sizeData[3]).toBe(4);
    expect(dots.edits.statusVersion).toBe(1);
  });

  it('never writes beyond the status array', () => {
    const dots = { edits: new DotEditLog(), sizeData: new Int8Array(2), buffers: { size: {} } };

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots as never);
    makePlanet(3).setHoverDotSize(4);

    expect(Array.from(dots.sizeData)).toEqual([0, 0]);
  });
});

describe('Planet.setPickable', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing when the color scheme is not registered', () => {
    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(undefined as never);
    expect(() => makePlanet(1).setPickable(true)).not.toThrow();
  });

  it('does nothing when the pickable buffer does not exist yet', () => {
    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ pickableData: null } as never);
    expect(() => makePlanet(1).setPickable(true)).not.toThrow();
  });

  it('marks the Three.js pick flags dirty when pickable', () => {
    const edits = { onStatusChanged: vi.fn() };
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ edits } as never);
    const csm = { pickableData: new Int8Array(4) };

    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(csm as never);
    makePlanet(2).setPickable(true);

    expect(csm.pickableData[2]).toBe(1);
    expect(edits.onStatusChanged).toHaveBeenCalledOnce();
  });

  it('writes 0 when not pickable and leaves a short CPU array alone', () => {
    const csm = { pickableData: new Int8Array(1).fill(1) };

    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(csm as never);
    makePlanet(2).setPickable(false);
    expect(Array.from(csm.pickableData)).toEqual([1]);

    const csm2 = { pickableData: new Int8Array(4).fill(1) };

    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(csm2 as never);
    makePlanet(2).setPickable(false);
    expect(csm2.pickableData[2]).toBe(0);
  });
});
