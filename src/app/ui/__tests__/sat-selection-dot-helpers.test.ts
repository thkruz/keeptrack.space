import { SatSelection } from '@app/app/ui/sat-selection';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { DotEditLog } from '@app/engine/rendering/dot-edits';
import { DotStatus } from '@app/engine/rendering/dots-shaders-base';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

const ARRAY_BUFFER = 34962;

describe('SatSelection dot colour helpers', () => {
  let manager: SatSelection;
  let gl: { ARRAY_BUFFER: number; bindBuffer: ReturnType<typeof vi.fn>; bufferSubData: ReturnType<typeof vi.fn> };
  let colorData: Float32Array;
  let sizeData: Int8Array;
  let edits: DotEditLog;
  const sizeBuffer = { name: 'size' };
  const colorBuffer = { name: 'color' };
  const m = () => manager as any;
  const statics = () => SatSelection as any;

  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    manager = SatSelection.getInstance();
    gl = { ARRAY_BUFFER, bindBuffer: vi.fn(), bufferSubData: vi.fn() };
    colorData = new Float32Array(4 * 5); // five dots
    edits = new DotEditLog();
    sizeData = new Int8Array(5).fill(DotStatus.Selected);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ edits, sizeData, buffers: { size: sizeBuffer, color: colorBuffer } } as never);
    settingsManager.lastSearchResults = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.lastSearchResults = [];
  });

  describe('writeDotColor_', () => {
    it('writes the RGBA of one dot into the colour data and uploads exactly those 16 bytes', () => {
      statics().writeDotColor_(gl, colorData, 2, [0.1, 0.2, 0.3, 0.4]);

      expect([...edits.colors]).toEqual([[2, [0.1, 0.2, 0.3, 0.4]]]);

      expect(Array.from(colorData.slice(8, 12)).map((n) => Number(n.toFixed(2)))).toEqual([0.1, 0.2, 0.3, 0.4]);
      expect(Array.from(colorData.slice(0, 8)).every((n) => n === 0)).toBe(true);
      expect(Array.from(colorData.slice(12)).every((n) => n === 0)).toBe(true);
      expect(gl.bufferSubData).toHaveBeenCalledTimes(1);
      expect(gl.bufferSubData.mock.calls[0][0]).toBe(ARRAY_BUFFER);
      expect(gl.bufferSubData.mock.calls[0][1]).toBe(2 * 16);
      expect(Array.from(gl.bufferSubData.mock.calls[0][2] as Float32Array)).toEqual(Array.from(new Float32Array([0.1, 0.2, 0.3, 0.4])));
    });
  });

  describe('restoreDotStatus_', () => {
    it('restores a searched dot to Searched and uploads the single byte', () => {
      settingsManager.lastSearchResults = [3];
      statics().restoreDotStatus_(gl, 3);

      expect(sizeData[3]).toBe(DotStatus.Searched);
      expect(gl.bindBuffer).toHaveBeenCalledWith(ARRAY_BUFFER, sizeBuffer);
      expect(gl.bufferSubData.mock.calls[0][1]).toBe(3);
      expect(Array.from(gl.bufferSubData.mock.calls[0][2] as Int8Array)).toEqual([DotStatus.Searched]);
    });

    it('restores a dot outside the search results to None and leaves the other dots alone', () => {
      settingsManager.lastSearchResults = [1];
      statics().restoreDotStatus_(gl, 3);

      expect(sizeData[3]).toBe(DotStatus.None);
      expect(sizeData[1]).toBe(DotStatus.Selected);
      expect(Array.from(gl.bufferSubData.mock.calls[0][2] as Int8Array)).toEqual([DotStatus.None]);
    });
  });

  describe('highlightSelectedDot_', () => {
    it('does nothing for the "no selection" index', () => {
      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ colorData } as never);
      sizeData.fill(DotStatus.None);

      m().highlightSelectedDot_(gl, -1);

      expect(gl.bufferSubData).not.toHaveBeenCalled();
      expect(gl.bindBuffer).not.toHaveBeenCalled();
      expect(Array.from(sizeData)).toEqual([0, 0, 0, 0, 0]);
    });

    it('paints the selected colour into the colour buffer and marks the dot Selected in the size buffer', () => {
      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ colorData } as never);
      sizeData.fill(DotStatus.None);
      settingsManager.selectedColor = [1, 0, 0.5, 1] as never;

      m().highlightSelectedDot_(gl, 4);

      expect(gl.bindBuffer).toHaveBeenNthCalledWith(1, ARRAY_BUFFER, colorBuffer);
      expect(gl.bufferSubData.mock.calls[0][1]).toBe(4 * 16);
      expect(Array.from(gl.bufferSubData.mock.calls[0][2] as Float32Array)).toEqual([1, 0, 0.5, 1]);
      expect(gl.bindBuffer).toHaveBeenNthCalledWith(2, ARRAY_BUFFER, sizeBuffer);
      expect(gl.bufferSubData.mock.calls[1][1]).toBe(4);
      expect(Array.from(gl.bufferSubData.mock.calls[1][2] as Int8Array)).toEqual([DotStatus.Selected]);
      expect(sizeData[4]).toBe(DotStatus.Selected);
      expect(sizeData[3]).toBe(DotStatus.None);
    });

    it('throws a RangeError naming the valid range when the index is past the colour buffer', () => {
      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ colorData } as never);

      expect(() => m().highlightSelectedDot_(gl, 5)).toThrow(new RangeError('bufferSubData: Index out of bounds. Provided index: 5, valid range: 0 to 4'));
      expect(gl.bufferSubData).not.toHaveBeenCalled();
    });
  });

  describe('restoreLastSelectedDot_', () => {
    const update = vi.fn();
    const sat = { id: 2 };

    const wire = (lastId: number, objects: Record<number, unknown> = { 2: sat }) => {
      m().lastSelectedSat_ = lastId;
      update.mockReset().mockReturnValue({ color: [0.5, 0.25, 0.75, 1] });
      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({
        colorData,
        currentColorSchemeUpdate: update,
        currentColorScheme: { update },
        colorSchemeInstances: {},
      } as never);
      vi.spyOn(ServiceLocator.getCatalogManager(), 'getObject').mockImplementation(((id: number) => objects[id] ?? null) as never);
    };

    it('does nothing when no satellite was previously selected', () => {
      wire(-1);
      m().restoreLastSelectedDot_(gl);

      expect(gl.bufferSubData).not.toHaveBeenCalled();
      expect(update).not.toHaveBeenCalled();
    });

    it('puts the previous dot back to its scheme colour and restores its size status', () => {
      wire(2);
      m().restoreLastSelectedDot_(gl);

      expect(update).toHaveBeenCalledWith(sat);
      expect(Array.from(colorData.slice(8, 12))).toEqual([0.5, 0.25, 0.75, 1]);
      expect(sizeData[2]).toBe(DotStatus.None);
      expect(gl.bufferSubData).toHaveBeenCalledTimes(2);
    });

    it('skips a stale id that is past the end of the colour buffer', () => {
      wire(9, { 9: sat });
      m().restoreLastSelectedDot_(gl);

      expect(gl.bufferSubData).not.toHaveBeenCalled();
      expect(sizeData[2]).toBe(DotStatus.Selected);
    });

    it('skips an id that no longer resolves to an object', () => {
      wire(2, {});
      m().restoreLastSelectedDot_(gl);

      expect(gl.bufferSubData).not.toHaveBeenCalled();
    });
  });
});
