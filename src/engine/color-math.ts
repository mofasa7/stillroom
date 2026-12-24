/** Independent SDR methods, not Adobe implementations. See docs/color-pipeline.md. */
export function curveSlopes(y: number[]): number[] {
  const d = y.slice(1).map((v, i) => (v - y[i]) * 4);
  const endpoint = (a: number, b: number) => {
    const m = (3 * a - b) / 2;
    return Math.sign(m) !== Math.sign(a)
      ? 0
      : Math.sign(a) !== Math.sign(b) && Math.abs(m) > 3 * Math.abs(a)
        ? 3 * a
        : m;
  };
  return [
    endpoint(d[0], d[1]),
    ...d.slice(1).map((v, i) => (d[i] * v <= 0 ? 0 : (2 * d[i] * v) / (d[i] + v))),
    endpoint(d[3], d[2]),
  ];
}

/** Fixed-x PCHIP; preserves local extrema without spline overshoot. */
export function evaluateCurve(y: number[], m: number[], x: number): number {
  if (x < 0) return y[0] + x * m[0];
  if (x > 1) return y[4] + (x - 1) * m[4];
  const i = Math.min(3, Math.floor(x * 4)),
    t = x * 4 - i,
    t2 = t * t,
    t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * y[i] +
    ((t3 - 2 * t2 + t) * m[i]) / 4 +
    (-2 * t3 + 3 * t2) * y[i + 1] +
    ((t3 - t2) * m[i + 1]) / 4
  );
}

type Matrix = number[];
const multiply = (a: Matrix, b: Matrix): Matrix =>
  Array.from({ length: 9 }, (_, n) => {
    const r = Math.floor(n / 3),
      c = n % 3;
    return a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6];
  });
const vector = (a: Matrix, v: number[]) =>
  [0, 1, 2].map((r) => a[r * 3] * v[0] + a[r * 3 + 1] * v[1] + a[r * 3 + 2] * v[2]);
const rgbXYZ = [
  0.4124564, 0.3575761, 0.1804375, 0.2126729, 0.7151522, 0.072175, 0.0193339, 0.119192, 0.9503041,
];
const xyzRGB = [
  3.2404542, -1.5371385, -0.4985314, -0.969266, 1.8760108, 0.041556, 0.0556434, -0.2040259,
  1.0572252,
];
const bradford = [0.8951, 0.2664, -0.1614, -0.7502, 1.7135, 0.0367, 0.0389, -0.0685, 1.0296];
const bradfordInverse = [
  0.9869929, -0.1470543, 0.1599627, 0.4323053, 0.5183603, 0.0492912, -0.0085287, 0.0400428,
  0.9684867,
];
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function daylight(k: number) {
  const x =
    k <= 7000
      ? -4.607e9 / k ** 3 + 2.9678e6 / k ** 2 + 0.09911e3 / k + 0.244063
      : -2.0064e9 / k ** 3 + 1.9018e6 / k ** 2 + 0.24748e3 / k + 0.23704;
  return [x, -3 * x * x + 2.87 * x - 0.275];
}
// Relative rendered-image correction, NOT camera Kelvin or Lightroom slider calibration.
export function whiteBalanceMatrix(temperature: number, tint: number): number[] {
  if (temperature === 0 && tint === 0) return identity.slice();
  const base = daylight(6504),
    target = daylight(1e6 / (1e6 / 6504 + temperature * 0.65));
  const x = 0.3127 + target[0] - base[0],
    y = 0.329 + target[1] - base[1] - tint * 0.00025;
  const sourceCone = vector(bradford, [0.3127 / 0.329, 1, (1 - 0.3127 - 0.329) / 0.329]);
  const destCone = vector(bradford, [x / y, 1, (1 - x - y) / y]);
  const scale = identity.map((v, i) => (v ? destCone[i / 4] / sourceCone[i / 4] : 0));
  const m = multiply(
    xyzRGB,
    multiply(bradfordInverse, multiply(scale, multiply(bradford, rgbXYZ))),
  );
  // WebGL uniforms use column-major order.
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

export function tonalKnots(highlights: number, shadows: number) {
  const h = highlights / 100,
    s = shadows / 100;
  return [
    0,
    0.25 + s * 0.12,
    0.5 + s * 0.035 + h * 0.035,
    0.75 + h * 0.12,
    1 + Math.min(h, 0) * 0.18,
  ];
}
