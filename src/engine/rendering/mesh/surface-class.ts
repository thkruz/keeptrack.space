/**
 * What a spacecraft part is made of. The mesh shader adds real-scale detail for each class (foil creases, cell glass,
 * radiator tiles, panel joints), so a model needs no texture coordinates or images of its own.
 *
 * The numbers are used in the shader (`model-surface-nodes.ts`): keep the two in step.
 */
export const SurfaceClass = {
  /** Only a faint handling pattern. */
  PLAIN: 0,
  /** Multi-layer insulation: creased metallised film with taped seams. */
  FOIL: 1,
  /** Solar cells under cover glass. */
  CELL: 2,
  /** Painted or coated panel with joints and fasteners. */
  PAINT: 3,
  /** Optical solar reflector: small second-surface mirror tiles. */
  RADIATOR: 4,
  /** Machined or brushed bare metal. */
  METAL: 5,
  /** Black anodised or black-painted parts. */
  DARK: 6,
  /** Woven carbon fibre: dish backs, booms, panel substrates. */
  COMPOSITE: 7,
  /** Launch vehicle stage skin: rings, stringer lines, streaks. */
  HULL: 8,
  /** Heat-stained engine bell. */
  NOZZLE: 9,
  /** Lens or sensor glass. */
  OPTIC: 10,
  /** Knitted metal antenna mesh. */
  MESH: 11,
} as const;

export type SurfaceClassId = (typeof SurfaceClass)[keyof typeof SurfaceClass];

/** First match wins, so the specific words come before the general ones. */
const NAME_RULES: readonly [RegExp, SurfaceClassId][] = [
  [/nozzle|engine ?bell|\bbell|thruster|exhaust|enginner|^engine/, SurfaceClass.NOZZLE],
  [/interconnect|busbar|division|metalli[sz]ation|latch|fastener|hinge|bolt|rivet|screw|frame/, SurfaceClass.METAL],
  [/array ?back|backsheet|wing ?back|blanket ?back|substrate|carrier|cell ?back|panel ?back|graphite|carbon|composite|cfrp/, SurfaceClass.COMPOSITE],
  [/cell|solar|photovolt|array ?face|\bpv\b/, SurfaceClass.CELL],
  [/reflector ?mesh|mesh ?(face|back)|gilded|knit/, SurfaceClass.MESH],
  [/optic|lens|mirror|aperture|glass|window|sensor ?face|telescope ?bore/, SurfaceClass.OPTIC],
  [/mli|foil|blanket|kapton|insul?\b|insulation|(^|[^a-z])gold|amber/, SurfaceClass.FOIL],
  [/radiator|\bosr\b|\brad ?white/, SurfaceClass.RADIATOR],
  [/hull|raceway|stage ?skin|tank|interstage|weathered|icbm/, SurfaceClass.HULL],
  [/black|dark|anodi[sz]ed|cavity|\binner|bore|baffle|graphite/, SurfaceClass.DARK],
  [/boom|dish|reflector|strut|truss|tower|mast/, SurfaceClass.COMPOSITE],
  [/metal|alu|rail|steel|titan|machined|polished|adapter|ring|edge|fitting|bracket|boss|node|chrome|silver/, SurfaceClass.METAL],
  [/white|paint|bus|body|deck|panel|cover|housing|hood|shell|radome|chassis|antenna|instr|sar|struct|coat|band|skin|ext\b/, SurfaceClass.PAINT],
];

/** `ThermalBlankets` and `Thermal_blankets.002` both become `thermal blankets`. */
const toWords = (name: string): string =>
  name
    .replace(/\.\d+$/, '')
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase();

export interface SurfaceInput {
  name?: string;
  metallic: number;
  roughness: number;
  baseColor: readonly number[];
}

/** A "gold" bus is wrapped in amber film. Nobody paints a spacecraft mustard. */
const isGold = ([r, g, b]: readonly number[]): boolean => b < r * 0.45 && g > r * 0.6 && g < r * 1.05;

export const classifySurface = ({ name, metallic, roughness, baseColor }: SurfaceInput): SurfaceClassId => {
  const words = toWords(name ?? '');
  const rule = NAME_RULES.find(([pattern]) => pattern.test(words));

  if (rule) {
    return rule[1] === SurfaceClass.PAINT && isGold(baseColor) ? SurfaceClass.FOIL : rule[1];
  }

  // Unknown name: use the authored numbers.
  const luminance = 0.2126 * baseColor[0] + 0.7152 * baseColor[1] + 0.0722 * baseColor[2];

  if (metallic > 0.5) {
    return SurfaceClass.METAL;
  }
  if (luminance < 0.08) {
    return roughness < 0.4 ? SurfaceClass.OPTIC : SurfaceClass.DARK;
  }

  return luminance > 0.3 ? SurfaceClass.PAINT : SurfaceClass.PLAIN;
};
