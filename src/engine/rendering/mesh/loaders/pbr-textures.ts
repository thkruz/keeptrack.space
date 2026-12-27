import type { PbrGpu, PbrSource } from '../pbr-material';

/** Decode asynchronously; retain only GPU images after upload. No work in the draw loop. */
export async function uploadPbrTextures(gl: WebGLRenderingContext, source: PbrSource): Promise<PbrGpu> {
  const textures: WebGLTexture[] = [];
  let pixels = 0;
  let textureBytes = 0;
  const textureFormats: string[] = [];
  const widths: number[] = [];

  try {
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    const maxAnisotropy = anisotropy ? Math.min(8, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 1;

    for (const image of source.textures) {
      if (image.mimeType === 'image/ktx2') {
        const result = image.transcoded;
        if (!result?.levels.length) {
          throw new Error('KTX2 texture was not transcoded by worker');
        }
        widths.push(result.levels[0].width);
        pixels += result.levels[0].width * result.levels[0].height;
        if (pixels > 16 * 1024 * 1024) {
          throw new Error('GLB texture resolution budget exceeded');
        }
        const texture = gl.createTexture();
        if (!texture) {
          throw new Error('Could not allocate KTX2 texture');
        }
        textures.push(texture);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        for (const [level, mip] of result.levels.entries()) {
          if (result.compressed) {
            gl.compressedTexImage2D(gl.TEXTURE_2D, level, result.internalFormat, mip.width, mip.height, 0, mip.data);
          } else {
            gl.texImage2D(gl.TEXTURE_2D, level, result.internalFormat, mip.width, mip.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, mip.data);
          }
          textureBytes += mip.data.byteLength;
        }
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, image.wrapS);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, image.wrapT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, image.minFilter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, image.magFilter);
        if (anisotropy) {
          gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, maxAnisotropy);
        }
        textureFormats.push(result.target);
        continue;
      }
      // biome-ignore lint/performance/noAwaitInLoops: bound decoded image memory to one image at a time
      const bitmap = await createImageBitmap(new Blob([image.bytes as Uint8Array<ArrayBuffer>], { type: image.mimeType }), {
        colorSpaceConversion: 'none',
        premultiplyAlpha: 'none',
        imageOrientation: 'none',
      });
      try {
        widths.push(bitmap.width);
        pixels += bitmap.width * bitmap.height;
        if (bitmap.width > 4096 || bitmap.height > 4096 || pixels > 16 * 1024 * 1024) {
          throw new Error('GLB texture resolution budget exceeded');
        }
        const texture = gl.createTexture();
        if (!texture) {
          throw new Error('Could not allocate GLB texture');
        }
        textures.push(texture);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        // WebGL2 SRGB8_ALPHA8 decodes before filtering/mipmap generation. Data maps stay linear.
        gl.texImage2D(gl.TEXTURE_2D, 0, image.srgb ? 0x8c43 : gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, image.wrapS);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, image.wrapT);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, image.minFilter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, image.magFilter);
        if (image.minFilter >= 9984) {
          gl.generateMipmap(gl.TEXTURE_2D);
        }
        for (let width = bitmap.width, height = bitmap.height; ; width = Math.max(1, width >> 1), height = Math.max(1, height >> 1)) {
          textureBytes += width * height * 4;
          if (image.minFilter < 9984 || (width === 1 && height === 1)) {
            break;
          }
        }
        textureFormats.push(image.srgb ? 'srgb8-alpha8' : 'rgba8');
        if (anisotropy) {
          gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, maxAnisotropy);
        }
      } finally {
        bitmap.close();
      }
    }
    for (const { material } of source.groups) {
      if (material && material.maps[0] >= 0) {
        material.isPatternBase = widths[material.maps[0]] <= 128;
      }
    }
    return { groups: source.groups, textures, textureBytes, textureFormats };
  } catch (error) {
    for (const texture of textures) {
      gl.deleteTexture(texture);
    }
    throw error;
  } finally {
    gl.bindTexture(gl.TEXTURE_2D, null);
  }
}
