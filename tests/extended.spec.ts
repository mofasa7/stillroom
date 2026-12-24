import { test, expect } from '@playwright/test';

test('30-second clip streams to disk and retains all 720 frames', async ({ page }) => {
  await page.goto('/');
  const report = await page.evaluate(async () => {
    const m = await import('/src/engine/testing.ts');
    const { makeDemo } = await import('/src/engine/demo.ts');
    const { exportVideo } = await import('/src/engine/export.ts');
    const { neutral } = await import('/src/engine/settings.ts');
    const file = await makeDemo(false, 30, false, 320);
    let observations = 0,
      maxHeap = 0;
    const baseline = (performance as any).memory?.usedJSHeapSize ?? 0;
    const r = await exportVideo(
      file,
      { ...neutral(), contrast: 15, temperature: 10 },
      { format: 'webm', maxHeight: 0, quality: 'high' },
      new AbortController().signal,
      () => {
        observations++;
        maxHeap = Math.max(maxHeap, (performance as any).memory?.usedJSHeapSize ?? 0);
      },
    );
    const input = new m.Input({ formats: m.ALL_FORMATS, source: new m.BlobSource(r.blob) }),
      v = (await input.getPrimaryVideoTrack())!;
    let frames = 0;
    for await (const packet of new m.EncodedPacketSink(v).packets()) frames++;
    const report = {
      frames,
      processed: r.frames,
      duration: await input.computeDuration(),
      audioTracks: (await input.getAudioTracks()).length,
      observations,
      heapGrowthMB: (maxHeap - baseline) / 1024 / 1024,
      bytes: r.blob.size,
    };
    input.dispose();
    await r.cleanup();
    return report;
  });
  expect(report.frames).toBe(720);
  expect(report.processed).toBe(720);
  expect(report.audioTracks).toBe(1);
  expect(Math.abs(report.duration - 30)).toBeLessThan(0.05);
  expect(report.observations).toBeGreaterThan(700);
  expect(report.heapGrowthMB).toBeLessThan(100);
  console.log('Longer clip', report);
});

test('hue wrap, gradient continuity, white/black endpoints and photo encodings', async ({
  page,
}) => {
  await page.goto('/');
  const report = await page.evaluate(async () => {
    const { GradingRenderer } = await import('/src/engine/renderer.ts');
    const { neutral } = await import('/src/engine/settings.ts');
    const { exportPhoto } = await import('/src/engine/export.ts');
    const source = document.createElement('canvas');
    source.width = 512;
    source.height = 32;
    const ctx = source.getContext('2d')!;
    for (let x = 0; x < 512; x++) {
      ctx.fillStyle = `rgb(${x / 2},${x / 2},${x / 2})`;
      ctx.fillRect(x, 0, 1, 16);
      ctx.fillStyle = `hsl(${350 + (x / 512) * 20} 65% 50%)`;
      ctx.fillRect(x, 16, 1, 16);
    }
    const canvas = new OffscreenCanvas(512, 32),
      r = new GradingRenderer(canvas),
      copy = new OffscreenCanvas(512, 32),
      c = copy.getContext('2d')!;
    const s = neutral();
    s.mixer[0] = { hue: 25, saturation: 25, luminance: 20 };
    r.render(source, 512, 32, s);
    c.drawImage(canvas, 0, 0);
    const pixels = c.getImageData(0, 0, 512, 32).data;
    let maxStep = 0;
    for (let x = 1; x < 512; x++)
      for (let ch = 0; ch < 3; ch++) {
        const i = (20 * 512 + x) * 4 + ch;
        maxStep = Math.max(maxStep, Math.abs(pixels[i] - pixels[i - 4]));
      }
    r.render(source, 512, 32, {
      ...neutral(),
      highlights: -65,
      shadows: 50,
      whites: 20,
      blacks: -10,
    });
    c.drawImage(canvas, 0, 0);
    const gradient = c.getImageData(0, 0, 512, 16).data;
    let reversals = 0,
      jump = 0;
    for (let x = 1; x < 512; x++) {
      const d = gradient[x * 4] - gradient[(x - 1) * 4];
      if (d < 0) reversals++;
      jump = Math.max(jump, Math.abs(d));
    }
    const image = new Image();
    image.src = source.toDataURL();
    await image.decode();
    const formats = [];
    for (const format of ['png', 'jpeg'] as const) {
      const blob = await exportPhoto(image, s, format, 0.95);
      const decoded = await createImageBitmap(blob);
      formats.push({ type: blob.type, width: decoded.width, height: decoded.height });
      decoded.close();
    }
    r.dispose();
    return { maxStep, reversals, jump, formats };
  });
  expect(report.maxStep).toBeLessThan(5);
  expect(report.reversals).toBe(0);
  expect(report.jump).toBeLessThan(5);
  expect(report.formats).toEqual([
    { type: 'image/png', width: 512, height: 32 },
    { type: 'image/jpeg', width: 512, height: 32 },
  ]);
  console.log('Color continuity', report);
});

test('portrait orientation exports without stretching', async ({ page }) => {
  await page.goto('/');
  const report = await page.evaluate(async () => {
    const m = await import('/src/engine/testing.ts');
    const { exportVideo } = await import('/src/engine/export.ts');
    const { neutral } = await import('/src/engine/settings.ts');
    const c = new OffscreenCanvas(320, 180),
      ctx = c.getContext('2d')!;
    ctx.fillStyle = '#bb512c';
    ctx.fillRect(0, 0, 160, 180);
    ctx.fillStyle = '#448ea0';
    ctx.fillRect(160, 0, 160, 180);
    const target = new m.BufferTarget(),
      out = new m.Output({ format: new m.Mp4OutputFormat(), target });
    const source = new m.CanvasSource(c, { codec: 'avc', quality: new m.Quality('high') });
    out.addVideoTrack(source, { rotation: 90 });
    await out.start();
    for (let i = 0; i < 12; i++) await source.add(i / 12, 1 / 12);
    source.close();
    await out.finalize();
    const file = new File([target.buffer!], 'portrait.mp4', { type: 'video/mp4' });
    const r = await exportVideo(
      file,
      neutral(),
      { format: 'webm', maxHeight: 0, quality: 'high' },
      new AbortController().signal,
      () => {},
    );
    const input = new m.Input({ formats: m.ALL_FORMATS, source: new m.BlobSource(r.blob) });
    const v = (await input.getPrimaryVideoTrack())!;
    const sample = await new m.VideoSampleSink(v).getSample(0);
    const stage = new OffscreenCanvas(180, 320),
      s = stage.getContext('2d')!;
    sample!.draw(s, 0, 0);
    const top = Array.from(s.getImageData(90, 50, 1, 1).data),
      bottom = Array.from(s.getImageData(90, 270, 1, 1).data);
    sample!.close();
    input.dispose();
    const result = { width: r.width, height: r.height, top, bottom };
    await r.cleanup();
    return result;
  });
  expect(report.width).toBe(180);
  expect(report.height).toBe(320);
  expect(report.top[0]).toBeGreaterThan(report.top[2]);
  expect(report.bottom[2]).toBeGreaterThan(report.bottom[0]);
  console.log('Rotation', report);
});

test('unavailable encoders fail clearly without omitting audio or leaving temporary files', async ({
  page,
}) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const { makeDemo } = await import('/src/engine/demo.ts');
    const { exportVideo } = await import('/src/engine/export.ts');
    const { neutral } = await import('/src/engine/settings.ts');
    const file = await makeDemo(false, 1, false, 320);
    const original = VideoEncoder.isConfigSupported;
    VideoEncoder.isConfigSupported = async (config) => ({ supported: false, config });
    let error = '';
    try {
      await exportVideo(
        file,
        neutral(),
        { format: 'mp4', maxHeight: 0, quality: 'high' },
        new AbortController().signal,
        () => {},
      );
    } catch (e) {
      error = String(e);
    } finally {
      VideoEncoder.isConfigSupported = original;
    }
    const root = await navigator.storage.getDirectory();
    const entries = [];
    for await (const key of root.keys()) entries.push(key);
    return { error, entries };
  });
  expect(result.error).toContain('avc encoder unavailable');
  expect(result.error).toContain('No audio has been omitted');
  expect(result.entries).toEqual([]);
});
