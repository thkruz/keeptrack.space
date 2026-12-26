/**
 * Draws known shapes with three.js and with engine-style shaders into one frame, reads the pixels back and compares them
 * with what must be there. `three-host.spec.ts` runs it on both backends. A new three.js version must pass before it is
 * accepted, because `share-webgpu.ts` replaces private functions of three.js.
 */
import { DepthManager } from '@app/engine/rendering/depth-manager';
import { asWebGpu } from '@app/engine/rendering/webgpu/webgpu-gl-context';
import { mat4 } from 'gl-matrix';
import { Fn, float, ivec2, mix, mrt, step, texture, uniform, uv, vec2, vec4 } from 'three/tsl';
import * as THREE from 'three/webgpu';
import { registerThreeEffect } from './effects';
import type { EngineTarget } from './engine-targets';
import type { PreparePass, ThreeEffect } from './fx/effect';
import { depthTexture, EngineTextures } from './model-textures';
import { registerSceneryLook } from './scenery';
import type { Vec4 } from './scenery-params';
import type { ThreeHost } from './three-host';

export interface CheckRow {
  name: string;
  expected: number[];
  actual: number[];
  isOk: boolean;
}

type Rgb = [number, number, number];
type When = 'before' | 'three' | 'after';

interface Quad {
  when: When;
  distance: number;
  color: Rgb;
  side?: THREE.Side;
  /** Seen from behind */
  isTurned?: boolean;
}

interface Cell {
  name: string;
  quads: Quad[];
  expected: Rgb;
}

const RED: Rgb = [1, 0, 0];
const GREEN: Rgb = [0, 1, 0];
const BLUE: Rgb = [0, 0, 1];
const MIXED: Rgb = [0.5, 0.25, 0.75];
const BLACK: Rgb = [0, 0, 0];
const GRAY: Rgb = [0.2, 0.2, 0.2];

/** 3 by 3, from the top left. Half a kilometer at 1000 km apart, so two different depth formulas cannot pass. */
const CELLS: Cell[] = [
  { name: 'three.js shape at the top left', quads: [{ when: 'three', distance: 1000, color: RED }], expected: RED },
  {
    name: 'engine shape hides a three.js shape behind it',
    quads: [
      { when: 'before', distance: 1000, color: GREEN },
      { when: 'three', distance: 1000.5, color: RED },
    ],
    expected: GREEN,
  },
  {
    name: 'three.js shape covers an engine shape behind it',
    quads: [
      { when: 'before', distance: 1000, color: GREEN },
      { when: 'three', distance: 999.5, color: BLUE },
    ],
    expected: BLUE,
  },
  {
    name: 'later engine shape covers a three.js shape behind it',
    quads: [
      { when: 'three', distance: 1000, color: BLUE },
      { when: 'after', distance: 999.5, color: GREEN },
    ],
    expected: GREEN,
  },
  {
    name: 'three.js shape hides a later engine shape behind it',
    quads: [
      { when: 'three', distance: 1000, color: BLUE },
      { when: 'after', distance: 1000.5, color: GREEN },
    ],
    expected: BLUE,
  },
  { name: 'back of a front-sided shape is not drawn', quads: [{ when: 'three', distance: 1000, color: RED, side: THREE.FrontSide, isTurned: true }], expected: BLACK },
  { name: 'back of a back-sided shape is drawn', quads: [{ when: 'three', distance: 1000, color: RED, side: THREE.BackSide, isTurned: true }], expected: RED },
  { name: 'front of a front-sided shape is drawn', quads: [{ when: 'three', distance: 1000, color: BLUE, side: THREE.FrontSide }], expected: BLUE },
  { name: 'color is not converted', quads: [{ when: 'three', distance: 1000, color: MIXED }], expected: MIXED },
];

const SIZE = 120;
const PANE = { x: 30, y: 50, width: SIZE, height: SIZE };
const COUNT = 3;

/** Two triangles in the middle of a cell. `spread` is the half width of the view at that distance. */
const corners = (index: number, distance: number, spread: number, isTurned = false): Float32Array => {
  const step = 2 / COUNT;
  const left = (-1 + (index % COUNT) * step + step * 0.15) * spread;
  const right = left + step * 0.7 * spread;
  const top = (1 - Math.floor(index / COUNT) * step - step * 0.15) * spread;
  const bottom = top - step * 0.7 * spread;
  const [a, b] = isTurned ? [right, left] : [left, right];

  return new Float32Array([a, bottom, -distance, b, bottom, -distance, b, top, -distance, a, bottom, -distance, b, top, -distance, a, top, -distance]);
};

const VERTEX = `#version 300 es
precision highp float;
in vec3 a_position;
uniform mat4 u_projection;
void main(void) { gl_Position = u_projection * vec4(a_position, 1.0); }`;

const COPY_VERTEX = `#version 300 es
void main(void) { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;

const COPY_FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D u_picture;
uniform vec2 u_corner;
out vec4 fragColor;
void main(void) { fragColor = vec4(texelFetch(u_picture, ivec2(gl_FragCoord.xy - u_corner), 0).rgb, 1.0); }`;

const fragment = (): string => `#version 300 es
precision highp float;
uniform vec3 u_color;
uniform float logDepthBufFC;
out vec4 fragColor;
void main(void) {
  ${DepthManager.getLogDepthFragCode()}
  fragColor = vec4(u_color, 1.0);
}`;

/** Draws the way engine code does, with the state it finds. */
const createEnginePainter = (gl: WebGL2RenderingContext) => {
  const program = gl.createProgram()!;

  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, fragment()],
  ] as const) {
    const shader = gl.createShader(type)!;

    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Check shader: ${gl.getProgramInfoLog(program)}`);
  }
  const vao = gl.createVertexArray();
  const buffer = gl.createBuffer();

  return {
    draw: (positions: Float32Array, color: Rgb, projection: mat4, factor: number): void => {
      const location = gl.getAttribLocation(program, 'a_position');

      gl.useProgram(program);
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, positions, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 3, gl.FLOAT, false, 0, 0);
      gl.uniformMatrix4fv(gl.getUniformLocation(program, 'u_projection'), false, projection);
      gl.uniform3fv(gl.getUniformLocation(program, 'u_color'), color);
      gl.uniform1f(gl.getUniformLocation(program, 'logDepthBufFC'), factor);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindVertexArray(null);
    },
    dispose: (): void => {
      gl.deleteBuffer(buffer);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
    },
  };
};

const readPixels = async (gl: WebGL2RenderingContext, x: number, y: number, width: number, height: number): Promise<Uint8Array> => {
  const out = new Uint8Array(width * height * 4);
  const layer = asWebGpu(gl);

  if (!layer) {
    gl.readPixels(x, y, width, height, gl.RGBA, gl.UNSIGNED_BYTE, out);
  } else if (!(await layer.readPixelsAsync(x, y, width, height, gl.UNSIGNED_BYTE, out))) {
    throw new Error('The pixels could not be read back');
  }

  return out;
};

const compare = (name: string, expected: Rgb, pixels: Uint8Array, offset: number): CheckRow => {
  const wanted = expected.map((v) => Math.round(v * 255));
  const actual = [...pixels.subarray(offset, offset + 3)];

  return { name, expected: wanted, actual, isOk: wanted.every((v, i) => Math.abs(v - actual[i]) <= 1) };
};

const createEngineTarget = (gl: WebGL2RenderingContext, width: number, height: number): EngineTarget => {
  const make = (internalFormat: number, format: number, type: number): WebGLTexture => {
    const texture = gl.createTexture()!;

    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, internalFormat, width, height, 0, format, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    return texture;
  };

  gl.getExtension('EXT_color_buffer_float');
  const color = make(gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT);
  const depth = make(gl.DEPTH_COMPONENT24, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT);
  const framebuffer = gl.createFramebuffer()!;

  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, color, 0);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0);

  return { framebuffer, color, depth, width, height };
};

const deleteEngineTarget = (gl: WebGL2RenderingContext, { framebuffer, color, depth }: EngineTarget): void => {
  gl.deleteFramebuffer(framebuffer);
  gl.deleteTexture(color);
  gl.deleteTexture(depth);
};

/** Copies the target to the pane, so that both backends are read the same way. */
const copyToPane = (gl: WebGL2RenderingContext, target: EngineTarget): void => {
  const program = gl.createProgram()!;
  const vao = gl.createVertexArray();

  for (const [type, source] of [
    [gl.VERTEX_SHADER, COPY_VERTEX],
    [gl.FRAGMENT_SHADER, COPY_FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type)!;

    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.viewport(PANE.x, PANE.y, SIZE, SIZE);
  gl.disable(gl.DEPTH_TEST);
  gl.useProgram(program);
  gl.bindVertexArray(vao);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, target.color);
  gl.uniform1i(gl.getUniformLocation(program, 'u_picture'), 0);
  gl.uniform2f(gl.getUniformLocation(program, 'u_corner'), PANE.x, PANE.y);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  gl.bindTexture(gl.TEXTURE_2D, null);
  gl.bindVertexArray(null);
  gl.enable(gl.DEPTH_TEST);
  gl.deleteVertexArray(vao);
  gl.deleteProgram(program);
};

type CheckedView = 'perspective' | 'flat' | 'engine target';

const checkView = async (host: ThreeHost, gl: WebGL2RenderingContext, kind: CheckedView): Promise<CheckRow[]> => {
  const isOrthographic = kind === 'flat';
  const projection = mat4.create();
  const spread = (distance: number) => (isOrthographic ? 1000 : distance);
  const { near, far, logDepthBufFC } = DepthManager.getConfig();

  if (isOrthographic) {
    mat4.ortho(projection, -1000, 1000, -1000, 1000, 0, 4000);
  } else {
    mat4.perspective(projection, Math.PI / 2, 1, near, far);
  }
  const painter = createEnginePainter(gl);
  const target = kind === 'engine target' ? createEngineTarget(gl, SIZE, SIZE) : null;
  const scene = new THREE.Scene();
  const paint = (when: When) => {
    CELLS.forEach((cell, index) => {
      for (const quad of cell.quads.filter((q) => q.when === when)) {
        painter.draw(corners(index, quad.distance, spread(quad.distance)), quad.color, projection, isOrthographic ? 0 : logDepthBufFC);
      }
    });
  };

  CELLS.forEach((cell, index) => {
    for (const quad of cell.quads.filter((q) => q.when === 'three')) {
      const geometry = new THREE.BufferGeometry();
      const material = new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(...quad.color), side: quad.side ?? THREE.DoubleSide });

      geometry.setAttribute('position', new THREE.BufferAttribute(corners(index, quad.distance, spread(quad.distance), quad.isTurned), 3));
      material.depthNode = host.depth.logDepth();
      const mesh = new THREE.Mesh(geometry, material);

      mesh.frustumCulled = false;
      scene.add(mesh);
    }
  });

  try {
    // No await from here to the read: the app draws its own frames in between.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(...GRAY, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.viewport(PANE.x, PANE.y, SIZE, SIZE);
    gl.scissor(PANE.x, PANE.y, SIZE, SIZE);
    gl.enable(gl.SCISSOR_TEST);
    gl.clearColor(...BLACK, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    const pane = target ? null : PANE;

    if (target) {
      gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer);
      gl.viewport(0, 0, SIZE, SIZE);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }
    paint('before');
    host.render(scene, { projection, view: mat4.create(), pane, target, isFlatMap: isOrthographic, stage: 'three-check' });
    paint('after');
    const box = gl.getParameter(target ? gl.VIEWPORT : gl.SCISSOR_BOX) as Int32Array;
    const isPaneKept = [...box].join() === [pane?.x ?? 0, pane?.y ?? 0, SIZE, SIZE].join();

    if (target) {
      copyToPane(gl, target);
    }

    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    const full = SIZE + PANE.x;
    const pixels = await readPixels(gl, 0, PANE.y, full, SIZE);
    const cell = SIZE / COUNT;
    const label = { perspective: '', flat: 'flat view: ', 'engine target': 'engine target: ' }[kind];

    return [
      ...CELLS.map(({ name, expected }, index) => {
        const x = PANE.x + (index % COUNT) * cell + cell / 2;
        const y = SIZE - (Math.floor(index / COUNT) * cell + cell / 2);

        return compare(label + name, expected, pixels, (y * full + x) * 4);
      }),
      compare(`${label}picture outside the pane is not touched`, GRAY, pixels, (60 * full + 10) * 4),
      { name: `${label}pane is still set after three.js`, expected: [1], actual: [Number(isPaneKept)], isOk: isPaneKept },
    ];
  } finally {
    if (target) {
      deleteEngineTarget(gl, target);
    }
    painter.dispose();
    scene.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        object.geometry.dispose();
        (object.material as THREE.Material).dispose();
      }
    });
  }
};

/** One material on the canvas and in a render target with the same formats: only the canvas is upside down. */
const checkRenderTarget = async (host: ThreeHost): Promise<CheckRow> => {
  const { renderer } = host;
  const target = new THREE.RenderTarget(8, 8, { samples: 4, depthTexture: new THREE.DepthTexture(8, 8, THREE.FloatType) });
  const camera = new THREE.PerspectiveCamera(90, 1, 1, 5000);
  const geometry = new THREE.BufferGeometry();
  const material = new THREE.MeshBasicNodeMaterial({ color: new THREE.Color(...MIXED), side: THREE.FrontSide });
  const scene = new THREE.Scene();

  // The middle cell covers the middle of the target.
  geometry.setAttribute('position', new THREE.BufferAttribute(corners(4, 1000, 1000), 3));
  material.depthNode = host.depth.logDepth();
  scene.add(new THREE.Mesh(geometry, material));
  const projection = mat4.perspective(mat4.create(), Math.PI / 2, 1, 1, 5000);

  host.render(scene, { projection, view: mat4.create(), pane: PANE, stage: 'three-check' });
  try {
    if (!host.isWebGpu) {
      renderer.resetState();
    }
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    host.restoreEngineState(null);
    const pixels = (await renderer.readRenderTargetPixelsAsync(target, 4, 4, 1, 1)) as Uint8Array;

    host.restoreEngineState(null);

    return compare('front-sided shape is drawn in a render target too', MIXED, pixels, 0);
  } finally {
    renderer.setRenderTarget(null);
    target.dispose();
    geometry.dispose();
    material.dispose();
  }
};

/** three.js must read a depth picture that the engine made, also the first time it meets it. */
const checkEngineDepth = async (host: ThreeHost, gl: WebGL2RenderingContext): Promise<CheckRow> => {
  const texture = gl.createTexture()!;
  const framebuffer = gl.createFramebuffer();
  const geometry = new THREE.BufferGeometry();
  const material = new THREE.NodeMaterial();
  const scene = new THREE.Scene();

  try {
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT24, 2, 2, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, texture, 0);
    gl.drawBuffers([gl.NONE]);
    gl.readBuffer(gl.NONE);
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, 2, 2);
    gl.clearDepth(0.25);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    gl.clearDepth(1);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clear(gl.DEPTH_BUFFER_BIT);

    const depth = depthTexture(new EngineTextures(host.isWebGpu).get(texture, 'depth')).load(ivec2(1, 1));

    geometry.setAttribute('position', new THREE.BufferAttribute(corners(4, 1000, 1000), 3));
    material.fragmentNode = vec4(depth, depth.add(0.5), 0, 1);
    material.depthNode = host.depth.logDepth();
    material.side = THREE.DoubleSide;
    const mesh = new THREE.Mesh(geometry, material);

    mesh.frustumCulled = false;
    scene.add(mesh);
    const { near, far } = DepthManager.getConfig();

    host.render(scene, { projection: mat4.perspective(mat4.create(), Math.PI / 2, 1, near, far), view: mat4.create(), pane: PANE, stage: 'three-check' });
    gl.disable(gl.SCISSOR_TEST);
    const pixels = await readPixels(gl, PANE.x + SIZE / 2, PANE.y + SIZE / 2, 1, 1);

    return compare('depth picture of the engine is read by three.js', [0.25, 0.75, 0], pixels, 0);
  } finally {
    gl.deleteFramebuffer(framebuffer);
    gl.deleteTexture(texture);
    geometry.dispose();
    material.dispose();
  }
};

const EFFECT_KIND = 'three-check';

/** Two pictures of different formats and a depth picture, from one pass. The upper half differs from the lower half. */
class CheckEffect implements ThreeEffect<number> {
  readonly target = new THREE.RenderTarget(8, 8, { count: 2, type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(8, 8, THREE.FloatType) });
  private readonly material_ = new THREE.NodeMaterial();
  private readonly quad_ = new THREE.QuadMesh(this.material_);
  private readonly light_ = uniform(0);

  constructor() {
    const isLow = step(0.5, uv().y);

    this.target.textures[1].type = THREE.FloatType;
    for (const picture of [...this.target.textures, this.target.depthTexture!]) {
      picture.minFilter = THREE.NearestFilter;
      picture.magFilter = THREE.NearestFilter;
    }
    this.target.textures[0].name = 'first';
    this.target.textures[1].name = 'second';
    this.material_.fragmentNode = mrt({ first: vec4(mix(this.light_, 0, isLow), 0, 0, 1), second: vec4(0, mix(0, this.light_, isLow), 0, 1) });
    this.material_.depthNode = float(0.25);
    this.material_.depthFunc = THREE.AlwaysDepth;
  }

  update(light: number): void {
    this.light_.value = light;
  }

  prepare(pass: PreparePass): Promise<void> {
    return pass(this.quad_, this.quad_.camera, this.target);
  }

  render(renderer: THREE.WebGPURenderer): void {
    renderer.setRenderTarget(this.target);
    this.quad_.render(renderer);
  }

  dispose(): void {
    this.target.dispose();
    this.material_.dispose();
  }
}

/** An effect draws two pictures and depth, and a part of the scenery shows them the right way up. */
const checkEffect = async (host: ThreeHost, gl: WebGL2RenderingContext): Promise<CheckRow[]> => {
  const owner = {};
  const kinds = [
    registerThreeEffect(EFFECT_KIND, () => Promise.resolve(() => new CheckEffect())),
    registerSceneryLook(EFFECT_KIND, () =>
      Promise.resolve((p) => {
        const { geometry, clip, ndc } = p.fullView();
        const { textures, depthTexture: depth } = p.effect<CheckEffect>().target;
        const at = vec2(ndc.x.mul(0.5).add(0.5), float(0.5).sub(ndc.y.mul(0.5)));

        return {
          blend: 'solid',
          isDepthTested: false,
          geometry,
          clip,
          color: Fn(() => vec4(texture(textures[0], at).r, texture(textures[1], at).g, texture(depth!, at).r, 1))() as unknown as Vec4,
        };
      })
    ),
  ];
  const view = { projection: mat4.create(), view: mat4.create(), pane: PANE, stage: 'three-check' };
  const part = { owner, kind: EFFECT_KIND, shape: null, values: {} };
  const draw = (): boolean => {
    // Nothing but the engine draws on the canvas between the clear and the effect.
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(...GRAY, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    if (!host.effects.run(EFFECT_KIND, owner, 0.75, 'three-check')) {
      return false;
    }
    host.scenery.begin(view);
    const isDrawn = host.scenery.add(part);

    host.scenery.finish();

    return isDrawn;
  };

  try {
    let isDrawn = draw();

    for (let i = 0; i < 100 && !isDrawn; i++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      isDrawn = draw();
    }
    gl.disable(gl.SCISSOR_TEST);
    const read = (up: number) => readPixels(gl, PANE.x + SIZE / 2, PANE.y + SIZE * up, 1, 1);
    const high = read(0.75);
    const low = read(0.25);
    const outside = readPixels(gl, 10, 60, 1, 1);
    const rows = [
      compare('effect: upper half of its pictures', [0.75, 0, 0.25], await high, 0),
      compare('effect: lower half of its pictures', [0, 0.75, 0.25], await low, 0),
      compare('effect: what the engine drew before it stays', GRAY, await outside, 0),
    ];

    gl.clearColor(...GRAY, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    host.effects.run(EFFECT_KIND, owner, 0.5, 'three-check');
    rows.push(compare('effect: the canvas is shown when an effect comes last', GRAY, await readPixels(gl, PANE.x + SIZE / 2, PANE.y + SIZE / 2, 1, 1), 0));

    return rows;
  } finally {
    host.scenery.remove(owner);
    host.effects.remove(owner);
    kinds.forEach((kind) => kind.dispose());
  }
};

export const checkThree = async (host: ThreeHost, gl: WebGL2RenderingContext): Promise<CheckRow[]> => [
  ...(await checkView(host, gl, 'perspective')),
  ...(await checkView(host, gl, 'flat')),
  ...(await checkView(host, gl, 'engine target')),
  await checkRenderTarget(host),
  await checkEngineDepth(host, gl),
  ...(await checkEffect(host, gl)),
];
