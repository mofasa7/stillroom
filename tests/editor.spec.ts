import { test, expect } from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';

test('GPU neutral identity, linear exposure, smooth gradients, hue wrap and finite extremes', async ({
  page,
}) => {
  await page.goto('/');
  const report = await page.evaluate(async () => {
    const { GradingRenderer } = await import('/src/engine/renderer.ts');
    const { neutral } = await import('/src/engine/settings.ts');
    const source = new OffscreenCanvas(256, 24),
      ctx = source.getContext('2d')!;
    const data = ctx.createImageData(256, 24);
    for (let y = 0; y < 24; y++)
      for (let x = 0; x < 256; x++) {
        const i = (y * 256 + x) * 4;
        data.data[i] = x;
        data.data[i + 1] = y < 8 ? x : y < 16 ? 48 : Math.min(255, x + 1);
        data.data[i + 2] = y < 8 ? x : y < 16 ? 23 : 1;
        data.data[i + 3] = 255;
      }
    ctx.putImageData(data, 0, 0);
    const canvas = new OffscreenCanvas(256, 24),
      r = new GradingRenderer(canvas),
      copy = new OffscreenCanvas(256, 24),
      c = copy.getContext('2d')!;
    const render = (s: ReturnType<typeof neutral>) => {
      r.render(source, 256, 24, s);
      c.drawImage(canvas, 0, 0);
      return c.getImageData(0, 0, 256, 24).data;
    };
    const n = render(neutral());
    let maxDiff = 0;
    for (let i = 0; i < n.length; i++) maxDiff = Math.max(maxDiff, Math.abs(n[i] - data.data[i]));
    const exposure = render({ ...neutral(), exposure: 1 });
    const mid = exposure[100 * 4];
    const encode = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
    const decode = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
    const expected = Math.round(encode(decode(100 / 255) * 2) * 255);
    const extreme = neutral();
    for (const key of [
      'exposure',
      'contrast',
      'highlights',
      'shadows',
      'whites',
      'blacks',
      'temperature',
      'tint',
      'vibrance',
      'saturation',
    ])
      extreme[key as 'exposure'] = key === 'exposure' ? 5 : 100;
    extreme.mixer = extreme.mixer.map(() => ({ hue: 100, saturation: 100, luminance: 100 }));
    const out = render(extreme);
    const glError = r.gl.getError();
    const varying = new Set(Array.from(out)).size;
    r.dispose();
    return { maxDiff, mid, expected, glError, varying };
  });
  expect(report.maxDiff).toBeLessThanOrEqual(1);
  expect(Math.abs(report.mid - report.expected)).toBeLessThanOrEqual(1);
  expect(report.glError).toBe(0);
  expect(report.varying).toBeGreaterThan(2);
  console.log('GPU checks', report);
});

test('real VFR exports retain every timestamp, dimensions and audio; decoded frames match grading', async ({
  page,
}) => {
  await page.goto('/');
  const report = await page.evaluate(async () => {
    const m = await import('/src/engine/testing.ts');
    const { makeDemo } = await import('/src/engine/demo.ts');
    const { exportVideo } = await import('/src/engine/export.ts');
    const { neutral } = await import('/src/engine/settings.ts');
    const { GradingRenderer } = await import('/src/engine/renderer.ts');
    const file = await makeDemo(false, 4, true),
      s = {
        ...neutral(),
        exposure: 0.6,
        temperature: 15,
        tint: 8,
        contrast: 18,
        highlights: -25,
        shadows: 20,
        whites: -8,
        blacks: -5,
        vibrance: 22,
        saturation: 8,
        curve: [0, 0.23, 0.52, 0.78, 1].map((y, i) => ({ x: i / 4, y })),
        mixer: neutral().mixer.map((m, i) => ({
          ...m,
          hue: i === 0 ? 10 : 0,
          saturation: i === 2 ? -15 : 0,
          luminance: i === 5 ? -12 : 0,
        })),
      };
    const source = new m.Input({ formats: m.ALL_FORMATS, source: new m.BlobSource(file) });
    const sv = (await source.getPrimaryVideoTrack())!,
      sa = (await source.getPrimaryAudioTrack())!;
    const packets = async (track: any) => {
      const out = [];
      for await (const p of new m.EncodedPacketSink(track).packets())
        out.push({ t: p.timestamp, d: p.duration, n: p.data.byteLength });
      return out.sort((a, b) => a.t - b.t);
    };
    const originals = await packets(sv),
      audioOriginals = await packets(sa),
      reports = [];
    const decoded = [];
    for await (const sample of new m.VideoSampleSink(sv).samples()) {
      decoded.push({ t: sample.timestamp, d: sample.duration });
      sample.close();
    }
    for (const format of ['webm', 'auto'] as const) {
      const result = await exportVideo(
        file,
        s,
        { format, maxHeight: 0, quality: 'very-high' },
        new AbortController().signal,
        () => {},
      );
      const output = new m.Input({ formats: m.ALL_FORMATS, source: new m.BlobSource(result.blob) }),
        v = (await output.getPrimaryVideoTrack())!,
        a = (await output.getPrimaryAudioTrack())!;
      const frames = await packets(v),
        sound = await packets(a);
      const sourceSound = await new m.AudioSampleSink(sa).getSample(1);
      const outputSound = await new m.AudioSampleSink(a).getSample(1);
      const originalPCM = sourceSound!.toAudioBuffer().getChannelData(0),
        exportPCM = outputSound!.toAudioBuffer().getChannelData(0);
      let audioError = 0,
        audioEnergy = 0;
      for (let i = 0; i < Math.min(originalPCM.length, exportPCM.length); i++) {
        audioError += Math.abs(originalPCM[i] - exportPCM[i]);
        audioEnergy += exportPCM[i] * exportPCM[i];
      }
      audioError /= Math.min(originalPCM.length, exportPCM.length);
      audioEnergy = Math.sqrt(audioEnergy / exportPCM.length);
      sourceSound!.close();
      outputSound!.close();
      const one = await new m.VideoSampleSink(sv).getSample(1),
        two = await new m.VideoSampleSink(v).getSample(1);
      const stage = new OffscreenCanvas(960, 540),
        ctx = stage.getContext('2d')!;
      one!.draw(ctx, 0, 0);
      const graded = new OffscreenCanvas(960, 540),
        renderer = new GradingRenderer(graded);
      renderer.render(stage, 960, 540, s);
      ctx.drawImage(graded, 0, 0);
      const expected = ctx.getImageData(0, 0, 960, 540).data;
      two!.draw(ctx, 0, 0);
      const actual = ctx.getImageData(0, 0, 960, 540).data;
      let diff = 0;
      for (let i = 0; i < actual.length; i += 4)
        for (let c = 0; c < 3; c++) diff += Math.abs(actual[i + c] - expected[i + c]);
      reports.push({
        format: result.extension,
        width: await v.getDisplayWidth(),
        height: await v.getDisplayHeight(),
        duration: await output.computeDuration(),
        frames: frames.length,
        audioError,
        audioEnergy,
        originalFrames: originals.length,
        decodedCount: decoded.length,
        missing: originals.filter((p) => !frames.some((q) => Math.abs(p.t - q.t) < 0.002)),
        zeroDuration: decoded.filter((p) => p.d === 0),
        timestampError: Math.max(...frames.map((p, i) => Math.abs(p.t - originals[i].t))),
        audioTracks: (await output.getAudioTracks()).length,
        audioStart: sound[0].t,
        audioEnd: sound.at(-1)!.t + sound.at(-1)!.d,
        originalAudioStart: audioOriginals[0].t,
        originalAudioEnd: audioOriginals.at(-1)!.t + audioOriginals.at(-1)!.d,
        pixelMAE: diff / (960 * 540 * 3),
        bytes: result.blob.size,
      });
      one!.close();
      two!.close();
      renderer.dispose();
      output.dispose();
      await result.cleanup();
    }
    source.dispose();
    return reports;
  });
  for (const r of report) {
    expect(r.width).toBe(960);
    expect(r.height).toBe(540);
    expect(r.frames).toBe(r.originalFrames);
    expect(r.timestampError).toBeLessThan(0.002);
    expect(r.audioTracks).toBe(1);
    expect(r.audioEnergy).toBeGreaterThan(0.01);
    expect(r.audioError).toBeLessThan(0.001);
    expect(Math.abs(r.audioStart - r.originalAudioStart)).toBeLessThan(0.03);
    expect(Math.abs(r.audioEnd - r.originalAudioEnd)).toBeLessThan(0.04);
    expect(Math.abs(r.duration - 4)).toBeLessThan(0.05);
    expect(r.pixelMAE).toBeLessThan(5);
    expect(r.bytes).toBeGreaterThan(1000);
  }
  console.log('Inspected actual exports', JSON.stringify(report));
});

test('silent export, resizing, cancellation and temporary file cleanup', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async () => {
    const m = await import('/src/engine/testing.ts');
    const { makeDemo } = await import('/src/engine/demo.ts');
    const { exportVideo } = await import('/src/engine/export.ts');
    const { neutral } = await import('/src/engine/settings.ts');
    const root = await navigator.storage.getDirectory();
    const entries = async () => {
      const a = [];
      for await (const k of root.keys()) a.push(k);
      return a;
    };
    const before = await entries();
    const file = await makeDemo(true, 4);
    const r = await exportVideo(
      file,
      neutral(),
      { format: 'webm', maxHeight: 480, quality: 'medium' },
      new AbortController().signal,
      () => {},
    );
    const input = new m.Input({ formats: m.ALL_FORMATS, source: new m.BlobSource(r.blob) });
    const audio = (await input.getAudioTracks()).length;
    const dimensions = [r.width, r.height];
    input.dispose();
    await r.cleanup();
    const controller = new AbortController();
    let canceled = false;
    try {
      await exportVideo(
        file,
        neutral(),
        { format: 'webm', maxHeight: 0, quality: 'high' },
        controller.signal,
        (p) => {
          if (p > 0) controller.abort();
        },
      );
    } catch (e) {
      canceled = e instanceof DOMException && e.name === 'AbortError';
    }
    return { audio, dimensions, canceled, before, after: await entries() };
  });
  expect(result.audio).toBe(0);
  expect(result.dimensions).toEqual([854, 480]);
  expect(result.canceled).toBe(true);
  expect(result.after).toEqual(result.before);
  console.log('Cleanup', result);
});

test('video UI plays, grades, seeks, steps, undoes, compares and downloads a real export', async ({
  page,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('/');
  await page.getByRole('button', { name: /Try the motion study/ }).click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Focus preview', exact: true }).click();
  await expect(page.locator('.sidebar')).toBeHidden();
  await expect(page.getByRole('region', { name: 'Video timeline' })).toBeHidden();
  await page.getByRole('button', { name: 'Show adjustments', exact: true }).click();
  await expect(page.locator('.sidebar')).toBeVisible();
  await page.getByRole('button', { name: 'Keyboard shortcuts', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'At your fingertips.' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'At your fingertips.' })).toBeHidden();
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.getByRole('spinbutton', { name: 'Exposure value', exact: true }).fill('1');
  await expect(page.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const timeline = page.getByRole('slider', { name: 'Scrub video' });
  await timeline.fill('1');
  await page.waitForFunction(
    () =>
      Math.abs(document.querySelector('video')!.currentTime - 1) < 0.01 &&
      !document.querySelector('video')!.seeking,
  );
  await page.getByRole('button', { name: 'Next frame', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('video')!.currentTime > 1.02);
  await page.getByRole('button', { name: 'Previous frame', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('video')!.currentTime < 1.02);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Exposure value', exact: true })).toHaveValue(
    '0',
  );
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Exposure value', exact: true })).toHaveValue(
    '1',
  );
  await page.getByRole('button', { name: 'Split comparison' }).click();
  await expect(page.getByRole('slider', { name: 'Comparison divider' })).toBeVisible();
  await page.getByRole('slider', { name: 'Comparison divider' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('slider', { name: 'Comparison divider' })).toHaveAttribute(
    'aria-valuenow',
    '52',
  );
  await page.screenshot({ path: testInfo.outputPath('workspace.png') });
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export & download' }).click();
  const download = await dl;
  await download.saveAs(testInfo.outputPath(download.suggestedFilename()));
  await expect(page.getByText(/ready · audio preserved/)).toBeVisible();
  await page.getByRole('button', { name: 'Close export' }).click();
  await page.getByRole('button', { name: 'Reset all', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Exposure value', exact: true })).toHaveValue(
    '0',
  );
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Exposure value', exact: true })).toHaveValue(
    '1',
  );
  await page.getByRole('button', { name: 'Original', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Original', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(errors).toEqual([]);
});

test('photo full resolution PNG/JPEG and unsupported files', async ({ page }, testInfo) => {
  await page.goto('/');
  const image = await page.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = 720;
    c.height = 480;
    const ctx = c.getContext('2d')!;
    const g = ctx.createLinearGradient(0, 0, 720, 480);
    g.addColorStop(0, '#285f7b');
    g.addColorStop(0.5, '#c7b191');
    g.addColorStop(1, '#df7144');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 720, 480);
    return c.toDataURL();
  });
  await page.getByTestId('media-input').setInputFiles({
    name: 'gradient.png',
    mimeType: 'image/png',
    buffer: Buffer.from(image.split(',')[1], 'base64'),
  });
  await expect(page.getByRole('spinbutton', { name: 'Exposure value', exact: true })).toBeEnabled();
  await expect(page.getByRole('region', { name: 'Video timeline' })).toBeHidden();
  await page.getByRole('button', { name: 'Curve', exact: true }).click();
  await expect(page.locator('.curve')).toBeVisible();
  await page.getByRole('button', { name: 'Light', exact: true }).click();
  await page.getByRole('spinbutton', { name: 'Exposure value', exact: true }).fill('1');
  await page.getByRole('button', { name: 'Reset Exposure', exact: true }).click();
  await expect(page.getByRole('spinbutton', { name: 'Exposure value', exact: true })).toHaveValue(
    '0',
  );
  await page.getByRole('spinbutton', { name: 'Exposure value', exact: true }).fill('0.5');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByLabel('Photo export format').selectOption('png');
  const event = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export & download' }).click();
  const dl = await event;
  const file = testInfo.outputPath('photo.png');
  await dl.saveAs(file);
  const buffer = await fs.readFile(file);
  expect(buffer.readUInt32BE(16)).toBe(720);
  expect(buffer.readUInt32BE(20)).toBe(480);
  await page.getByRole('button', { name: 'Close export' }).click();
  await page.getByTestId('media-input').setInputFiles({
    name: 'broken.mp4',
    mimeType: 'video/mp4',
    buffer: Buffer.from('not a movie'),
  });
  await expect(page.getByRole('alert')).toBeVisible();
});

test('responsive workspace has no horizontal overflow', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Color, with intention.' })).toBeVisible();
  await expect(page).toHaveTitle('Esthete Atelier — Color, with intention.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.screenshot({ path: testInfo.outputPath('mobile.png'), fullPage: true });
});
