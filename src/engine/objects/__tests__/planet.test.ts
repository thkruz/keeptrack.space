import { ServiceLocator } from '@app/engine/core/service-locator';
import { Planet } from '@app/engine/objects/planet';
import { DotEditLog } from '@app/engine/rendering/dot-edits';
import { vi } from 'vitest';

const makeGl = () => {
  const gl = {
    ARRAY_BUFFER: 34962,
    bindBuffer: vi.fn(),
    bufferSubData: vi.fn(),
  };

  return gl as typeof gl & WebGL2RenderingContext;
};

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
    const gl = makeGl();

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots as never);
    makePlanet(3).setHoverDotSize(gl, 4);

    expect(dots.sizeData[3]).toBe(4);
    expect(dots.edits.statusVersion).toBe(1);
    expect(gl.bufferSubData).not.toHaveBeenCalled();
  });

  it('never writes beyond the status array', () => {
    const gl = makeGl();
    const dots = { edits: new DotEditLog(), sizeData: new Int8Array(2), buffers: { size: {} } };

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots as never);
    makePlanet(3).setHoverDotSize(gl, 4);

    expect(Array.from(dots.sizeData)).toEqual([0, 0]);
    expect(gl.bufferSubData).not.toHaveBeenCalled();
  });
});

describe('Planet.setPickable', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing when the color scheme is not registered', () => {
    const gl = makeGl();

    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(undefined as never);
    makePlanet(1).setPickable(gl, true);
    expect(gl.bufferSubData).not.toHaveBeenCalled();
  });

  it('does nothing when the pickable buffer does not exist yet', () => {
    const gl = makeGl();

    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ pickableData: null } as never);
    makePlanet(1).setPickable(gl, true);
    expect(gl.bindBuffer).not.toHaveBeenCalled();
  });

  it('marks the Three.js pick flags dirty when pickable', () => {
    const gl = makeGl();
    const edits = { onStatusChanged: vi.fn() };
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ edits } as never);
    const csm = { pickableData: new Int8Array(4) };

    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(csm as never);
    makePlanet(2).setPickable(gl, true);

    expect(csm.pickableData[2]).toBe(1);
    expect(edits.onStatusChanged).toHaveBeenCalledOnce();
    expect(gl.bufferSubData).not.toHaveBeenCalled();
  });

  it('writes 0 when not pickable and leaves a short CPU array alone', () => {
    const gl = makeGl();
    const csm = { pickableData: new Int8Array(1).fill(1) };

    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(csm as never);
    makePlanet(2).setPickable(gl, false);
    expect(Array.from(csm.pickableData)).toEqual([1]);
    expect(gl.bufferSubData).not.toHaveBeenCalled();

    const csm2 = { pickableData: new Int8Array(4).fill(1) };

    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(csm2 as never);
    makePlanet(2).setPickable(gl, false);
    expect(csm2.pickableData[2]).toBe(0);
  });
});
