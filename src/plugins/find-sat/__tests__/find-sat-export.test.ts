import { buildFindSatExportRows } from '@app/plugins/find-sat/find-sat-export';
import { PayloadStatus, Satellite, SpaceObjectType } from '@ootk/src/main';
import { defaultSat } from '@test/environment/apiMocks';
import { setupStandardEnvironment } from '@test/environment/standard-env';

const makeSat = (id: number, type: SpaceObjectType, status?: PayloadStatus): Satellite => {
  const sat = defaultSat.clone();

  sat.id = id;
  sat.sccNum = `${id}`.padStart(5, '0');
  sat.type = type;
  sat.status = status as PayloadStatus;

  return sat;
};

const statusOf = (sat: Satellite, isDecayed?: (s: Satellite) => boolean): unknown => buildFindSatExportRows([sat], isDecayed)[0].status;

describe('find-sat-export status column', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  const labels: [PayloadStatus, string][] = [
    [PayloadStatus.OPERATIONAL, 'Operational'],
    [PayloadStatus.NONOPERATIONAL, 'Non-Operational'],
    [PayloadStatus.PARTIALLY_OPERATIONAL, 'Partially Operational'],
    [PayloadStatus.EXTENDED_MISSION, 'Extended Mission'],
    [PayloadStatus.BACKUP_STANDBY, 'Backup/Standby'],
    [PayloadStatus.SPARE, 'Spare'],
  ];

  it.each(labels)('maps payload status code %s to its English label', (code, expected) => {
    expect(statusOf(makeSat(5, SpaceObjectType.PAYLOAD, code))).toBe(expected);
  });

  it('reports the DECAYED catalog code as Decayed and any other code as the unknown label', () => {
    expect(statusOf(makeSat(5, SpaceObjectType.PAYLOAD, PayloadStatus.DECAYED))).toBe('Decayed');

    expect(statusOf(makeSat(5, SpaceObjectType.PAYLOAD, PayloadStatus.UNKNOWN))).toBe('Unknown');
    expect(statusOf(makeSat(6, SpaceObjectType.PAYLOAD, undefined))).toBe('Unknown');
  });

  it('leaves the detailed status empty for non-payload objects', () => {
    expect(statusOf(makeSat(5, SpaceObjectType.ROCKET_BODY, PayloadStatus.OPERATIONAL))).toBe('');
  });

  it('reports a payload the predicate marks decayed as Decayed whatever its code says', () => {
    expect(statusOf(makeSat(5, SpaceObjectType.PAYLOAD, PayloadStatus.OPERATIONAL), () => true)).toBe('Decayed');
  });
});
