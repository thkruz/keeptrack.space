export interface SceneryTemporalSettings {
  /** Share of the canvas size, per side, that the scenery is drawn at. 1 is full size. */
  renderScale: number;
}

export interface SceneryExposureSettings {
  /** Linear brightness that maps to no change. */
  key: number;
  /** 0 ignores the measured brightness, 1 corrects it fully. */
  strength: number;
  /** Limits of the correction, in stops. */
  minEv: number;
  maxEv: number;
  /** Share of the way per second toward a darker and toward a brighter picture. */
  dimRate: number;
  brightenRate: number;
}

export interface SceneryFocusSettings {
  /** Focus distance as a multiple of the automatic one (the selected satellite, else the middle of the picture). */
  distance: number;
  /** Largest blur radius as a share of the picture height. */
  radius: number;
}

const METER_STEP = 8;
/** Sizes of the metering steps, ending at one that the last step can read texel by texel. */
export const planMeter = (width: number, height: number): Array<{ width: number; height: number }> => {
  const out: Array<{ width: number; height: number }> = [];
  let [w, h] = [width, height];

  do {
    w = Math.max(1, Math.ceil(w / METER_STEP));
    h = Math.max(1, Math.ceil(h / METER_STEP));
    out.push({ width: w, height: h });
  } while (w > METER_STEP || h > METER_STEP);

  return out;
};

/** The same curve as the shader: stops of correction for a measured brightness. */
export const exposureTarget = (light: number, s: SceneryExposureSettings): number => Math.min(s.maxEv, Math.max(s.minEv, Math.log2(s.key / Math.max(light, 1e-3)) * s.strength));
