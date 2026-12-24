import {
  Output,
  WebMOutputFormat,
  BufferTarget,
  CanvasSource,
  AudioBufferSource,
  Quality,
} from 'mediabunny';
export function drawScene(ctx: CanvasRenderingContext2D, t = 0) {
  const w = ctx.canvas.width,
    h = ctx.canvas.height;
  ctx.save();
  ctx.scale(w / 960, h / 540);
  const sky = ctx.createLinearGradient(0, 0, 0, 540);
  sky.addColorStop(0, '#477c86');
  sky.addColorStop(0.55, '#c2c7b2');
  sky.addColorStop(1, '#e8c396');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 960, 540);
  const glow = ctx.createRadialGradient(695, 160, 20, 695, 160, 180);
  glow.addColorStop(0, '#ffe9c0a0');
  glow.addColorStop(1, '#ffe9c000');
  ctx.fillStyle = glow;
  ctx.fillRect(400, 0, 500, 400);
  ctx.beginPath();
  ctx.arc(695, 160, 41, 0, Math.PI * 2);
  ctx.fillStyle = '#f4ddb4';
  ctx.fill();
  const layers = [
    { y: 290, a: 49, color: '#698d8d', freq: 0.007, phase: 2 },
    { y: 340, a: 76, color: '#456e73', freq: 0.006, phase: 0.5 },
    { y: 400, a: 64, color: '#c29570', freq: 0.006, phase: 2.5 },
    { y: 470, a: 86, color: '#876950', freq: 0.008, phase: 4 },
  ];
  for (const l of layers) {
    ctx.beginPath();
    ctx.moveTo(0, 540);
    for (let x = 0; x <= 960; x += 4)
      ctx.lineTo(
        x,
        l.y + Math.sin(x * l.freq + l.phase + t * 0.045) * l.a + Math.sin(x * 0.017 + l.phase) * 9,
      );
    ctx.lineTo(960, 540);
    ctx.closePath();
    ctx.fillStyle = l.color;
    ctx.fill();
  }
  ctx.fillStyle = '#283e3d';
  for (let i = 0; i < 22; i++) {
    const x = 60 + i * 43,
      y = 426 + Math.sin(x * 0.008 + 4) * 86;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + 8, y - 28 - (i % 3) * 7);
    ctx.lineTo(x + 16, y);
    ctx.fill();
  }
  ctx.restore();
}
export async function makeDemo(
  silent = false,
  seconds = 4,
  vfr = false,
  width = 960,
): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = Math.round((width * 9) / 16);
  const ctx = canvas.getContext('2d')!;
  const target = new BufferTarget();
  const output = new Output({ format: new WebMOutputFormat(), target });
  const source = new CanvasSource(canvas, { codec: 'vp9', quality: new Quality('high') });
  output.addVideoTrack(source);
  let audio: AudioBufferSource | undefined;
  if (!silent) {
    audio = new AudioBufferSource({ codec: 'opus', quality: new Quality('high') });
    output.addAudioTrack(audio);
  }
  await output.start();
  const sound = async () => {
    if (audio) {
      const buffer = new AudioBuffer({
        length: seconds * 48000,
        sampleRate: 48000,
        numberOfChannels: 1,
      });
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        const t = i / 48000;
        data[i] = Math.sin(2 * Math.PI * 220 * t) * 0.035 * Math.min(1, t * 3, (seconds - t) * 3);
      }
      await audio.add(buffer);
      audio.close();
    }
  };
  await Promise.all([
    sound(),
    (async () => {
      let t = 0,
        i = 0;
      while (t < seconds - 1e-6) {
        const d = Math.min(vfr ? (i % 2 ? 1 / 15 : 1 / 30) : 1 / 24, seconds - t);
        drawScene(ctx, t);
        await source.add(t, d);
        t += d;
        i++;
      }
      source.close();
    })(),
  ]);
  await output.finalize();
  return new File(
    [target.buffer!],
    silent ? 'Dunes — silent study.webm' : 'Dunes — motion study.webm',
    { type: 'video/webm' },
  );
}
