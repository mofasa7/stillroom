import { test, expect } from '@playwright/test';

test('portrait preview uses available height, keeps source aspect, and export actions stay visible', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  const bytes = await page.evaluate(async () => {
    const m = await import('/src/engine/testing.ts');
    const canvas = new OffscreenCanvas(360, 640);
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createLinearGradient(0, 0, 360, 640);
    gradient.addColorStop(0, '#5d8796');
    gradient.addColorStop(1, '#c1967a');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 360, 640);
    ctx.fillStyle = '#f4dfb6';
    ctx.fillRect(0, 0, 36, 36);
    ctx.fillRect(324, 604, 36, 36);
    const target = new m.BufferTarget();
    const output = new m.Output({ format: new m.Mp4OutputFormat(), target });
    const video = new m.CanvasSource(canvas, { codec: 'avc', quality: new m.Quality('high') });
    output.addVideoTrack(video);
    await output.start();
    for (let i = 0; i < 16; i++) await video.add(i / 8, 1 / 8);
    video.close();
    await output.finalize();
    return Array.from(new Uint8Array(target.buffer!));
  });
  await page
    .getByTestId('media-input')
    .setInputFiles({ name: 'portrait.mp4', mimeType: 'video/mp4', buffer: Buffer.from(bytes) });
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  const preview = page.getByTestId('preview');
  const compact = await preview.boundingBox();
  expect(compact!.height).toBeGreaterThan(570);
  expect(compact!.width / compact!.height).toBeCloseTo(360 / 640, 2);
  expect(await page.locator('.stage').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe(
    'rgba(0, 0, 0, 0)',
  );
  await expect(page.getByRole('spinbutton', { name: 'Exposure value', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Expand timeline' }).click();
  const expanded = await preview.boundingBox();
  expect(compact!.height - expanded!.height).toBeGreaterThan(70);
  await page.getByRole('button', { name: 'Compact timeline' }).click();
  await page.getByRole('slider', { name: 'Scrub video' }).fill('1');
  await page.waitForFunction(
    () => Math.abs(document.querySelector('video')!.currentTime - 1) < 0.01,
  );
  await page.getByRole('button', { name: 'Split comparison' }).click();
  await expect(page.getByRole('slider', { name: 'Comparison divider' })).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('portrait-desktop.png') });
  await page.setViewportSize({ width: 1366, height: 650 });
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const action = page.getByRole('button', { name: 'Export & download' });
  await expect(action).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Close export' })).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath('export-laptop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.export-body').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(action).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Close export' })).toBeInViewport();
  await page.getByRole('button', { name: 'Close export' }).click();
  await page.evaluate(() => window.scrollTo(0, 0));
  const mobile = await preview.boundingBox();
  expect(mobile!.width).toBeGreaterThan(330);
  expect(mobile!.width / mobile!.height).toBeCloseTo(360 / 640, 2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: testInfo.outputPath('portrait-mobile.png') });
  await page.setViewportSize({ width: 320, height: 740 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  console.log('Portrait preview sizes', { compact, expanded, mobile });
});
