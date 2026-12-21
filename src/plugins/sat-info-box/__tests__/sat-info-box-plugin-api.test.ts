import { SatInfoBox } from '@app/plugins/sat-info-box/sat-info-box';
import { EL } from '@app/plugins/sat-info-box/sat-info-box-html';
import { setupStandardEnvironment } from '@test/environment/standard-env';

describe('SatInfoBox plugin API (used by the Pro watchlist through getPlugin)', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('getTitleElementIds returns the DOM ids of the title row and the name element', () => {
    expect(new SatInfoBox().getTitleElementIds()).toEqual({ title: EL.TITLE, name: EL.NAME });
  });
});
