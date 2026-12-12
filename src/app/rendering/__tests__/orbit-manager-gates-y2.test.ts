/* biome-ignore-all lint/complexity/useLiteralKeys: Tests drive private OrbitManager members. */
import { OrbitManager } from '@app/app/rendering/orbit-manager';
import { ServiceLocator } from '@app/engine/core/service-locator';
import { SelectSatManager } from '@app/plugins/select-sat-manager/select-sat-manager';
import { setupStandardEnvironment } from '@test/environment/standard-env';
import { vi } from 'vitest';

describe('OrbitManager gates y2', () => {
  let om: OrbitManager;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const o = () => om as any;

  beforeEach(() => {
    setupStandardEnvironment([SelectSatManager]);
    om = new OrbitManager();
  });

  afterEach(() => vi.restoreAllMocks());

  describe('reRequestActiveOrbits_', () => {
    it('requests nothing when no orbit is active', () => {
      const update = vi.spyOn(om, 'updateOrbitBuffer').mockImplementation(() => undefined);

      o().reRequestActiveOrbits_();

      expect(update).not.toHaveBeenCalled();
    });

    it('requests select, secondary, hover and in-view orbits', () => {
      const update = vi.spyOn(om, 'updateOrbitBuffer').mockImplementation(() => undefined);

      o().currentSelectId_ = 1;
      o().secondarySelectId_ = 2;
      o().currentHoverId_ = 3;
      o().currentInView_ = [7, 8];

      o().reRequestActiveOrbits_();

      expect(update.mock.calls.map((c) => c[0])).toEqual([1, 2, 3, 7, 8]);
    });

    it('does not request the hover orbit twice when it is already selected', () => {
      const update = vi.spyOn(om, 'updateOrbitBuffer').mockImplementation(() => undefined);

      o().currentSelectId_ = 1;
      o().currentHoverId_ = 1;

      o().reRequestActiveOrbits_();

      expect(update.mock.calls.map((c) => c[0])).toEqual([1]);

      update.mockClear();
      o().currentSelectId_ = -1;
      o().secondarySelectId_ = 4;
      o().currentHoverId_ = 4;

      o().reRequestActiveOrbits_();

      expect(update.mock.calls.map((c) => c[0])).toEqual([4]);
    });
  });

  describe('drawHoverObjectOrbit_', () => {
    const setup = (hoverId: number, isStatic: boolean, colorData: Float32Array) => {
      const setColorUniforms = vi.fn();
      const write = vi.spyOn(om as never, 'writePathToGpu_' as never).mockImplementation(() => undefined as never);

      o().lineManagerInstance_ = { setColorUniforms };
      vi.spyOn(ServiceLocator, 'getCatalogManager').mockReturnValue({ getObject: vi.fn(() => ({ isStatic: () => isStatic })) } as never);

      return {
        setColorUniforms,
        write,
        run: () => o().drawHoverObjectOrbit_({ getHoverId: () => hoverId }, { colorData }),
      };
    };

    beforeEach(() => {
      settingsManager.isMobileModeEnabled = false;
      o().currentSelectId_ = 5;
    });

    it('draws the hover orbit in the hover color', () => {
      const { setColorUniforms, write, run } = setup(2, false, new Float32Array(16));

      run();

      expect(setColorUniforms).toHaveBeenCalledWith(settingsManager.orbitHoverColor);
      expect(write).toHaveBeenCalledWith(2);
    });

    it('draws nothing on mobile', () => {
      settingsManager.isMobileModeEnabled = true;
      const { write, run } = setup(2, false, new Float32Array(16));

      run();

      expect(write).not.toHaveBeenCalled();
    });

    it('skips no hover, the selected object and static objects', () => {
      const none = setup(-1, false, new Float32Array(16));

      none.run();
      const selected = setup(5, false, new Float32Array(16));

      selected.run();
      const stat = setup(2, true, new Float32Array(16));

      stat.run();

      expect(none.write).not.toHaveBeenCalled();
      expect(selected.write).not.toHaveBeenCalled();
      expect(stat.write).not.toHaveBeenCalled();
    });

    it('skips an object whose color data is missing', () => {
      const { setColorUniforms, write, run } = setup(3, false, new Float32Array(8));

      run();

      expect(setColorUniforms).not.toHaveBeenCalled();
      expect(write).not.toHaveBeenCalled();
    });
  });
});
