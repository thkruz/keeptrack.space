import { evaluateInteger, layoutUniforms, preprocess, splitDeclarations, tokenize, translateProgram, VIEWPORT_UNIFORM } from '@app/engine/rendering/webgpu/glsl-translator';

const squash = (source: string): string => source.replace(/\s+/gu, ' ').trim();

describe('tokenize', () => {
  it('keeps multi-character operators and float literals whole', () => {
    expect(tokenize('a<<=2;b+=1.5e-3f&&.5')).toEqual(['a', '<<=', '2', ';', 'b', '+=', '1.5e-3f', '&&', '.5']);
  });

  it('keeps whitespace, so joining the tokens gives the source back', () => {
    const source = 'void main() {\n  x++;\n}';

    expect(tokenize(source).join('')).toBe(source);
    expect(tokenize('')).toEqual([]);
  });
});

describe('evaluateInteger', () => {
  it.each([
    ['1 + 2 * 3', 7],
    ['(1 + 2) * 3', 9],
    ['10 - 4 - 3', 3],
    ['7 / 2', 3],
    ['-7 / 2', -3],
    ['7 % 4', 3],
    ['(8 / (2 + 2)) * 5', 10],
    ['1 << 4', 16],
    ['32 >> 2', 8],
    ['6 & 3', 2],
    ['6 | 3', 7],
    ['6 ^ 3', 5],
    ['2 == 2', 1],
    ['2 != 2', 0],
    ['1 < 2', 1],
    ['1 > 2', 0],
    ['2 <= 2', 1],
    ['1 >= 2', 0],
    ['1 || 0 && 0', 1],
    ['!0', 1],
    ['!5', 0],
    ['-(+3)', -3],
    ['0x1F', 31],
    ['0xFFu & 12u', 12],
    ['~5', -6],
  ])('%s is %i', (expression, value) => {
    expect(evaluateInteger(expression)).toBe(value);
  });

  it('reads constants, and counts unknown names as 0', () => {
    expect(evaluateInteger('SIZE * 2 + OTHER', new Map([['SIZE', 8]]))).toBe(16);
  });

  it('gives 0 for an empty expression and NaN for a stray symbol', () => {
    expect(evaluateInteger('')).toBe(0);
    expect(evaluateInteger('?')).toBeNaN();
  });
});

describe('preprocess', () => {
  it('expands object and function macros', () => {
    expect(squash(preprocess('#define N 4\n#define SQ(x) ((x) * (x))\nfloat a[N]; float b = SQ(N + 1);'))).toBe('float a[4]; float b = ((4 + 1) * (4 + 1));');
  });

  it.each([
    ['#define A\n#ifdef A\nyes\n#else\nno\n#endif', 'yes'],
    ['#ifdef A\nyes\n#else\nno\n#endif', 'no'],
    ['#ifndef A\nyes\n#endif', 'yes'],
    ['#define V 2\n#if V == 1\none\n#elif V == 2\ntwo\n#elif V == 2\nagain\n#else\nother\n#endif', 'two'],
    ['#if defined(GL_ES) && __VERSION__ >= 300\nes3\n#endif', 'es3'],
    ['#define A\n#undef A\n#if defined A\nyes\n#else\nno\n#endif', 'no'],
  ])('keeps the live branch of %j', (source, kept) => {
    expect(squash(preprocess(source))).toBe(kept);
  });

  it('keeps a nested branch dead inside a dead one, whatever its condition says', () => {
    const source = '#if 0\n#if 1\na\n#else\nb\n#endif\n#define X 1\n#error never\n#else\n#ifdef X\nc\n#else\nd\n#endif\n#endif\ne';

    expect(squash(preprocess(source))).toBe('d e');
  });

  it('drops comments and joins continued lines', () => {
    expect(squash(preprocess('#define SUM 1 + \\\n 2\nint a = SUM; // tail\n/* block\n */ int b;'))).toBe('int a = 1 + 2; int b;');
  });

  it('throws on a live #error', () => {
    expect(() => preprocess('#error broken')).toThrow('#error broken');
  });
});

describe('splitDeclarations', () => {
  const source = `precision highp float;
const int COUNT = 2 * 2;
uniform highp mat4 uMatrix, uOther;
uniform vec3 uLights[COUNT];
layout(location = 3) in vec2 aUv;
flat out int vKind;
out mediump vec4 vColor;
struct Light { vec3 dir; };
void main() { float x; }`;
  const result = splitDeclarations(source);

  it('takes uniforms out, with array sizes resolved from constants', () => {
    expect(result.uniforms.map((u) => [u.type, u.name, u.isArray, u.length])).toEqual([
      ['mat4', 'uMatrix', false, 1],
      ['mat4', 'uOther', false, 1],
      ['vec3', 'uLights', true, 4],
    ]);
  });

  it('takes inputs and outputs out, with location and flat', () => {
    expect(result.inputs).toMatchObject([{ type: 'vec2', name: 'aUv', location: 3, isFlat: false }]);
    expect(result.outputs).toMatchObject([
      { type: 'int', name: 'vKind', location: null, isFlat: true },
      { type: 'vec4', name: 'vColor', location: null, isFlat: false },
    ]);
  });

  it('leaves constants, structs and functions in the body and drops precision words', () => {
    expect(squash(result.body)).toBe('const int COUNT = 2 * 2; struct Light { vec3 dir; }; void main() { float x; }');
  });

  it('throws on a declarator it cannot read', () => {
    expect(() => splitDeclarations('uniform float a = 1.0;')).toThrow('Cannot read the declaration');
  });
});

describe('layoutUniforms (std140)', () => {
  const declare = (type: string, name: string, length?: number) => ({
    type,
    name,
    length: length ?? 1,
    isArray: length !== undefined,
    isFlat: false,
    location: null,
  });
  const offsets = (...declarations: ReturnType<typeof declare>[]) => {
    const { uniforms, size } = layoutUniforms(declarations);

    return { offsets: [...uniforms.values()].map((u) => u.offset), size };
  };

  it('aligns vec2 to 8 and vec3, vec4 and matrices to 16', () => {
    const result = offsets(
      declare('float', 'a'), // 0..4
      declare('vec2', 'b'), // 8..16
      declare('vec3', 'c'), // 16..28
      declare('float', 'd'), // 28..32, fills the vec3 tail
      declare('float', 'e'), // 32..36
      declare('vec4', 'f'), // 48..64
      declare('mat3', 'g'), // 64..112, three padded columns
      declare('float', 'h'), // 112..116
      declare('mat4', 'i') // 128..192
    );

    expect(result).toEqual({ offsets: [0, 8, 16, 28, 32, 48, 64, 112, 128], size: 192 });
  });

  it('pads array elements to 16 bytes and starts arrays on a 16 byte boundary', () => {
    const { uniforms, size } = layoutUniforms([declare('float', 'a'), declare('float', 'list', 3), declare('float', 'b'), declare('mat4', 'bones', 2)]);

    expect(uniforms.get('list')).toMatchObject({ offset: 16, stride: 16, length: 3 });
    expect(uniforms.get('b')?.offset).toBe(64);
    expect(uniforms.get('bones')).toMatchObject({ offset: 80, stride: 64 });
    expect(size).toBe(208);
  });

  it('rounds the block size up to 16, with 16 as the minimum', () => {
    expect(layoutUniforms([]).size).toBe(16);
    expect(offsets(declare('vec4', 'a'), declare('float', 'b')).size).toBe(32);
  });

  it('rejects a type it has no rule for', () => {
    expect(() => layoutUniforms([declare('mat2x3', 'm')])).toThrow('unsupported type mat2x3');
    expect(() => layoutUniforms([{ ...declare('mat2', 'm'), isArray: true, length: 2 }])).toThrow('unsupported type mat2');
  });
});

describe('translateProgram', () => {
  const VERTEX = `#version 300 es
uniform mat4 uMatrix;
uniform sampler2D uShared;
in vec3 aPosition;
out float vUnused;
out vec3 vColor;
flat out int vKind;
void main() {
  gl_PointSize = 2.0;
  gl_Position = uMatrix * vec4(aPosition, 1.0) + texture(uShared, vec2(0.0));
  vColor = aPosition;
  vKind = gl_VertexID;
}`;
  const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uShared;
uniform usampler2D uIds;
in vec3 vColor;
flat in int vKind;
out vec4 color;
void main() { color = texture(uShared, gl_PointCoord) + vec4(vColor, float(vKind)); }`;

  const translate = (vertex = VERTEX, fragment = FRAGMENT) => {
    const compile = vi.fn((_source: string, stage: 'vertex' | 'fragment') => `// ${stage}`);
    const program = translateProgram(vertex, fragment, compile);

    return { program, compile, vertexGlsl: compile.mock.calls[0][0], fragmentGlsl: compile.mock.calls[1][0] };
  };

  it('gives the two stages matching varying locations in fragment input order', () => {
    const { vertexGlsl, fragmentGlsl } = translate();

    expect(vertexGlsl).toContain('layout(location = 0) out vec3 vColor;');
    expect(fragmentGlsl).toContain('layout(location = 0) in vec3 vColor;');
    expect(vertexGlsl).toContain('layout(location = 1) flat out int vKind;');
    expect(fragmentGlsl).toContain('layout(location = 1) flat in int vKind;');
    // An output the fragment stage does not read is a plain global.
    expect(vertexGlsl).toMatch(/\bfloat vUnused;/u);
    expect(vertexGlsl).not.toContain('out float vUnused');
    // gl_PointCoord takes the location after the varyings.
    expect(vertexGlsl).toContain('layout(location = 2) out vec2 kt_PointCoord;');
    expect(fragmentGlsl).toContain('layout(location = 2) in vec2 kt_PointCoord;');
  });

  it('binds each sampler once, as a texture and sampler pair', () => {
    const { program, vertexGlsl, fragmentGlsl } = translate();

    expect(program.samplers).toEqual([
      { name: 'uShared', dimension: '2d', sampleKind: 'float', binding: 1, isInVertex: true, isInFragment: true },
      { name: 'uIds', dimension: '2d', sampleKind: 'uint', binding: 3, isInVertex: false, isInFragment: true },
    ]);
    expect(fragmentGlsl).toContain('layout(set = 0, binding = 3) uniform utexture2D uIds; layout(set = 0, binding = 4) uniform sampler uIds_kts;');
    expect(vertexGlsl).not.toContain('uIds');
    expect(fragmentGlsl).toContain('texture(sampler2D(uShared, uShared_kts),');
  });

  it('adds the viewport uniform to the block that both stages share', () => {
    const { program, vertexGlsl, fragmentGlsl } = translate();
    const block = `layout(std140, set = 0, binding = 0) uniform KtUniforms { mat4 uMatrix; vec2 ${VIEWPORT_UNIFORM}; };`;

    expect(program.uniforms.get(VIEWPORT_UNIFORM)).toMatchObject({ type: 'vec2', offset: 64 });
    expect(program.uniformSize).toBe(80);
    expect(vertexGlsl).toContain(block);
    expect(fragmentGlsl).toContain(block);
  });

  it('uses the viewport in the point variant only, and compiles that variant once when asked', () => {
    const { program, compile, vertexGlsl } = translate();

    expect(vertexGlsl).not.toContain(`/ ${VIEWPORT_UNIFORM}`);
    expect(compile).toHaveBeenCalledTimes(2);
    program.pointVertex();
    program.pointVertex();
    expect(compile).toHaveBeenCalledTimes(3);
    expect(compile.mock.calls[2][0]).toContain(`kt_PointSize / ${VIEWPORT_UNIFORM} * p.w`);
    expect(compile.mock.calls[2][0]).toContain('int(gl_InstanceIndex)');
  });

  it('reports attributes, honoring explicit and bound locations', () => {
    const vertex = 'layout(location = 0) in vec2 aFixed;\nin mat3 aMatrix;\nin float aBound;\nin float aLast;\nvoid main() {}';
    const program = translateProgram(vertex, 'void main() {}', () => '', new Map([['aBound', 1]]));

    expect(program.attributes.map((a) => [a.name, a.location])).toEqual([
      ['aFixed', 0],
      ['aMatrix', 2],
      ['aBound', 1],
      ['aLast', 5],
    ]);
  });

  it('keeps the original name of a uniform that is a keyword in the translated dialect', () => {
    const { program, fragmentGlsl } = translate('void main() {}', 'uniform float sample;\nout vec4 c;\nvoid main() { c = vec4(sample); }');

    expect(program.uniforms.get('sample')?.name).toBe('sample');
    expect(fragmentGlsl).toContain('vec4(sample_ktr)');
  });

  it('names the stage in a compile error', () => {
    expect(() =>
      translateProgram('void main() {}', 'void main() {}', () => {
        throw new Error('bad token');
      })
    ).toThrow('vertex shader: bad token');
  });
});
