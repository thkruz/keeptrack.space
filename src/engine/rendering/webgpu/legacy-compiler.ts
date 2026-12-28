import { StageCompiler, TranslatedProgram, translateProgram } from './glsl-translator';

export type ProgramCompiler = (vertex: string, fragment: string, attributes: ReadonlyMap<string, number>) => TranslatedProgram;

const NAGA_FOLDER = 'wasm/naga-31.1.0/';
interface Naga {
  default: (options: { module_or_path: string }) => Promise<unknown>;
  parseGlsl: (source: string, options: { stage: string; defines: Record<string, string> }) => { free: () => void };
  validate: (module: object) => { free: () => void };
  writeWgsl: (module: object, info: object) => string;
}

/** Naga is the shader translator of the wgpu project, compiled to WebAssembly. Only legacy GLSL consumers need it. */
export const loadCompiler = async (installDirectory: string): Promise<ProgramCompiler> => {
  const folder = new URL(`${installDirectory}${NAGA_FOLDER}`, document.baseURI).href;
  const naga = (await import(/* webpackIgnore: true */ `${folder}naga.js`)) as Naga;

  await naga.default({ module_or_path: `${folder}naga_bg.wasm` });

  const compile: StageCompiler = (source, stage) => {
    const module = naga.parseGlsl(source, { stage, defines: {} });

    try {
      const info = naga.validate(module);

      try {
        return naga.writeWgsl(module, info);
      } finally {
        info.free();
      }
    } finally {
      module.free();
    }
  };

  return (vertex, fragment, attributes) => translateProgram(vertex, fragment, compile, attributes);
};
