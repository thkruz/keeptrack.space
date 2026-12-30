import { smoothstep } from '@app/engine/utils/smoothstep';

/** Smooth transition from clear sky to opaque cloud in the density map. */
export const PAINTED_CLOUD_OPACITY_LO = 0.08;
export const PAINTED_CLOUD_OPACITY_HI = 0.65;

export const paintedCloudOpacity = (density: number): number => smoothstep(PAINTED_CLOUD_OPACITY_LO, PAINTED_CLOUD_OPACITY_HI, density);
