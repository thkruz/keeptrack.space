# Basis Universal transcoder

`basis_transcoder.js` and `basis_transcoder.wasm` are unmodified files from the
`three@0.187.0` npm distribution, `examples/jsm/libs/basis/`. They are the Basis Universal
runtime, licensed under Apache-2.0 (see LICENSE), not the Three.js renderer.

Upstream: https://github.com/BinomialLLC/basis_universal
Distribution: https://www.npmjs.com/package/three/v/0.187.0

These two version-matched files are served locally and loaded lazily in `glbDecodeWorker`.
Do not update just one file. Verify KTX2 UASTC/ETC1S transcoding, sRGB/linear maps,
full mip chains, compressed uploads and the RGBA fallback when updating them.
