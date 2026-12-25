/** Small shaders the WebGPU context needs for itself: clearing part of a target and making mipmaps. */
export const UTILITY_WGSL = /* wgsl */ `
struct Clear { color: vec4f, depth: f32 }
@group(0) @binding(0) var<uniform> clear: Clear;
@group(0) @binding(1) var source: texture_2d<f32>;

fn corner(i: u32) -> vec2f { return vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0; }

@vertex fn vsClear(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(corner(i), clear.depth, 1.0); }
@fragment fn fsClear() -> @location(0) vec4f { return clear.color; }

@vertex fn vsBlit(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(corner(i), 0.0, 1.0); }

// Average of the texels one target pixel covers. An odd size covers three on that axis, weighted, so nothing shifts.
@fragment fn fsMip(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(source));
  let target_ = max(size / 2, vec2i(1));
  let at = floor(p.xy);
  let from_ = at * vec2f(size) / vec2f(target_);
  let to_ = (at + 1.0) * vec2f(size) / vec2f(target_);
  var sum = vec4f(0.0);
  var weight = 0.0;
  for (var y = i32(floor(from_.y)); y < i32(ceil(to_.y)); y++) {
    for (var x = i32(floor(from_.x)); x < i32(ceil(to_.x)); x++) {
      let w = min(vec2f(f32(x), f32(y)) + 1.0, to_) - max(vec2f(f32(x), f32(y)), from_);
      let k = max(w.x, 0.0) * max(w.y, 0.0);
      sum += k * textureLoad(source, min(vec2i(x, y), size - 1), 0);
      weight += k;
    }
  }
  return sum / max(weight, 1e-6);
}
`;

/** The picture is stored bottom row first; this is the one place it is turned over. */
export const PRESENT_WGSL = /* wgsl */ `
@group(0) @binding(0) var picture: texture_2d<f32>;
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(vec2f(f32((i << 1u) & 2u), f32(i & 2u)) * 2.0 - 1.0, 0.0, 1.0);
}
@fragment fn fs(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let height = i32(textureDimensions(picture).y);
  return vec4f(textureLoad(picture, vec2i(i32(p.x), height - 1 - i32(p.y)), 0).rgb, 1.0);
}
`;
