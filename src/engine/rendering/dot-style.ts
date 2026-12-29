/**
 * Rendering style for the core satellite dot, selected live via the
 * `u_dotStyle` uniform (settingsManager.satShader.dotStyle).
 */
export enum DotStyle {
  /** Legacy soft-edged glow (default) */
  SoftGlow = 0,
  /** Crisp anti-aliased solid disc */
  Disc = 1,
  /** Hollow ring / donut */
  Ring = 2,
  /** Diamond (rotated square) */
  Diamond = 3,
  /** Axis-aligned square */
  Square = 4,
}

/**
 * Per-dot status codes stored in the DotsManager size buffer (Int8Array).
 * The vertex shaders only care that any status >= 0.5 renders at star size
 * (so all legacy `a_size >= 0.5` checks keep working); the fragment shaders
 * use the exact code to draw identification markers around the dot.
 */
export enum DotStatus {
  /** Regular dot, distance-based sizing */
  None = 0,
  /** Plain big dot (planets) - no marker */
  Big = 1,
  /** Search result / current group member - thin ring */
  Searched = 2,
  /** Currently selected object - reticle */
  Selected = 3,
  /** Currently hovered object - halo */
  Hover = 4,
}
