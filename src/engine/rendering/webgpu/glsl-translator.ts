/**
 * Turns a pair of GLSL ES 3.00 shaders (what the engine and its plugins write) into WGSL.
 *
 * The heavy part, GLSL to WGSL itself, is done by naga (the wgpu shader translator, as WebAssembly). naga reads Vulkan
 * style GLSL, so this file first rewrites the WebGL dialect into that: loose uniforms become one std140 block, combined
 * samplers become a texture and a sampler, inputs and outputs get matching locations, and the vertex `main` is wrapped
 * to convert clip space. It also reports the layout, so the caller can fill buffers without asking the GPU.
 *
 * Coordinates: every image is stored with row 0 at the bottom, as WebGL does. Clip-space Y is negated to get there, which
 * makes gl_FragCoord, dFdy, texelFetch and readPixels agree with WebGL without touching the shaders. The final pass to
 * the screen flips the picture once.
 */

/** Translates one stage of Vulkan-style GLSL to WGSL. Throws with a readable message when the source is not valid. */
export type StageCompiler = (source: string, stage: 'vertex' | 'fragment') => string;

export type SamplerDimension = '2d' | '3d' | '2d-array' | 'cube';

export interface UniformInfo {
  name: string;
  /** GLSL type, for example `vec3`. */
  type: string;
  /** Byte offset in the uniform block. */
  offset: number;
  /** Number of elements, 1 when it is not an array. */
  length: number;
  isArray: boolean;
  /** Bytes from one element to the next. */
  stride: number;
}

export interface SamplerInfo {
  name: string;
  dimension: SamplerDimension;
  sampleKind: 'float' | 'sint' | 'uint';
  /** Binding of the texture in group 0. The sampler is the next binding. */
  binding: number;
  isInVertex: boolean;
  isInFragment: boolean;
}

export interface AttributeInfo {
  name: string;
  type: string;
  location: number;
}

export interface ProgramLayout {
  uniforms: Map<string, UniformInfo>;
  /** Size of the uniform block in bytes, a multiple of 16. */
  uniformSize: number;
  samplers: SamplerInfo[];
  attributes: AttributeInfo[];
  outputCount: number;
}

export interface TranslatedProgram extends ProgramLayout {
  vertex: string;
  /** Vertex stage for gl.POINTS: each point is one instance of a two-triangle quad. */
  pointVertex: () => string;
  fragment: string;
}

/** Uniform the point variant needs, filled by the context: drawing size in pixels. */
export const VIEWPORT_UNIFORM = 'kt_Viewport';

interface Declaration {
  type: string;
  name: string;
  length: number;
  isArray: boolean;
  isFlat: boolean;
  location: number | null;
}

interface StageSource {
  /** Source without version, precision, uniform, input and output declarations. */
  body: string;
  uniforms: Declaration[];
  inputs: Declaration[];
  outputs: Declaration[];
}

const TOKEN = /[A-Za-z_]\w*|0[xX][\da-fA-F]+[uU]?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[uUfF]?|\s+|<<=|>>=|&&|\|\||\^\^|[<>=!+\-*/%&|^]=|\+\+|--|<<|>>|[^\s\w]/gu;
const IDENTIFIER = /^[A-Za-z_]\w*$/u;
const isBlank = (token: string | undefined): boolean => token !== undefined && token.trim() === '';

export const tokenize = (source: string): string[] => source.match(TOKEN) ?? [];

const stripComments = (source: string): string => source.replace(/\/\*[\s\S]*?\*\//gu, (m) => ' '.repeat(1) + '\n'.repeat(m.split('\n').length - 1)).replace(/\/\/[^\n]*/gu, '');

interface Macro {
  params: string[] | null;
  body: string;
}

const splitArguments = (tokens: string[], open: number): { args: string[]; end: number } | null => {
  const args: string[] = [];
  let depth = 0;
  let current = '';

  for (let i = open; i < tokens.length; i++) {
    const t = tokens[i];

    if (t === '(' || t === '[') {
      depth++;
      if (depth === 1) {
        continue;
      }
    } else if (t === ')' || t === ']') {
      depth--;
      if (depth === 0) {
        args.push(current);

        return { args, end: i };
      }
    } else if (t === ',' && depth === 1) {
      args.push(current);
      current = '';
      continue;
    }
    current += t;
  }

  return null;
};

const expandMacros = (text: string, macros: Map<string, Macro>, active: ReadonlySet<string> = new Set()): string => {
  const tokens = tokenize(text);
  let out = '';

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const macro = macros.get(token);

    if (!macro || active.has(token)) {
      out += token;
      continue;
    }
    const inner = new Set(active).add(token);

    if (!macro.params) {
      out += expandMacros(macro.body, macros, inner);
      continue;
    }
    let open = i + 1;

    while (isBlank(tokens[open])) {
      open++;
    }
    const call = tokens[open] === '(' ? splitArguments(tokens, open) : null;

    if (!call) {
      out += token;
      continue;
    }
    const args = call.args.map((arg) => expandMacros(arg.trim(), macros, active));
    const params = macro.params;
    const body = tokenize(macro.body)
      .map((t) => (params.includes(t) ? args[params.indexOf(t)] : t))
      .join('');

    out += expandMacros(body, macros, inner);
    i = call.end;
  }

  return out;
};

const PRECEDENCE: Record<string, number> = {
  '||': 1,
  '&&': 2,
  '|': 3,
  '^': 4,
  '&': 5,
  '==': 6,
  '!=': 6,
  '<': 7,
  '>': 7,
  '<=': 7,
  '>=': 7,
  '<<': 8,
  '>>': 8,
  '+': 9,
  '-': 9,
  '*': 10,
  '/': 10,
  '%': 10,
};

const applyOperator = (op: string, a: number, b: number): number => {
  switch (op) {
    case '||':
      return a || b ? 1 : 0;
    case '&&':
      return a && b ? 1 : 0;
    case '|':
      return a | b;
    case '^':
      return a ^ b;
    case '&':
      return a & b;
    case '==':
      return a === b ? 1 : 0;
    case '!=':
      return a !== b ? 1 : 0;
    case '<':
      return a < b ? 1 : 0;
    case '>':
      return a > b ? 1 : 0;
    case '<=':
      return a <= b ? 1 : 0;
    case '>=':
      return a >= b ? 1 : 0;
    case '<<':
      return a << b;
    case '>>':
      return a >> b;
    case '+':
      return a + b;
    case '-':
      return a - b;
    case '*':
      return a * b;
    case '/':
      return Math.trunc(a / b);
    default:
      return a % b;
  }
};

/** Integer constant expression, as used by `#if` and array sizes. Unknown names count as 0 (the GLSL rule for `#if`). */
export const evaluateInteger = (expression: string, constants: ReadonlyMap<string, number> = new Map()): number => {
  const tokens = tokenize(expression).filter((t) => !isBlank(t));
  let at = 0;

  const unary = (): number => {
    const t = tokens[at++];

    if (t === '!') {
      return unary() ? 0 : 1;
    }
    if (t === '-') {
      return -unary();
    }
    if (t === '+') {
      return unary();
    }
    if (t === '~') {
      return ~unary();
    }
    if (t === '(') {
      const value = binary(0);

      at++;

      return value;
    }

    return t !== undefined && IDENTIFIER.test(t) ? (constants.get(t) ?? 0) : Math.trunc(Number((t ?? '0').replace(/u$/iu, '')));
  };
  const binary = (minimum: number): number => {
    let left = unary();

    while (at < tokens.length && (PRECEDENCE[tokens[at]] ?? 0) > minimum) {
      const op = tokens[at++];

      left = applyOperator(op, left, binary(PRECEDENCE[op]));
    }

    return left;
  };

  return binary(0);
};

/** Resolves every preprocessor directive, so later steps see plain GLSL. */
export const preprocess = (source: string): string => {
  const macros = new Map<string, Macro>([
    ['GL_ES', { params: null, body: '1' }],
    ['__VERSION__', { params: null, body: '300' }],
    ['GL_FRAGMENT_PRECISION_HIGH', { params: null, body: '1' }],
  ]);
  /** One entry per open `#if`: whether this branch is live, and whether any branch was taken. */
  const stack: { isLive: boolean; isTaken: boolean; isParentLive: boolean }[] = [];
  const isLive = (): boolean => stack.every((s) => s.isLive);
  const test = (expression: string): boolean => {
    const known = expression.replace(/\bdefined\s*(?:\(\s*(\w+)\s*\)|(\w+))/gu, (_m, a: string, b: string) => (macros.has(a ?? b) ? '1' : '0'));

    return evaluateInteger(expandMacros(known, macros)) !== 0;
  };
  const out: string[] = [];
  let pending = '';

  const flush = () => {
    if (pending) {
      out.push(expandMacros(pending, macros));
      pending = '';
    }
  };

  for (const line of stripComments(source)
    .replace(/\\\r?\n/gu, ' ')
    .split(/\r?\n/u)) {
    const directive = /^\s*#\s*(\w+)?\s*(.*)$/u.exec(line);

    if (!directive) {
      if (isLive()) {
        pending += `${line}\n`;
      }
      continue;
    }
    flush();
    const [, name, rest] = directive;
    const top = stack.at(-1);

    if (name === 'ifdef' || name === 'ifndef' || name === 'if') {
      const isParentLive = isLive();
      const value = isParentLive && (name === 'if' ? test(rest) : macros.has(rest.trim()) === (name === 'ifdef'));

      stack.push({ isLive: value, isTaken: value, isParentLive });
    } else if (name === 'elif' && top) {
      top.isLive = top.isParentLive && !top.isTaken && test(rest);
      top.isTaken ||= top.isLive;
    } else if (name === 'else' && top) {
      top.isLive = top.isParentLive && !top.isTaken;
      top.isTaken = true;
    } else if (name === 'endif') {
      stack.pop();
    } else if (name === 'define' && isLive()) {
      const m = /^(\w+)(\(([^)]*)\))?\s*(.*)$/u.exec(rest);

      if (m) {
        macros.set(m[1], {
          params: m[2] === undefined ? null : m[3].split(',').map((p) => p.trim()),
          body: m[4].trim(),
        });
      }
    } else if (name === 'undef' && isLive()) {
      macros.delete(rest.trim());
    } else if (name === 'error' && isLive()) {
      throw new Error(`#error ${rest}`);
    }
  }
  flush();

  return out.join('');
};

const parseDeclarators = (text: string, type: string, constants: ReadonlyMap<string, number>, isFlat: boolean, location: number | null): Declaration[] =>
  text.split(',').map((part) => {
    const m = /^\s*(\w+)\s*(?:\[([^\]]*)\])?\s*$/u.exec(part);

    if (!m) {
      throw new Error(`Cannot read the declaration "${type} ${text}"`);
    }

    return { type, name: m[1], isArray: m[2] !== undefined, length: m[2] === undefined ? 1 : evaluateInteger(m[2], constants), isFlat, location };
  });

/** Takes uniforms, inputs and outputs out of the global scope and drops precision words. */
export const splitDeclarations = (source: string): StageSource => {
  const clean = source.replace(/\bprecision\s+\w+\s+\w+\s*;/gu, '').replace(/\b(?:highp|mediump|lowp)\b/gu, '');
  const constants = new Map<string, number>();

  for (const m of clean.matchAll(/\bconst\s+int\s+(\w+)\s*=\s*([^;]+);/gu)) {
    constants.set(m[1], evaluateInteger(m[2], constants));
  }

  const result: StageSource = { body: '', uniforms: [], inputs: [], outputs: [] };
  const tokens = tokenize(clean);
  let depth = 0;
  let statement = '';

  const endStatement = () => {
    const m = /^\s*(?:layout\s*\(([^)]*)\)\s*)?((?:(?:flat|smooth|centroid|invariant)\s+)*)(uniform|in|out)\s+((?:(?:flat|smooth|centroid)\s+)*)(\w+)\s+([^;]+);\s*$/u.exec(
      statement
    );

    if (!m) {
      result.body += statement;
      statement = '';

      return;
    }
    const location = /location\s*=\s*(\d+)/u.exec(m[1] ?? '');
    const list = parseDeclarators(m[6], m[5], constants, /flat/u.test(m[2] + m[4]), location ? Number(location[1]) : null);

    if (m[3] === 'uniform') {
      result.uniforms.push(...list);
    } else {
      (m[3] === 'in' ? result.inputs : result.outputs).push(...list);
    }
    // Keep the line count so naga's messages point at the right line.
    result.body += '\n'.repeat(statement.split('\n').length - 1);
    statement = '';
  };

  for (const token of tokens) {
    statement += token;
    if (token === '{' || token === '(') {
      depth++;
    } else if (token === '}' || token === ')') {
      depth--;
      if (token === '}' && depth === 0 && !/^\s*(?:const\s|struct\s)/u.test(statement)) {
        result.body += statement;
        statement = '';
      }
    } else if (token === ';' && depth === 0) {
      endStatement();
    }
  }
  result.body += statement;

  return result;
};

/** std140 size and alignment. */
const STD140: Record<string, { size: number; align: number }> = {
  float: { size: 4, align: 4 },
  int: { size: 4, align: 4 },
  uint: { size: 4, align: 4 },
  bool: { size: 4, align: 4 },
  vec2: { size: 8, align: 8 },
  ivec2: { size: 8, align: 8 },
  uvec2: { size: 8, align: 8 },
  vec3: { size: 12, align: 16 },
  ivec3: { size: 12, align: 16 },
  uvec3: { size: 12, align: 16 },
  vec4: { size: 16, align: 16 },
  ivec4: { size: 16, align: 16 },
  uvec4: { size: 16, align: 16 },
  mat2: { size: 16, align: 16 },
  mat3: { size: 48, align: 16 },
  mat4: { size: 64, align: 16 },
};

/** Array elements narrower than 16 bytes are widened, because std140 pads them and WGSL has no way to say so. */
const WIDENED: Record<string, { type: string; swizzle: string }> = {
  float: { type: 'vec4', swizzle: '.x' },
  vec2: { type: 'vec4', swizzle: '.xy' },
  vec3: { type: 'vec4', swizzle: '.xyz' },
  int: { type: 'ivec4', swizzle: '.x' },
  ivec2: { type: 'ivec4', swizzle: '.xy' },
  uint: { type: 'uvec4', swizzle: '.x' },
};

const roundUp = (value: number, to: number): number => Math.ceil(value / to) * to;

/** Places the uniforms in one block. */
export const layoutUniforms = (declarations: readonly Declaration[]): { uniforms: Map<string, UniformInfo>; size: number } => {
  const uniforms = new Map<string, UniformInfo>();
  let offset = 0;

  for (const d of declarations) {
    const rule = STD140[d.type];

    // An array of mat2 has a layout of its own that no shader here needs.
    if (!rule || (d.isArray && d.type === 'mat2')) {
      throw new Error(`Uniform "${d.name}" has the unsupported type ${d.type}`);
    }
    const stride = d.isArray ? roundUp(rule.size, 16) : rule.size;

    offset = roundUp(offset, d.isArray ? 16 : rule.align);
    uniforms.set(d.name, { name: d.name, type: d.type, offset, length: d.length, isArray: d.isArray, stride });
    offset += stride * d.length;
  }

  return { uniforms, size: Math.max(16, roundUp(offset, 16)) };
};

const uniformBlock = (uniforms: Iterable<UniformInfo>): string => {
  const members: string[] = [];

  for (const u of uniforms) {
    if (u.isArray) {
      members.push(`${WIDENED[u.type]?.type ?? u.type} ${u.name}[${u.length}];`);
    } else if (u.type === 'bool') {
      members.push(`uint ${u.name};`);
    } else if (u.type === 'mat2') {
      members.push(`vec4 ${u.name};`);
    } else {
      members.push(`${u.type} ${u.name};`);
    }
  }

  return `layout(std140, set = 0, binding = 0) uniform KtUniforms { ${members.join(' ')} };`;
};

const SAMPLER_TYPE = /^([iu]?)sampler(2D|3D|2DArray|Cube)$/u;
const DIMENSIONS: Record<string, SamplerDimension> = { '2D': '2d', '3D': '3d', '2DArray': '2d-array', Cube: 'cube' };
const TEXTURE_CALLS = new Set(['texture', 'textureLod', 'textureGrad', 'textureOffset', 'textureLodOffset', 'textureProj', 'texelFetch', 'texelFetchOffset', 'textureSize']);

const nextSolid = (tokens: readonly string[], from: number): number => {
  let i = from;

  while (isBlank(tokens[i])) {
    i++;
  }

  return i;
};
const previousSolid = (tokens: readonly string[], from: number): number => {
  let i = from;

  while (i >= 0 && isBlank(tokens[i])) {
    i--;
  }

  return i;
};

/** Rewrites names whose storage changed: combined samplers, bool and mat2 uniforms, widened arrays, built-in variables. */
const rewriteBody = (body: string, uniforms: ReadonlyMap<string, UniformInfo>, samplers: ReadonlyMap<string, string>, builtins: Record<string, string>): string => {
  const tokens = tokenize(body);
  const samplerTypes = new Map(samplers);
  /** Closing-bracket index to the text that follows it. */
  const after = new Map<number, string>();
  let out = '';

  // Sampler parameters of functions behave like sampler uniforms inside the function.
  for (let i = 0; i < tokens.length; i++) {
    if (SAMPLER_TYPE.test(tokens[i])) {
      const name = tokens[nextSolid(tokens, i + 1)];

      if (IDENTIFIER.test(name ?? '')) {
        samplerTypes.set(name, tokens[i]);
      }
    }
  }

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    const before = previousSolid(tokens, i - 1);
    const isMember = tokens[before] === '.';
    const parameter = SAMPLER_TYPE.exec(token);

    if (parameter) {
      const at = nextSolid(tokens, i + 1);

      out += `${parameter[1]}texture${parameter[2]} ${tokens[at]}, sampler ${tokens[at]}_kts`;
      i = at;
      continue;
    }
    const samplerType = isMember ? undefined : samplerTypes.get(token);

    if (samplerType) {
      const isCall = tokens[before] === '(' && TEXTURE_CALLS.has(tokens[previousSolid(tokens, before - 1)]);

      out += isCall ? `${samplerType}(${token}, ${token}_kts)` : `${token}, ${token}_kts`;
      continue;
    }
    const uniform = isMember ? undefined : uniforms.get(token);

    if (uniform?.isArray && WIDENED[uniform.type]) {
      const open = nextSolid(tokens, i + 1);
      const index = tokens[open] === '[' ? splitArguments(tokens, open) : null;

      if (index) {
        after.set(index.end, WIDENED[uniform.type].swizzle);
      }
      out += token;
    } else if (uniform?.type === 'bool') {
      out += `(${token} != 0u)`;
    } else if (uniform?.type === 'mat2') {
      out += `mat2(${token}.xy, ${token}.zw)`;
    } else {
      out += isMember ? token : (builtins[token] ?? token);
    }
    out += after.get(i) ?? '';
  }

  return out;
};

const isSamplerType = (type: string): boolean => SAMPLER_TYPE.test(type);
const isIntegerType = (type: string): boolean => /^(?:u?int|[iu]vec\d)$/u.test(type);
const locationsOf = (d: Declaration): number => ({ mat2: 2, mat3: 3, mat4: 4 })[d.type] ?? 1;

const samplerBlock = (samplers: readonly SamplerInfo[], stage: 'isInVertex' | 'isInFragment'): string =>
  samplers
    .filter((s) => s[stage])
    .map((s) => {
      const prefix = { float: '', sint: 'i', uint: 'u' }[s.sampleKind];
      const suffix = { '2d': '2D', '3d': '3D', '2d-array': '2DArray', cube: 'Cube' }[s.dimension];

      return `layout(set = 0, binding = ${s.binding}) uniform ${prefix}texture${suffix} ${s.name}; layout(set = 0, binding = ${s.binding + 1}) uniform sampler ${s.name}_kts;`;
    })
    .join(' ');

/** Gives attributes their locations: explicit ones first (layout or bindAttribLocation), the rest in order. */
const assignLocations = (inputs: readonly Declaration[], bound: ReadonlyMap<string, number>): AttributeInfo[] => {
  const used = new Set<number>();
  const fixed = inputs.map((d) => d.location ?? bound.get(originalName(d.name)) ?? null);

  for (const location of fixed) {
    if (location !== null) {
      used.add(location);
    }
  }

  return inputs.map((d, i) => {
    let location = fixed[i];

    if (location === null) {
      location = 0;
      while (used.has(location)) {
        location++;
      }
      for (let k = 0; k < locationsOf(d); k++) {
        used.add(location + k);
      }
    }

    return { name: d.name, type: d.type, location };
  });
};

const sampleKindOf = (prefix: string): SamplerInfo['sampleKind'] => {
  if (prefix === 'i') {
    return 'sint';
  }

  return prefix === 'u' ? 'uint' : 'float';
};

const collectSamplers = (vertex: StageSource, fragment: StageSource): SamplerInfo[] => {
  const samplers: SamplerInfo[] = [];

  for (const [stage, isVertex] of [
    [vertex, true],
    [fragment, false],
  ] as const) {
    for (const d of stage.uniforms) {
      const m = SAMPLER_TYPE.exec(d.type);
      const known = samplers.find((s) => s.name === d.name);

      if (!m) {
        continue;
      }
      if (d.isArray) {
        throw new Error(`Sampler arrays are not supported ("${d.name}")`);
      }
      if (known) {
        known.isInVertex ||= isVertex;
        known.isInFragment ||= !isVertex;
        continue;
      }
      samplers.push({
        name: d.name,
        dimension: DIMENSIONS[m[2]],
        sampleKind: sampleKindOf(m[1]),
        binding: 1 + samplers.length * 2,
        isInVertex: isVertex,
        isInFragment: !isVertex,
      });
    }
  }

  return samplers;
};

/**
 * The names a shader may use that WGSL has no answer for, or that naga leaves out. `isnan` tests bits because a WGSL
 * compiler may assume that NaN does not occur.
 */
const HELPERS = `bool kt_isnan(float x) { return (floatBitsToUint(x) & 0x7fffffffu) > 0x7f800000u; }
bool kt_isinf(float x) { return (floatBitsToUint(x) & 0x7fffffffu) == 0x7f800000u; }
`;

/** Names that are free in GLSL ES 3.00 but are types or keywords in the Vulkan dialect. They carry a suffix inside the translated source only. */
const TAKEN_NAMES = /\b(sampler|samplerShadow|[iu]?texture(?:1D|2D|3D|2DArray|Cube)|subpassInput|shared|buffer|sample|patch|double)\b/gu;
const TAKEN_SUFFIX = '_ktr';
const freeNames = (source: string): string => source.replace(TAKEN_NAMES, `$1${TAKEN_SUFFIX}`);
const originalName = (name: string): string => (name.endsWith(TAKEN_SUFFIX) ? name.slice(0, -TAKEN_SUFFIX.length) : name);

const COMMON_BUILTINS: Record<string, string> = { isnan: 'kt_isnan', isinf: 'kt_isinf' };

const POINT_MAIN = `void main() {
  kt_main();
  vec2 corner = vec2((gl_VertexIndex == 1 || gl_VertexIndex == 2 || gl_VertexIndex == 4) ? 1.0 : 0.0, (gl_VertexIndex == 2 || gl_VertexIndex == 4 || gl_VertexIndex == 5) ? 1.0 : 0.0);
  vec4 p = gl_Position;
  p.xy += (corner - 0.5) * vec2(2.0, -2.0) * kt_PointSize / ${VIEWPORT_UNIFORM} * p.w;
  kt_PointCoord = corner;
  gl_Position = vec4(p.x, -p.y, (p.z + p.w) * 0.5, p.w);
}`;
const TRIANGLE_MAIN = `void main() {
  kt_main();
  vec4 p = gl_Position;
  gl_Position = vec4(p.x, -p.y, (p.z + p.w) * 0.5, p.w);
}`;

/** WGSL rejects implicit-derivative sampling inside branches on non-uniform values. WebGL allows it (the mip level is then undefined), and the shaders rely on that. */
const WGSL_PREAMBLE = 'diagnostic(off, derivative_uniformity);\n';

export const translateProgram = (
  vertexSource: string,
  fragmentSource: string,
  compile: StageCompiler,
  boundAttributes: ReadonlyMap<string, number> = new Map()
): TranslatedProgram => {
  const vertex = splitDeclarations(freeNames(preprocess(vertexSource)));
  const fragment = splitDeclarations(freeNames(preprocess(fragmentSource)));
  const samplers = collectSamplers(vertex, fragment);
  const plain: Declaration[] = [];

  for (const d of [...vertex.uniforms, ...fragment.uniforms]) {
    if (!isSamplerType(d.type) && !plain.some((p) => p.name === d.name)) {
      plain.push(d);
    }
  }
  plain.push({ name: VIEWPORT_UNIFORM, type: 'vec2', isArray: false, length: 1, isFlat: false, location: null });

  const { uniforms, size } = layoutUniforms(plain);
  const block = uniformBlock(uniforms.values());
  const samplerNames = (stage: StageSource): Map<string, string> => new Map(stage.uniforms.filter((d) => isSamplerType(d.type)).map((d) => [d.name, d.type]));
  const attributes = assignLocations(vertex.inputs, boundAttributes);
  const attributeBlock = attributes.map((a) => `layout(location = ${a.location}) in ${a.type} ${a.name};`).join(' ');

  // The fragment stage decides which varyings exist: WGSL wants every input matched, extra vertex outputs only cost bandwidth.
  const varyingLocations = new Map<string, number>();
  let nextLocation = 0;

  for (const d of fragment.inputs) {
    varyingLocations.set(d.name, nextLocation);
    nextLocation += locationsOf(d) * d.length;
  }
  const declareVarying = (d: Declaration, direction: 'in' | 'out'): string => {
    const location = varyingLocations.get(d.name);
    const array = d.isArray ? `[${d.length}]` : '';

    if (location === undefined) {
      return `${d.type} ${d.name}${array};`;
    }

    return `layout(location = ${location}) ${isIntegerType(d.type) || d.isFlat ? 'flat ' : ''}${direction} ${d.type} ${d.name}${array};`;
  };
  const usesPointCoord = /\bgl_PointCoord\b/u.test(fragment.body);
  const pointLocation = nextLocation;

  const buildVertex = (isPoints: boolean): string => {
    const id = isPoints ? 'int(gl_InstanceIndex)' : 'int(gl_VertexIndex)';
    const body = rewriteBody(vertex.body, uniforms, samplerNames(vertex), {
      ...COMMON_BUILTINS,
      gl_VertexID: id,
      gl_InstanceID: 'int(gl_InstanceIndex)',
      gl_PointSize: 'kt_PointSize',
      main: 'kt_main',
    });
    const pointCoord = usesPointCoord ? `layout(location = ${pointLocation}) out vec2 kt_PointCoord;` : 'vec2 kt_PointCoord;';

    return [
      '#version 450',
      block,
      samplerBlock(samplers, 'isInVertex'),
      attributeBlock,
      vertex.outputs.map((d) => declareVarying(d, 'out')).join(' '),
      pointCoord,
      'float kt_PointSize = 1.0;',
      HELPERS,
      body,
      isPoints ? POINT_MAIN : TRIANGLE_MAIN,
    ].join('\n');
  };

  const outputs = fragment.outputs.map((d, i) => `layout(location = ${d.location ?? i}) out ${d.type} ${d.name};`).join(' ');
  const fragmentGlsl = [
    '#version 450',
    block,
    samplerBlock(samplers, 'isInFragment'),
    fragment.inputs.map((d) => declareVarying(d, 'in')).join(' '),
    usesPointCoord ? `layout(location = ${pointLocation}) in vec2 kt_PointCoord;` : '',
    outputs,
    HELPERS,
    rewriteBody(fragment.body, uniforms, samplerNames(fragment), { ...COMMON_BUILTINS, gl_PointCoord: 'kt_PointCoord' }),
  ].join('\n');

  const run = (source: string, stage: 'vertex' | 'fragment'): string => {
    try {
      return WGSL_PREAMBLE + compile(source, stage);
    } catch (error) {
      throw new Error(`${stage} shader: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  };
  let pointVertex: string | null = null;

  return {
    uniforms: new Map([...uniforms.values()].map((u) => [originalName(u.name), { ...u, name: originalName(u.name) }])),
    uniformSize: size,
    samplers: samplers.map((s) => ({ ...s, name: originalName(s.name) })),
    attributes: attributes.map((a) => ({ ...a, name: originalName(a.name) })),
    outputCount: Math.max(1, fragment.outputs.length),
    vertex: run(buildVertex(false), 'vertex'),
    pointVertex: () => {
      pointVertex ??= run(buildVertex(true), 'vertex');

      return pointVertex;
    },
    fragment: run(fragmentGlsl, 'fragment'),
  };
};
