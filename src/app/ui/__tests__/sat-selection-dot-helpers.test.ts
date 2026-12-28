import { SatSelection } from '@app/app/ui/sat-selection';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { DotEditLog } from '@app/engine/rendering/dot-edits';
import { DotStatus } from '@app/engine/rendering/dots-shaders-base';
import { TopMenu } from '@app/plugins/top-menu/top-menu';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('SatSelection dot colour helpers', () => {
  let manager: SatSelection;
  let colorData: Float32Array;
  let sizeData: Int8Array;
  let edits: DotEditLog;
  const m = () => manager as any;
  const statics = () => SatSelection as any;

  beforeEach(() => {
    setupStandardEnvironment([TopMenu]);
    manager = SatSelection.getInstance();
    colorData = new Float32Array(4 * 5); // five dots
    edits = new DotEditLog();
    sizeData = new Int8Array(5).fill(DotStatus.Selected);
    vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ edits, sizeData } as never);
    settingsManager.lastSearchResults = [];
  });

  afterEach(() => {
    vi.restoreAllMocks();
    settingsManager.lastSearchResults = [];
  });

  describe('writeDotColor_', () => {
    it('writes the RGBA of one dot into the colour data and uploads exactly those 16 bytes', () => {
      statics().writeDotColor_(colorData, 2, [0.1, 0.2, 0.3, 0.4]);

      expect([...edits.colors]).toEqual([[2, [0.1, 0.2, 0.3, 0.4]]]);

      expect(Array.from(colorData.slice(8, 12)).map((n) => Number(n.toFixed(2)))).toEqual([0.1, 0.2, 0.3, 0.4]);
      expect(Array.from(colorData.slice(0, 8)).every((n) => n === 0)).toBe(true);
      expect(Array.from(colorData.slice(12)).every((n) => n === 0)).toBe(true);
    });
  });

  describe('restoreDotStatus_', () => {
    it('restores a searched dot to Searched and marks the status dirty', () => {
      settingsManager.lastSearchResults = [3];
      statics().restoreDotStatus_(3);

      expect(sizeData[3]).toBe(DotStatus.Searched);
      expect(edits.statusVersion).toBe(1);
      expect(edits.colors.size).toBe(0);
    });

    it('restores a dot outside the search results to None and leaves the other dots alone', () => {
      settingsManager.lastSearchResults = [1];
      statics().restoreDotStatus_(3);

      expect(sizeData[3]).toBe(DotStatus.None);
      expect(sizeData[1]).toBe(DotStatus.Selected);
      expect(edits.statusVersion).toBe(1);
    });
  });

  describe('highlightSelectedDot_', () => {
    it('does nothing for the "no selection" index', () => {
      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ colorData } as never);
      sizeData.fill(DotStatus.None);

      m().highlightSelectedDot_(-1);

      expect(edits.colors.size).toBe(0);
      expect(Array.from(sizeData)).toEqual([0, 0, 0, 0, 0]);
    });

    it('paints the selected colour into the colour buffer and marks the dot Selected in the size buffer', () => {
      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ colorData } as never);
      sizeData.fill(DotStatus.None);
      settingsManager.selectedColor = [1, 0, 0.5, 1] as never;

      m().highlightSelectedDot_(4);

      expect(edits.statusVersion).toBe(1);
      expect(edits.colors.get(4)).toEqual([1, 0, 0.5, 1]);
      expect(sizeData[4]).toBe(DotStatus.Selected);
      expect(sizeData[3]).toBe(DotStatus.None);
    });

    it('throws a RangeError naming the valid range when the index is past the colour buffer', () => {
      vi.spyOn(ServiceLocator, 'getColorSchemeManager').mockReturnValue({ colorData } as never);

      expect(() => m().highlightSelectedDot_(5)).toThrow(new RangeError('Dot index out of bounds. Provided index: 5, valid range: 0 to 4'));
      expect(edits.colors.size).toBe(0);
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
      m().restoreLastSelectedDot_();

      expect(edits.colors.size).toBe(0);
      expect(update).not.toHaveBeenCalled();
    });

    it('puts the previous dot back to its scheme colour and restores its size status', () => {
      wire(2);
      m().restoreLastSelectedDot_();

      expect(update).toHaveBeenCalledWith(sat);
      expect(Array.from(colorData.slice(8, 12))).toEqual([0.5, 0.25, 0.75, 1]);
      expect(sizeData[2]).toBe(DotStatus.None);
      expect(edits.colors.get(2)).toEqual([0.5, 0.25, 0.75, 1]);
      expect(edits.statusVersion).toBe(1);
    });

    it('skips a stale id that is past the end of the colour buffer', () => {
      wire(9, { 9: sat });
      m().restoreLastSelectedDot_();

      expect(edits.colors.size).toBe(0);
      expect(sizeData[2]).toBe(DotStatus.Selected);
    });

    it('skips an id that no longer resolves to an object', () => {
      wire(2, {});
      m().restoreLastSelectedDot_();

      expect(edits.colors.size).toBe(0);
    });
  });
});
