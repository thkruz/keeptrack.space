import { SatInfoBoxSensor } from '@app/plugins/sat-info-box-sensor/sat-info-box-sensor';
import { setupStandardEnvironment } from '@test/environment/standard-env';

describe('SatInfoBoxSensor plugin API (used through getPlugin by other plugins)', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  it('addReasonProvider registers a provider and its Disposable removes it again', () => {
    const plugin = new SatInfoBoxSensor();
    const providers = (SatInfoBoxSensor as unknown as { reasonProviders_: unknown[] }).reasonProviders_;
    const provider = () => [];
    const before = providers.length;

    const handle = plugin.addReasonProvider(provider);

    expect(providers).toContain(provider);
    handle.dispose();
    expect(providers).not.toContain(provider);
    expect(providers.length).toBe(before);
  });

  it('addReasonProvider rejects a value that is not a function', () => {
    expect(() => new SatInfoBoxSensor().addReasonProvider('x' as never)).toThrow(TypeError);
  });
});
