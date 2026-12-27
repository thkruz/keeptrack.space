import { expect, test } from '@playwright/test';

/*
 * Screenshot tests are only worth something when the browser shows the 3D canvas. Some launch settings (for example
 * --disable-gpu-compositing) hide a WebGPU canvas from the page and from screenshots without any error, and a scene
 * picture then records an empty view. This draws a plain color with each API and reads it back from a screenshot.
 */
test('GPU canvases show up in screenshots @baseline @scene @local', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium', 'one browser setup is enough');
  await page.route('**/gpu-canvas-visible', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<body style="margin:0;background:#00f"><canvas id="webgl" width="100" height="100"></canvas><canvas id="webgpu" width="100" height="100"></canvas></body>',
    })
  );
  await page.goto('/gpu-canvas-visible');

  const hasWebGpu = await page.evaluate(async () => {
    const gl = (document.getElementById('webgl') as HTMLCanvasElement).getContext('webgl2');
    const device = await (await navigator.gpu?.requestAdapter())?.requestDevice();
    const context = device ? ((document.getElementById('webgpu') as HTMLCanvasElement).getContext('webgpu') as unknown as GPUCanvasContext | null) : null;

    context?.configure({ device: device!, format: 'bgra8unorm', alphaMode: 'opaque' });
    const draw = () => {
      gl?.clearColor(1, 0, 0, 1);
      gl?.clear(gl.COLOR_BUFFER_BIT);
      if (device && context) {
        const encoder = device.createCommandEncoder();

        encoder
          .beginRenderPass({
            colorAttachments: [{ view: context.getCurrentTexture().createView(), clearValue: [1, 0, 0, 1], loadOp: 'clear', storeOp: 'store' }],
          })
          .end();
        device.queue.submit([encoder.finish()]);
      }
      requestAnimationFrame(draw);
    };

    draw();
    // Two frames, so the first picture has reached the screen.
    await new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve));
    });

    return Boolean(context);
  });

  const centerOf = async (id: string): Promise<number[]> => {
    const png = (await page.locator(`#${id}`).screenshot()).toString('base64');

    return page.evaluate(async (data) => {
      const image = new Image();

      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const context = new OffscreenCanvas(100, 100).getContext('2d')!;

      context.drawImage(image, 0, 0);

      return [...context.getImageData(50, 50, 1, 1).data];
    }, png);
  };
  const expectRed = (pixel: number[], api: string) => {
    // Brave adds a little noise to pixels a page reads back.
    expect(pixel[0], `${api} canvas is missing from screenshots: check the browser launch settings`).toBeGreaterThan(240);
    expect(pixel[2], `${api} canvas is missing from screenshots: check the browser launch settings`).toBeLessThan(15);
  };

  expectRed(await centerOf('webgl'), 'WebGL');
  if (hasWebGpu) {
    expectRed(await centerOf('webgpu'), 'WebGPU');
  }
});
