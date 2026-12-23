/** Button pictures for on-screen prompts, drawn in the layout and colors of the connected pad. */

export type PadKind = 'xbox' | 'playstation' | 'nintendo';

/** Buttons by position, as the browser's standard mapping reports them, so one prompt fits every pad. */
export type PadKey =
  'south' | 'east' | 'west' | 'north' | 'lb' | 'rb' | 'lt' | 'rt' | 'view' | 'menu' | 'leftStick' | 'rightStick' | 'leftClick' | 'rightClick' | 'dpad' | 'dpadX' | 'dpadY';

/** One or more buttons and a short label. */
export type Prompt = [keys: PadKey | PadKey[], label: string];

const SVG = 'http://www.w3.org/2000/svg';
const LIGHT = '#eceef4';
const DARK = '#14171f';
const LIT = '#ffd23f';

/** An unknown pad gets Xbox pictures: the browser's standard mapping follows that layout. */
export function padKind(id: string): PadKind {
  if (/054c|dualsense|dualshock|playstation|^wireless controller/iu.test(id)) {
    return 'playstation';
  }

  return /057e|joy-con|pro controller|nintendo/iu.test(id) ? 'nintendo' : 'xbox';
}

const svg = (name: string, attributes: Record<string, string | number>, ...children: (Node | string)[]): SVGElement => {
  const element = document.createElementNS(SVG, name);

  for (const [key, value] of Object.entries(attributes)) {
    element.setAttribute(key, String(value));
  }
  element.append(...children);

  return element;
};
const letter = (text: string, fill: string, size: number, x = 16, y = 16) =>
  svg('text', { x, y, fill, 'font-size': size, 'font-weight': 800, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-family': 'system-ui, sans-serif' }, text);
const line = (d: string, stroke: string, width = 3) => svg('path', { d, stroke, 'stroke-width': width, fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });

type FaceKey = 'south' | 'east' | 'west' | 'north';

const XBOX_FACES: Record<FaceKey, [text: string, fill: string, ink: string]> = {
  south: ['A', '#107c10', '#ffffff'],
  east: ['B', '#c9222b', '#ffffff'],
  west: ['X', '#0b62c4', '#ffffff'],
  north: ['Y', '#ffc21a', DARK],
};
const NINTENDO_FACES: Record<FaceKey, string> = { south: 'B', east: 'A', west: 'Y', north: 'X' };

const playstationShape = (key: FaceKey): SVGElement => {
  switch (key) {
    case 'south':
      return line('M10.5 10.5 21.5 21.5M21.5 10.5 10.5 21.5', '#8ab4ff');
    case 'east':
      return svg('circle', { cx: 16, cy: 16, r: 6.8, fill: 'none', stroke: '#ff6b70', 'stroke-width': 3 });
    case 'west':
      return line('M10.5 10.5H21.5V21.5H10.5Z', '#ff9ad5');
    default:
      return line('M16 8.8 23 20.6H9Z', '#4fdcb0');
  }
};

const face = (key: FaceKey, kind: PadKind): SVGElement[] => {
  const disc = (fill: string) => svg('circle', { cx: 16, cy: 16, r: 14.5, fill, stroke: LIGHT, 'stroke-width': 1.5 });

  if (kind === 'playstation') {
    return [disc(DARK), playstationShape(key)];
  }
  if (kind === 'nintendo') {
    return [disc(DARK), letter(NINTENDO_FACES[key], '#ffffff', 19)];
  }
  const [text, fill, ink] = XBOX_FACES[key];

  return [disc(fill), letter(text, ink, 20)];
};

const SHOULDERS = {
  xbox: { lb: 'LB', rb: 'RB', lt: 'LT', rt: 'RT' },
  playstation: { lb: 'L1', rb: 'R1', lt: 'L2', rt: 'R2' },
  nintendo: { lb: 'L', rb: 'R', lt: 'ZL', rt: 'ZR' },
};

/** Bumpers are wide and flat; triggers have a tall round top. */
const shoulder = (key: 'lb' | 'rb' | 'lt' | 'rt', kind: PadKind): SVGElement[] => {
  const outline = key === 'lb' || key === 'rb' ? 'M9 6H33Q41 6 41 14V26H1V14Q1 6 9 6Z' : 'M15 1H27Q39 1 39 15V31H3V15Q3 1 15 1Z';

  return [svg('path', { d: outline, fill: LIGHT, stroke: DARK, 'stroke-width': 1.5 }), letter(SHOULDERS[kind][key], DARK, 17, 21, 17)];
};

const stick = (side: 'L' | 'R', isClick: boolean): SVGElement[] => {
  const ring = svg('circle', { cx: 16, cy: 16, r: 14, fill: DARK, stroke: LIGHT, 'stroke-width': 2 });
  const cap = svg('circle', { cx: 16, cy: 16, r: 9.5, fill: isClick ? LIT : LIGHT });

  return [ring, cap, letter(side, DARK, 14)];
};

const dpad = (key: 'dpad' | 'dpadX' | 'dpadY'): SVGElement[] => [
  svg('path', { d: 'M11 2H21V11H30V21H21V30H11V21H2V11H11Z', fill: DARK, stroke: LIGHT, 'stroke-width': 2, 'stroke-linejoin': 'round' }),
  ...(key === 'dpadY' ? [] : [svg('path', { d: 'M4.5 16 10.5 11.5V20.5ZM27.5 16 21.5 11.5V20.5Z', fill: LIT })]),
  ...(key === 'dpadX' ? [] : [svg('path', { d: 'M16 4.5 11.5 10.5H20.5ZM16 27.5 11.5 21.5H20.5Z', fill: LIT })]),
];

const system = (key: 'view' | 'menu', kind: PadKind): SVGElement[] => {
  const isMenu = key === 'menu';

  if (kind === 'playstation') {
    // Create has rays above the button, Options has lines.
    const marks = isMenu ? 'M10 3H22M10 7H22M10 11H22' : 'M16 2V9M8.5 4.5 11 10M23.5 4.5 21 10';

    return [line(marks, LIGHT, 2.2), svg('rect', { x: 10.5, y: 14, width: 11, height: 17, rx: 5.5, fill: DARK, stroke: LIGHT, 'stroke-width': 2 })];
  }
  const disc = svg('circle', { cx: 16, cy: 16, r: 14, fill: DARK, stroke: LIGHT, 'stroke-width': 2 });

  if (kind === 'nintendo') {
    return [disc, line(isMenu ? 'M9 16H23M16 9V23' : 'M9 16H23', LIGHT, 3.5)];
  }

  return [disc, line(isMenu ? 'M10 11H22M10 16H22M10 21H22' : 'M9 9H18.5V18.5H9ZM13.5 21.5V22.5H23V13.5H21.5', LIGHT, 2.2)];
};

export function padGlyph(key: PadKey, kind: PadKind): SVGElement {
  let shapes: SVGElement[];
  let width = 32;

  switch (key) {
    case 'south':
    case 'east':
    case 'west':
    case 'north':
      shapes = face(key, kind);
      break;
    case 'lb':
    case 'rb':
    case 'lt':
    case 'rt':
      shapes = shoulder(key, kind);
      width = 42;
      break;
    case 'leftStick':
    case 'leftClick':
      shapes = stick('L', key === 'leftClick');
      break;
    case 'rightStick':
    case 'rightClick':
      shapes = stick('R', key === 'rightClick');
      break;
    case 'view':
    case 'menu':
      shapes = system(key, kind);
      break;
    default:
      shapes = dpad(key);
  }
  const glyph = svg('svg', { viewBox: `0 0 ${width} 32`, class: 'gp-glyph', 'aria-hidden': 'true' }, ...shapes);

  glyph.dataset.key = key;

  return glyph;
}

/** Draw rows of prompts, leaving the page alone when they did not change. */
export function renderPrompts(target: HTMLElement, rows: Prompt[][], kind: PadKind): void {
  const signature = JSON.stringify([kind, rows]);

  if (target.dataset.prompts === signature) {
    return;
  }
  target.dataset.prompts = signature;
  target.replaceChildren(
    ...rows.map((prompts) => {
      const row = document.createElement('div');

      row.className = 'gp-prompts';
      for (const [keys, label] of prompts) {
        const prompt = document.createElement('span');

        prompt.append(...[keys].flat().map((key) => padGlyph(key, kind)), label);
        row.append(prompt);
      }

      return row;
    })
  );
}
