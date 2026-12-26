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

  it('writes the CPU array and the GPU byte', () => {
    const sizeBuffer = {};
    const dots = { edits: new DotEditLog(), sizeData: new Int8Array(5), buffers: { size: sizeBuffer } };
    const gl = makeGl();

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots as never);
    makePlanet(3).setHoverDotSize(gl, 4);

    expect(dots.sizeData[3]).toBe(4);
    expect(dots.edits.statusVersion).toBe(1);
    expect(gl.bindBuffer).toHaveBeenCalledWith(gl.ARRAY_BUFFER, sizeBuffer);
    expect(gl.bufferSubData).toHaveBeenCalledWith(gl.ARRAY_BUFFER, 3, new Int8Array([4]));
  });

  it('skips the CPU array when it is too short but still uploads', () => {
    const gl = makeGl();
    const dots = { edits: new DotEditLog(), sizeData: new Int8Array(2), buffers: { size: {} } };

    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue(dots as never);
    makePlanet(3).setHoverDotSize(gl, 4);

    expect(Array.from(dots.sizeData)).toEqual([0, 0]);
    expect(gl.bufferSubData).toHaveBeenCalledTimes(1);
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

    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ pickableBuffer: null } as never);
    makePlanet(1).setPickable(gl, true);
    expect(gl.bindBuffer).not.toHaveBeenCalled();
  });

  it('writes 1 to the CPU array and GPU buffer when pickable', () => {
    const gl = makeGl();
    const pickableBuffer = {};
    const csm = { pickableBuffer, pickableData: new Int8Array(4) };

    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(csm as never);
    makePlanet(2).setPickable(gl, true);

    expect(csm.pickableData[2]).toBe(1);
    expect(gl.bindBuffer).toHaveBeenCalledWith(gl.ARRAY_BUFFER, pickableBuffer);
    expect(gl.bufferSubData).toHaveBeenCalledWith(gl.ARRAY_BUFFER, 2, new Int8Array([1]));
  });

  it('writes 0 when not pickable and leaves a short CPU array alone', () => {
    const gl = makeGl();
    const csm = { pickableBuffer: {}, pickableData: new Int8Array(1).fill(1) };

    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(csm as never);
    makePlanet(2).setPickable(gl, false);
    expect(Array.from(csm.pickableData)).toEqual([1]);
    expect(gl.bufferSubData).toHaveBeenLastCalledWith(gl.ARRAY_BUFFER, 2, new Int8Array([0]));

    const csm2 = { pickableBuffer: {}, pickableData: new Int8Array(4).fill(1) };

    vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue(csm2 as never);
    makePlanet(2).setPickable(gl, false);
    expect(csm2.pickableData[2]).toBe(0);
  });
});
