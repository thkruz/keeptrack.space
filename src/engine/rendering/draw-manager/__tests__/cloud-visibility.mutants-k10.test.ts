import { CloudFadeState } from '../cloud-visibility';

/*
 * smoothstep(0, 1, w) at w = 0.5 is 0.5; the Earth-locked altitude fade at 1,800 km is smoothstep(900, 2700, 1800) = 0.5.
 * The fade is earthFade + (1 - earthFade) * w, i.e. a blend that can never exceed 1.
 */
describe('CloudFadeState blend', () => {
  it('stays at 1 while satellite-locked, whatever the altitude', () => {
    const state = new CloudFadeState();

    expect(state.update(0, 1800, true, true)).toBeCloseTo(1, 12);
    expect(state.update(1000, 1800, true, true)).toBeCloseTo(1, 12);
    expect(state.update(2000, 0, true, true)).toBeCloseTo(1, 12);
  });

  it('halfway through the 0.5 s ease from Earth lock to satellite lock gives 0.75 at 1,800 km', () => {
    const state = new CloudFadeState();

    expect(state.update(0, 1800, false, true)).toBeCloseTo(0.5, 12);
    // lock weight 0 -> 0.5 after 250 ms: smoothstep 0.5, so 0.5 + 0.5 * 0.5
    expect(state.update(250, 1800, true, true)).toBeCloseTo(0.75, 12);
  });

  it('eases back down symmetrically and does not overshoot the target', () => {
    const state = new CloudFadeState();

    state.update(0, 1800, true, true);
    expect(state.update(250, 1800, false, true)).toBeCloseTo(0.75, 12);
    expect(state.update(5000, 1800, false, true)).toBeCloseTo(0.5, 12);
    expect(state.update(5250, 1800, true, true)).toBeCloseTo(0.75, 12);
    expect(state.update(9000, 1800, true, true)).toBeCloseTo(1, 12);
  });

  it('returns 1 when the Earth is not the centre body', () => {
    expect(new CloudFadeState().update(0, 100, false, false)).toBe(1);
  });
});
