import { ServiceLocator } from '@app/engine/core/service-locator';
import { getCurrentTearr, setCurrentTearr } from '@keeptrack/plugin-api';
import { setupStandardEnvironment } from '@keeptrack/plugin-api/testing';
import { Degrees, Kilometers } from '@ootk/src/main';
import { vi } from 'vitest';

describe('current TEARR readout', () => {
  beforeEach(() => {
    setupStandardEnvironment();
  });

  const tearr = () => ({ objName: 'M1', time: '2026-01-01T00:00:00.000Z', az: 10 as Degrees, el: 20 as Degrees, rng: 900 as Kilometers, inView: true });

  it('setCurrentTearr publishes the readout that getCurrentTearr and the sensor manager show', () => {
    const value = tearr();

    expect(setCurrentTearr(value)).toBe(true);
    expect(getCurrentTearr()).toEqual(value);
    expect(ServiceLocator.getSensorManager().currentTEARR).toEqual(value);
  });

  it('setCurrentTearr stores a copy, so later edits by the caller do not leak in', () => {
    const value = tearr();

    setCurrentTearr(value);
    value.az = 99 as Degrees;
    expect(getCurrentTearr()?.az).toBe(10);
  });

  it('getCurrentTearr returns a frozen copy', () => {
    setCurrentTearr(tearr());
    const view = getCurrentTearr()!;

    expect(Object.isFrozen(view)).toBe(true);
    expect(ServiceLocator.getSensorManager().currentTEARR).not.toBe(view);
  });

  it('setCurrentTearr validates its argument', () => {
    expect(() => setCurrentTearr(null as never)).toThrow(TypeError);
    expect(() => setCurrentTearr({ ...tearr(), time: 5 } as never)).toThrow(TypeError);
    expect(() => setCurrentTearr({ ...tearr(), az: 'x' } as never)).toThrow(TypeError);
  });

  it('without a sensor manager the command returns false and the view returns null', () => {
    vi.spyOn(ServiceLocator, 'getSensorManager').mockReturnValue(null as never);
    expect(setCurrentTearr(tearr())).toBe(false);
    expect(getCurrentTearr()).toBeNull();
  });
});
