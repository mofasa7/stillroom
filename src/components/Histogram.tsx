import { forwardRef } from 'react';
export const Histogram = forwardRef<HTMLCanvasElement>(function Histogram(_, ref) {
  return (
    <section className="histogram">
      <div className="subtle-row">
        <span>Histogram</span>
        <span>
          <i className="dot red" />
          <i className="dot green" />
          <i className="dot blue" /> RGB
        </span>
      </div>
      <canvas ref={ref} width="288" height="80" aria-label="RGB histogram of the displayed frame" />
      <div className="histogram-scale">
        <span>Shadows</span>
        <span>Midtones</span>
        <span>Highlights</span>
      </div>
    </section>
  );
});
const scratch = document.createElement('canvas');
scratch.width = 192;
scratch.height = 108;
export function drawHistogram(source: HTMLCanvasElement, target: HTMLCanvasElement) {
  const ctx = scratch.getContext('2d', { willReadFrequently: true })!,
    out = target.getContext('2d')!;
  ctx.drawImage(source, 0, 0, 192, 108);
  const data = ctx.getImageData(0, 0, 192, 108).data;
  const bins = [new Float32Array(128), new Float32Array(128), new Float32Array(128)];
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;
    for (let c = 0; c < 3; c++) bins[c][data[i + c] >> 1]++;
  }
  const max = Math.max(1, ...bins.flatMap((b) => Array.from(b)));
  out.clearRect(0, 0, 288, 80);
  out.globalCompositeOperation = 'screen';
  bins.forEach((b, c) => {
    out.beginPath();
    out.moveTo(0, 80);
    for (let i = 0; i < 128; i++) out.lineTo((i / 127) * 288, 80 - Math.sqrt(b[i] / max) * 74);
    out.lineTo(288, 80);
    out.closePath();
    out.fillStyle = ['#ad55585c', '#75a78366', '#668bbe77'][c];
    out.strokeStyle = ['#b76b6c', '#80b18b', '#779dcc'][c];
    out.fill();
    out.stroke();
  });
  out.globalCompositeOperation = 'source-over';
}
