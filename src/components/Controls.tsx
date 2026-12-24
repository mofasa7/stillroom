import { useRef } from 'react';
import {
  CaretDown,
  Sun,
  Palette,
  SlidersHorizontal,
  BezierCurve,
  ArrowCounterClockwise,
} from '@phosphor-icons/react';
import { bands, bandColors, type Basic, type Settings } from '../engine/settings';
import { curveSlopes, evaluateCurve } from '../engine/color-math';
export function Slider({
  label,
  value,
  onChange,
  min = -100,
  max = 100,
  step = 1,
  className = '',
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
}) {
  return (
    <div className={`slider ${className} ${value !== 0 ? 'is-adjusted' : ''}`}>
      <span className="slider-label">
        {label}
        <span className="slider-value">
          <button
            className="slider-reset"
            aria-label={`Reset ${label}`}
            title={`Reset ${label}`}
            disabled={value === 0}
            onClick={() => onChange(0)}
          >
            <ArrowCounterClockwise size={12} />
          </button>
          <input
            aria-label={`${label} value`}
            type="number"
            min={min}
            max={max}
            step={step}
            value={value}
            onChange={(e) => {
              if (e.target.value !== '' && Number.isFinite(e.target.valueAsNumber))
                onChange(Math.max(min, Math.min(max, e.target.valueAsNumber)));
            }}
          />
        </span>
      </span>
      <input
        aria-label={label}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(+e.target.value)}
        onDoubleClick={() => onChange(0)}
        title="Double-click to reset"
        style={{ '--position': `${((value - min) / (max - min)) * 100}%` } as React.CSSProperties}
      />
    </div>
  );
}
export function Controls({
  settings,
  change,
  selectedBand,
  setSelectedBand,
}: {
  settings: Settings;
  change: (s: Settings) => void;
  selectedBand: number;
  setSelectedBand: (i: number) => void;
}) {
  const drag = useRef<number | null>(null);
  const sections = useRef<HTMLDivElement>(null);
  const basic = (key: Basic, label: string, cls = '') => (
    <Slider
      key={key}
      label={label}
      value={settings[key]}
      onChange={(v) => change({ ...settings, [key]: v })}
      min={key === 'exposure' ? -5 : -100}
      max={key === 'exposure' ? 5 : 100}
      step={key === 'exposure' ? 0.05 : 1}
      className={cls}
    />
  );
  const curvePoint = (event: React.PointerEvent<SVGSVGElement>) => {
    if (drag.current === null) return;
    const r = event.currentTarget.getBoundingClientRect();
    const y = Math.max(0, Math.min(1, 1 - (event.clientY - r.top - 12) / (r.height - 24)));
    change({
      ...settings,
      curve: settings.curve.map((p, i) =>
        i === drag.current ? { ...p, y: Math.round(y * 1000) / 1000 } : p,
      ),
    });
  };
  return (
    <div className="control-sections" ref={sections}>
      <nav className="adjustment-nav" aria-label="Jump to adjustment section">
        {['Light', 'Color', 'Mixer', 'Curve'].map((name, i) => (
          <button
            type="button"
            key={name}
            onClick={() => {
              const section = sections.current?.querySelectorAll('details')[i];
              if (section) {
                section.open = true;
                section.scrollIntoView({ block: 'nearest' });
                section.querySelector('summary')?.focus({ preventScroll: true });
              }
            }}
          >
            {name}
          </button>
        ))}
      </nav>
      <details open>
        <summary>
          <Sun size={18} />
          <span>Light</span>
          <CaretDown size={14} />
        </summary>
        <div className="panel-content">
          {basic('exposure', 'Exposure')}
          {basic('contrast', 'Contrast')}
          <div className="control-gap" />
          {basic('highlights', 'Highlights')}
          {basic('shadows', 'Shadows')}
          {basic('whites', 'Whites')}
          {basic('blacks', 'Blacks')}
        </div>
      </details>
      <details open>
        <summary>
          <Palette size={18} />
          <span>Color</span>
          <CaretDown size={14} />
        </summary>
        <div className="panel-content">
          <div className="subtle-row">
            <span>White balance</span>
            <span>Relative</span>
          </div>
          {basic('temperature', 'Temperature', 'temperature')}
          {basic('tint', 'Tint', 'tint')}
          <div className="control-gap" />
          {basic('vibrance', 'Vibrance')}
          {basic('saturation', 'Saturation')}
        </div>
      </details>
      <details>
        <summary>
          <SlidersHorizontal size={18} />
          <span>Color mixer</span>
          <CaretDown size={14} />
        </summary>
        <div className="panel-content">
          <div className="color-bands">
            {bands.map((b, i) => (
              <button
                key={b}
                aria-label={`${b} channel`}
                title={b}
                aria-pressed={selectedBand === i}
                style={{ '--band': bandColors[i] } as React.CSSProperties}
                onClick={() => setSelectedBand(i)}
              />
            ))}
          </div>
          <div className="subtle-row">
            <span>{bands[selectedBand]}</span>
            <span>Perceptual</span>
          </div>
          {(['hue', 'saturation', 'luminance'] as const).map((key) => (
            <Slider
              key={key}
              label={`${key[0].toUpperCase() + key.slice(1)} · ${bands[selectedBand]}`}
              value={settings.mixer[selectedBand][key]}
              onChange={(v) =>
                change({
                  ...settings,
                  mixer: settings.mixer.map((b, i) =>
                    i === selectedBand ? { ...b, [key]: v } : b,
                  ),
                })
              }
            />
          ))}
        </div>
      </details>
      <details>
        <summary>
          <BezierCurve size={18} />
          <span>Tone curve</span>
          <CaretDown size={14} />
        </summary>
        <div className="panel-content">
          <div className="subtle-row">
            <span>RGB · linked channels</span>
            <button
              className="icon-button small"
              title="Reset tone curve"
              aria-label="Reset tone curve"
              onClick={() =>
                change({ ...settings, curve: settings.curve.map((p) => ({ ...p, y: p.x })) })
              }
            >
              <ArrowCounterClockwise size={14} />
            </button>
          </div>
          <svg
            className="curve"
            viewBox="0 0 264 200"
            role="group"
            aria-label="RGB tone curve"
            onPointerMove={curvePoint}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            {[0, 0.25, 0.5, 0.75, 1].map((v) => (
              <g key={v}>
                <line x1={12 + 240 * v} y1="12" x2={12 + 240 * v} y2="188" />
                <line x1="12" y1={12 + 176 * v} x2="252" y2={12 + 176 * v} />
              </g>
            ))}
            <path className="curve-diagonal" d="M12 188 L252 12" />
            <polyline
              points={Array.from(
                { length: 129 },
                (_, i) =>
                  `${12 + (i / 128) * 240},${
                    188 -
                    evaluateCurve(
                      settings.curve.map((p) => p.y),
                      curveSlopes(settings.curve.map((p) => p.y)),
                      i / 128,
                    ) *
                      176
                  }`,
              ).join(' ')}
            />
            {settings.curve.map((p, i) => (
              <circle
                key={i}
                tabIndex={0}
                role="slider"
                aria-label={`Curve point ${i + 1}`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(p.y * 100)}
                cx={12 + p.x * 240}
                cy={188 - p.y * 176}
                r="5"
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    change({
                      ...settings,
                      curve: settings.curve.map((p, j) =>
                        j === i
                          ? {
                              ...p,
                              y: Math.max(
                                0,
                                Math.min(1, p.y + (e.key === 'ArrowUp' ? 0.01 : -0.01)),
                              ),
                            }
                          : p,
                      ),
                    });
                  }
                }}
                onPointerDown={(e) => {
                  e.currentTarget.ownerSVGElement!.setPointerCapture(e.pointerId);
                  drag.current = i;
                }}
              />
            ))}
          </svg>
          <p className="help">
            Drag a point or use arrow keys. Double-click any adjustment to reset it.
          </p>
        </div>
      </details>
    </div>
  );
}
