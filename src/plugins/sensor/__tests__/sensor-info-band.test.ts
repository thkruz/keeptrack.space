import { DetailedSensor } from '@app/engine/sensors/DetailedSensor';
import { SensorInfoPlugin } from '@app/plugins/sensor/sensor-info-plugin';
import { SpaceObjectType } from '@ootk/src/main';
import { defaultSensor } from '@test/environment/apiMocks';

// writeBand_ / writeBeamwidth_ are private statics - reach them through a cast.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const S = SensorInfoPlugin as any;

const mountRows = () => {
  document.body.innerHTML = '<div id="band-row"><span id="band"></span></div><div id="bw-row"><span id="bw"></span></div>';

  return {
    band: document.getElementById('band') as HTMLElement,
    bw: document.getElementById('bw') as HTMLElement,
    bandRow: document.getElementById('band-row') as HTMLElement,
    bwRow: document.getElementById('bw-row') as HTMLElement,
  };
};

const sensorLike = (over: Partial<DetailedSensor>): DetailedSensor => Object.assign(Object.create(defaultSensor), over) as DetailedSensor;

describe('SensorInfoPlugin.writeBand_', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('hides the band and beamwidth rows for an optical sensor and leaves their text alone', () => {
    const { band, bw, bandRow, bwRow } = mountRows();

    band.innerHTML = 'keep';
    S.writeBand_(band, bw, sensorLike({ type: SpaceObjectType.OPTICAL }));

    expect(bandRow.style.display).toBe('none');
    expect(bwRow.style.display).toBe('none');
    expect(band.innerHTML).toBe('keep');
  });

  it('hides both rows for an observer', () => {
    const { band, bw, bandRow, bwRow } = mountRows();

    S.writeBand_(band, bw, sensorLike({ type: SpaceObjectType.OBSERVER }));

    expect(bandRow.style.display).toBe('none');
    expect(bwRow.style.display).toBe('none');
  });

  it('shows the frequency band and beamwidth for a radar', () => {
    const { band, bw, bandRow, bwRow } = mountRows();

    S.writeBand_(band, bw, sensorLike({ type: SpaceObjectType.PHASED_ARRAY_RADAR, freqBand: 'UHF', beamwidth: 2.25 as never }));

    expect(bandRow.style.display).toBe('block');
    expect(bwRow.style.display).toBe('block');
    expect(band.innerHTML).toBe('UHF');
    expect(bw.innerHTML).toBe(`${(2.25).toFixed(1)}°`);
  });

  it('falls back to the unknown label for a missing band', () => {
    const { band, bw } = mountRows();

    S.writeBand_(band, bw, sensorLike({ type: SpaceObjectType.PHASED_ARRAY_RADAR, freqBand: '' as never, beamwidth: 1 as never }));

    expect(band.innerHTML).toBe('Unknown');
  });
});

describe('SensorInfoPlugin.writeBeamwidth_', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('writes one decimal and a degree sign', () => {
    const { bw, bwRow } = mountRows();

    S.writeBeamwidth_(bw, sensorLike({ beamwidth: 3 as never }));

    expect(bw.innerHTML).toBe('3.0°');
    expect(bwRow.style.display).toBe('block');
  });

  it('writes the unknown label for a zero beamwidth', () => {
    const { bw } = mountRows();

    S.writeBeamwidth_(bw, sensorLike({ beamwidth: 0 as never }));

    expect(bw.innerHTML).toBe('Unknown');
  });

  it('hides the row for something that is not a DetailedSensor', () => {
    const { bw, bwRow } = mountRows();

    bw.innerHTML = 'keep';
    S.writeBeamwidth_(bw, { beamwidth: 5 });

    expect(bwRow.style.display).toBe('none');
    expect(bw.innerHTML).toBe('keep');
  });
});
