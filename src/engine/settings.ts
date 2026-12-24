export const bands = [
  'Red',
  'Orange',
  'Yellow',
  'Green',
  'Aqua',
  'Blue',
  'Purple',
  'Magenta',
] as const;
export const bandColors = [
  '#ed6463',
  '#e7a064',
  '#e0ce6d',
  '#88b775',
  '#64c1bb',
  '#7298df',
  '#a18bd2',
  '#d78ab9',
];
export type Basic =
  | 'exposure'
  | 'contrast'
  | 'highlights'
  | 'shadows'
  | 'whites'
  | 'blacks'
  | 'temperature'
  | 'tint'
  | 'vibrance'
  | 'saturation';
export type Point = { x: number; y: number };
export type Settings = Record<Basic, number> & {
  curve: Point[];
  mixer: { hue: number; saturation: number; luminance: number }[];
};
export function neutral(): Settings {
  return {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    temperature: 0,
    tint: 0,
    vibrance: 0,
    saturation: 0,
    curve: [
      { x: 0, y: 0 },
      { x: 0.25, y: 0.25 },
      { x: 0.5, y: 0.5 },
      { x: 0.75, y: 0.75 },
      { x: 1, y: 1 },
    ],
    mixer: bands.map(() => ({ hue: 0, saturation: 0, luminance: 0 })),
  };
}
export function sanitize(value: Settings): Settings {
  const result = neutral();
  for (const key of Object.keys(result) as (keyof Settings)[]) {
    if (key === 'curve' || key === 'mixer') continue;
    const n = Number(value[key]);
    result[key] = Number.isFinite(n)
      ? Math.max(key === 'exposure' ? -5 : -100, Math.min(key === 'exposure' ? 5 : 100, n))
      : 0;
  }
  if (Array.isArray(value.curve) && value.curve.length === 5)
    result.curve = value.curve.map((p, i) => ({
      x: i / 4,
      y: Number.isFinite(p.y) ? Math.max(0, Math.min(1, p.y)) : i / 4,
    }));
  if (Array.isArray(value.mixer) && value.mixer.length === 8)
    result.mixer = value.mixer.map(
      (v) =>
        Object.fromEntries(
          ['hue', 'saturation', 'luminance'].map((k) => [
            k,
            Number.isFinite(v[k as keyof typeof v])
              ? Math.max(-100, Math.min(100, v[k as keyof typeof v]))
              : 0,
          ]),
        ) as Settings['mixer'][number],
    );
  return result;
}
