import { ServiceLocator } from '@app/engine/core/service-locator';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { glyphIndexOf, MAX_EXTRA_LABEL_CHARS, SatLabelManager } from '../sat-label-manager';

const MAX_LABELS = 4;
const MAX_INSTANCES = MAX_LABELS * 8;
const EXTRA_TOTAL = 128 * 32;

type Internals = {
  isReady_: boolean;
  maxInstances_: number;
  extraStart_: number;
  instanceCount_: number;
  extraCount_: number;
  extraGlyphCounts_: number[];
  labeledSatIds_: number[];
  labelGlyphCounts_: number[];
  satPositionData_: Float32Array;
  glyphIndexData_: Float32Array;
  charOffsetData_: Float32Array;
  tintData_: Float32Array;
};

const makeManager = (ready = true) => {
  const mgr = new SatLabelManager();
  const i = mgr as unknown as Internals;

  i.isReady_ = ready;
  i.maxInstances_ = MAX_INSTANCES;
  i.extraStart_ = MAX_INSTANCES;
  const total = MAX_INSTANCES + EXTRA_TOTAL;

  i.satPositionData_ = new Float32Array(total * 3);
  i.glyphIndexData_ = new Float32Array(total);
  i.charOffsetData_ = new Float32Array(total);
  i.tintData_ = new Float32Array(total * 3);

  return { mgr, i };
};

const setPositions = (positionData: Float32Array | null | undefined, cruncherGmst = 0) => {
  vi.spyOn(ServiceLocator, 'getDotsManager').mockReturnValue({ positionData, cruncherGmst } as never);
};

describe('SatLabelManager.updateLabels', () => {
  beforeEach(() => {
    setPositions(new Float32Array([0, 0, 0, 1, 2, 3, 4, 5, 6]));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing before init', () => {
    const { mgr, i } = makeManager(false);

    mgr.updateLabels([1], ['25544']);

    expect(i.instanceCount_).toBe(0);
    expect(i.labeledSatIds_).toEqual([]);
  });

  it('zeroes the instance count when the position data is gone', () => {
    const { mgr, i } = makeManager();

    mgr.updateLabels([1], ['25544']);
    expect(i.instanceCount_).toBe(5);

    setPositions(null);
    mgr.updateLabels([1], ['25544']);

    expect(i.instanceCount_).toBe(0);
    expect(i.labeledSatIds_).toEqual([]);
    expect(i.labelGlyphCounts_).toEqual([]);
  });

  it('writes one glyph quad per drawable character with the satellite position', () => {
    const { mgr, i } = makeManager();

    mgr.updateLabels([1, 2], ['J7', 'C']);

    expect(i.instanceCount_).toBe(3);
    expect(i.labeledSatIds_).toEqual([1, 2]);
    expect(i.labelGlyphCounts_).toEqual([2, 1]);
    expect([...i.glyphIndexData_.slice(0, 3)]).toEqual([glyphIndexOf('J'), 7, glyphIndexOf('C')]);
    expect([...i.charOffsetData_.slice(0, 3)]).toEqual([0, 1, 0]);
    expect([...i.satPositionData_.slice(0, 9)]).toEqual([1, 2, 3, 1, 2, 3, 4, 5, 6]);
  });

  it('skips unknown characters but keeps the character index of the rest', () => {
    const { mgr, i } = makeManager();

    mgr.updateLabels([1], ['~5']);

    expect(i.labelGlyphCounts_).toEqual([1]);
    expect(i.glyphIndexData_[0]).toBe(5);
    expect(i.charOffsetData_[0]).toBe(1);
  });

  it('skips satellites that are outside the position buffer', () => {
    const { mgr, i } = makeManager();

    mgr.updateLabels([99, 1], ['12', '34']);

    expect(i.labeledSatIds_).toEqual([1]);
    expect(i.instanceCount_).toBe(2);
  });

  it('stops at the instance capacity', () => {
    const { mgr, i } = makeManager();

    i.maxInstances_ = 3;
    mgr.updateLabels([1, 2], ['1234', '5678']);

    expect(i.instanceCount_).toBe(3);
    expect(i.labeledSatIds_).toEqual([1]);
  });
});

describe('SatLabelManager.updatePositions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('does nothing before init', () => {
    const { mgr, i } = makeManager(false);

    setPositions(new Float32Array(9));
    i.instanceCount_ = 2;
    mgr.updatePositions();

    expect(i.instanceCount_).toBe(2);
  });

  it('returns early without reading positions when nothing is labeled', () => {
    const { mgr } = makeManager();
    const spy = vi.spyOn(ServiceLocator, 'getDotsManager');

    mgr.updatePositions();

    expect(spy).not.toHaveBeenCalled();
  });

  it('stops drawing stale positions when the position data disappears', () => {
    const { mgr, i } = makeManager();

    setPositions(new Float32Array([0, 0, 0, 1, 2, 3]));
    mgr.updateLabels([1], ['12']);
    setPositions(undefined);
    mgr.updatePositions();

    expect(i.instanceCount_).toBe(0);
  });

  it('re-copies the moved satellite positions into every glyph of its label', () => {
    const { mgr, i } = makeManager();

    setPositions(new Float32Array([0, 0, 0, 1, 2, 3, 4, 5, 6]));
    mgr.updateLabels([1, 2], ['12', '3']);
    setPositions(new Float32Array([0, 0, 0, 10, 20, 30, 40, 50, 60]));
    mgr.updatePositions();

    expect([...i.satPositionData_.slice(0, 9)]).toEqual([10, 20, 30, 10, 20, 30, 40, 50, 60]);
  });

  it('keeps the glyph offsets aligned when a labeled satellite fell off the buffer', () => {
    const { mgr, i } = makeManager();

    setPositions(new Float32Array([0, 0, 0, 1, 2, 3, 4, 5, 6]));
    mgr.updateLabels([2, 1], ['12', '3']);
    // catalog shrank: id 2 is now out of range, id 1 is still valid
    setPositions(new Float32Array([0, 0, 0, 7, 8, 9]));
    mgr.updatePositions();

    // first label's two glyphs are left untouched, the second label is rewritten at offset 2
    expect([...i.satPositionData_.slice(0, 6)]).toEqual([4, 5, 6, 4, 5, 6]);
    expect([...i.satPositionData_.slice(6, 9)]).toEqual([7, 8, 9]);
  });
});

describe('SatLabelManager extra labels (rebuildExtras_)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('records the specs but lays out no glyphs before init', () => {
    const { mgr, i } = makeManager(false);

    mgr.setHostLabels([{ key: 'host:1', text: 'AB', satId: 1 }]);

    expect(mgr.extraLabels).toHaveLength(1);
    expect(i.extraGlyphCounts_).toEqual([]);
    expect(mgr.extraGlyphCount).toBe(0);
  });

  it('lays out glyph indices, offsets and tint, skipping spaces', () => {
    const { mgr, i } = makeManager();

    mgr.setHostLabels([
      { key: 'host:1', text: 'A B', satId: 1, color: [0.1, 0.2, 0.3] },
      { key: 'host:2', text: 'Z', satId: 2 },
    ]);

    const s = MAX_INSTANCES;

    expect(i.extraGlyphCounts_).toEqual([2, 1]);
    expect(mgr.extraGlyphCount).toBe(3);
    expect(i.glyphIndexData_[s]).toBe(glyphIndexOf('A'));
    expect(i.glyphIndexData_[s + 1]).toBe(glyphIndexOf('B'));
    expect(i.charOffsetData_[s + 1]).toBe(2);
    expect(i.tintData_[s * 3 + 1]).toBeCloseTo(0.2);
    // default tint is white
    expect([...i.tintData_.slice((s + 2) * 3, (s + 2) * 3 + 3)]).toEqual([1, 1, 1]);
  });

  it('fills the glyph region to its capacity', () => {
    const { mgr } = makeManager();
    const specs = Array.from({ length: 128 }, (_, n) => ({ key: `k${n}`, text: 'X'.repeat(MAX_EXTRA_LABEL_CHARS), satId: n }));

    mgr.setHostLabels(specs);
    expect(mgr.extraGlyphCount).toBe(128 * MAX_EXTRA_LABEL_CHARS);
  });
});
