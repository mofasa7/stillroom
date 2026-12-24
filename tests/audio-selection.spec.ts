import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

test('standard audio exports by default in the UI, while the all-tracks API stays strict', async ({
  page,
}) => {
  await page.goto('/');
  const report = await page.evaluate(async () => {
    const m = await import('/src/engine/testing.ts');
    const { exportVideo } = await import('/src/engine/export.ts');
    const { inspectAudioTracks } = await import('/src/engine/audio.ts');
    const { neutral } = await import('/src/engine/settings.ts');
    const canvas = new OffscreenCanvas(320, 180);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#356a85';
    ctx.fillRect(0, 0, 320, 180);
    const target = new m.BufferTarget();
    const output = new m.Output({ format: new m.Mp4OutputFormat(), target });
    const video = new m.CanvasSource(canvas, { codec: 'avc', quality: new m.Quality('high') });
    const audio1 = new m.AudioBufferSource({ codec: 'aac', quality: new m.Quality('high') });
    const audio2 = new m.AudioBufferSource({ codec: 'aac', quality: new m.Quality('high') });
    output.addVideoTrack(video);
    output.addAudioTrack(audio1);
    output.addAudioTrack(audio2);
    await output.start();
    const sound = new AudioBuffer({ length: 48000, numberOfChannels: 1, sampleRate: 48000 });
    const data = sound.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = 0.1 * Math.sin((i / 48000) * 2 * Math.PI * 440);
    await Promise.all([
      audio1.add(sound),
      audio2.add(sound),
      (async () => {
        for (let i = 0; i < 12; i++) await video.add(i / 12, 1 / 12);
      })(),
    ]);
    video.close();
    audio1.close();
    audio2.close();
    await output.finalize();
    // Keep the real encoded fixture, but mark its second audio sample entry as
    // unknown. The test does not pretend these bytes encode actual APAC audio.
    const bytes = new Uint8Array(target.buffer!);
    let count = 0;
    for (let i = 0; i < bytes.length - 4; i++)
      if (bytes[i] === 109 && bytes[i + 1] === 112 && bytes[i + 2] === 52 && bytes[i + 3] === 97) {
        count++;
        if (count === 2) {
          bytes.set([97, 112, 97, 99], i);
          const end = i - 4 + new DataView(bytes.buffer).getUint32(i - 4);
          for (let j = i + 4; j < end - 4; j++) {
            if (
              bytes[j] === 101 &&
              bytes[j + 1] === 115 &&
              bytes[j + 2] === 100 &&
              bytes[j + 3] === 115
            )
              bytes.set([102, 114, 101, 101], j);
          }
          break;
        }
      }
    if (count !== 2) throw new Error('Fixture did not contain two audio sample entries');
    const file = new File([bytes], 'auxiliary.mov');
    const input = new m.Input({ formats: m.ALL_FORMATS, source: new m.BlobSource(file) });
    const info = await inspectAudioTracks(input);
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
    }
    const selected = info.find((t) => t.codec === 'aac')!;
    if (!selected) throw new Error('Expected readable AAC soundtrack');
    const result = await exportVideo(
      file,
      neutral(),
      { format: 'mp4', maxHeight: 0, quality: 'high', audioTrackId: 'compatible' },
      new AbortController().signal,
      () => {},
    );
    const exported = new m.Input({ formats: m.ALL_FORMATS, source: new m.BlobSource(result.blob) });
    const audio = (await exported.getPrimaryAudioTrack())!;
    const sample = await new m.AudioSampleSink(audio).getSample(0.5);
    const pcm = sample!.toAudioBuffer().getChannelData(0);
    const rms = Math.sqrt(pcm.reduce((s, v) => s + v * v, 0) / pcm.length);
    sample!.close();
    const report = {
      error,
      codec: await audio.getCodec(),
      tracks: (await exported.getAudioTracks()).length,
      excluded: result.excludedAudioTracks,
      frames: result.frames,
      rms,
    };
    exported.dispose();
    input.dispose();
    await result.cleanup();
    const root = await navigator.storage.getDirectory();
    const temporaryFiles = [];
    for await (const name of root.keys()) temporaryFiles.push(name);
    return { ...report, temporaryFiles, sourceBytes: Array.from(bytes) };
  });
  expect(report.error).toContain('APAC spatial audio');
  expect(report.error).toContain('Track 1 · AAC');
  expect(report.error).not.toContain('discarded_by_user');
  expect(report.codec).toBe('aac');
  expect(report.tracks).toBe(1);
  expect(report.excluded).toBe(1);
  expect(report.frames).toBe(12);
  expect(report.rms).toBeGreaterThan(0.02);
  expect(report.temporaryFiles).toEqual([]);
  await page.getByTestId('media-input').setInputFiles({
    name: 'auxiliary.mov',
    mimeType: 'video/quicktime',
    buffer: Buffer.from(report.sourceBytes),
  });
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByLabel('Export audio', { exact: true })).toHaveValue('compatible');
  await expect(
    page.getByLabel('Export audio', { exact: true }).locator('option[value="all"]'),
  ).toHaveJSProperty('disabled', true);
  await expect(page.getByText(/APAC spatial audio is not included/)).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export & download', exact: true }).click();
  await download;
  await expect(page.getByText(/selected audio preserved/)).toBeVisible();
  await expect(page.locator('.export-error')).toHaveCount(0);
  await page.getByRole('button', { name: 'Close export' }).click();
  // A source with no readable soundtrack must never become a silent success.
  const unknownBytes = await page.evaluate((source) => {
    const bytes = new Uint8Array(source);
    for (let i = 0; i < bytes.length - 4; i++) {
      if (bytes[i] === 109 && bytes[i + 1] === 112 && bytes[i + 2] === 52 && bytes[i + 3] === 97) {
        bytes.set([97, 112, 97, 99], i);
        const end = i - 4 + new DataView(bytes.buffer).getUint32(i - 4);
        for (let j = i + 4; j < end - 4; j++) {
          if (
            bytes[j] === 101 &&
            bytes[j + 1] === 115 &&
            bytes[j + 2] === 100 &&
            bytes[j + 3] === 115
          )
            bytes.set([102, 114, 101, 101], j);
        }
        break;
      }
    }
    return Array.from(bytes);
  }, report.sourceBytes);
  await page.getByTestId('media-input').setInputFiles({
    name: 'unreadable.mov',
    mimeType: 'video/quicktime',
    buffer: Buffer.from(unknownBytes),
  });
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Export & download', exact: true })).toBeDisabled();
  await expect(page.getByText('Audio needs conversion before export')).toBeVisible();
});

test('user clip exports on the first attempt with default AAC audio and a larger portrait preview', async ({
  page,
}) => {
  test.skip(
    !process.env.STILLROOM_TEST_VIDEO,
    'Set STILLROOM_TEST_VIDEO to a local reproduction file.',
  );
  test.setTimeout(600_000);
  await page.goto('/');
  await page.getByTestId('media-input').setInputFiles(process.env.STILLROOM_TEST_VIDEO!);
  await expect(page.getByRole('button', { name: 'Export', exact: true })).toBeEnabled({
    timeout: 30_000,
  });
  const preview = await page.getByTestId('preview').boundingBox();
  expect(preview!.height).toBeGreaterThan(650);
  expect(preview!.width / preview!.height).toBeCloseTo(1080 / 1920, 2);
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  await page.getByLabel('Export format', { exact: true }).selectOption('mp4');
  await page.getByLabel('Export quality', { exact: true }).selectOption('very-high');
  const audio = page.getByLabel('Export audio', { exact: true });
  await expect(audio).toHaveValue('compatible');
  await expect(page.getByText(/APAC spatial audio is not included/)).toBeVisible();
  const downloadPromise = page.waitForEvent('download', { timeout: 540_000 });
  await page.getByRole('button', { name: 'Export & download' }).click();
  const download = await downloadPromise;
  await mkdir('artifacts', { recursive: true });
  const destination = resolve('artifacts/IMG_4151-aac-export.mp4');
  await download.saveAs(destination);
  await expect(page.getByText(/selected audio preserved/)).toBeVisible();
  // Inspect the actual saved output and source using browser decoders.
  await page.evaluate(() => {
    for (const id of ['test-source', 'test-result']) {
      const input = document.createElement('input');
      input.type = 'file';
      input.id = id;
      document.body.append(input);
    }
  });
  await page.locator('#test-source').setInputFiles(process.env.STILLROOM_TEST_VIDEO!);
  await page.locator('#test-result').setInputFiles(destination);
  const report = await page.evaluate(async () => {
    const m = await import('/src/engine/testing.ts');
    const open = (id: string) =>
      new m.Input({
        formats: m.ALL_FORMATS,
        source: new m.BlobSource((document.getElementById(id) as HTMLInputElement).files![0]),
      });
    const source = open('test-source'),
      output = open('test-result');
    const sv = (await source.getPrimaryVideoTrack())!,
      ov = (await output.getPrimaryVideoTrack())!;
    const sa = (await source.getAudioTracks()).find((t) => t.number === 1)!,
      oa = (await output.getPrimaryAudioTrack())!;
    const times = async (t: any) => {
      const a = [];
      for await (const p of new m.EncodedPacketSink(t).packets()) a.push(p.timestamp);
      return a.sort((a, b) => a - b);
    };
    const originalTimes = await times(sv),
      exportTimes = await times(ov);
    const a = await new m.AudioSampleSink(sa).getSample(1),
      b = await new m.AudioSampleSink(oa).getSample(1);
    const x = a!.toAudioBuffer().getChannelData(0),
      y = b!.toAudioBuffer().getChannelData(0);
    let error = 0,
      energy = 0;
    for (let i = 0; i < Math.min(x.length, y.length); i++) {
      error += Math.abs(x[i] - y[i]);
      energy += y[i] * y[i];
    }
    a!.close();
    b!.close();
    const report = {
      sourceFrames: originalTimes.length,
      outputFrames: exportTimes.length,
      maxTimestampError: Math.max(...exportTimes.map((t, i) => Math.abs(t - originalTimes[i]))),
      width: await ov.getDisplayWidth(),
      height: await ov.getDisplayHeight(),
      duration: await output.computeDuration(),
      sourceVideoDuration: await sv.computeDuration(),
      audioTracks: (await output.getAudioTracks()).length,
      audioCodec: await oa.getCodec(),
      sourceAudioDuration: await sa.computeDuration(),
      audioDuration: await oa.computeDuration(),
      audioError: error / Math.min(x.length, y.length),
      audioRMS: Math.sqrt(energy / y.length),
    };
    source.dispose();
    output.dispose();
    return report;
  });
  console.log('Actual IMG_4151 export', JSON.stringify(report));
  expect(report.outputFrames).toBe(report.sourceFrames);
  expect(report.maxTimestampError).toBeLessThan(0.002);
  expect(report.width).toBe(1080);
  expect(report.height).toBe(1920);
  expect(report.audioTracks).toBe(1);
  expect(report.audioCodec).toBe('aac');
  expect(Math.abs(report.audioDuration - report.sourceAudioDuration)).toBeLessThan(0.03);
  expect(report.audioRMS).toBeGreaterThan(0);
  expect(report.audioError).toBeLessThan(0.001);
});
