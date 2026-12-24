import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowCounterClockwise,
  ArrowClockwise,
  ArrowSquareOut,
  ArrowsOutSimple,
  CaretDown,
  Check,
  CircleHalf,
  DownloadSimple,
  FilmStrip,
  FolderOpen,
  Image as ImageIcon,
  Info,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  SpeakerHigh,
  SpeakerSlash,
  X,
} from '@phosphor-icons/react';
import { Controls } from './components/Controls';
import { Brand, BrandMark } from './components/Brand';
import { Histogram, drawHistogram } from './components/Histogram';
import { GradingRenderer } from './engine/renderer';
import { neutral, sanitize, type Settings } from './engine/settings';
import { loadMedia, releaseMedia, timecode, type Media } from './engine/media';
import {
  download,
  exportPhoto,
  exportVideo,
  type ExportOptions,
  type ExportResult,
} from './engine/export';
import { drawScene, makeDemo } from './engine/demo';
import { audioCompatibilityNote, recommendedAudioSelection } from './engine/audio';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export default function App() {
  const [focusMode, setFocusMode] = useState(false);
  const [timelineExpanded, setTimelineExpanded] = useState(false);
  const [media, setMedia] = useState<Media | null>(null),
    [settings, setSettings] = useState<Settings>(neutral),
    [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const [playing, setPlaying] = useState(false),
    [time, setTime] = useState(0),
    [speed, setSpeed] = useState(1),
    [muted, setMuted] = useState(false);
  const [compare, setCompare] = useState<0 | 1 | 2>(0),
    [divider, setDivider] = useState(0.5),
    [previewSize, setPreviewSize] = useState(1280),
    [zoom, setZoom] = useState(1),
    [pan, setPan] = useState({ x: 0, y: 0 }),
    [selectedBand, setSelectedBand] = useState(0),
    [dragging, setDragging] = useState(false);
  const [exportOpen, setExportOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [progress, setProgress] = useState(0),
    [exportLabel, setExportLabel] = useState(''),
    [exportError, setExportError] = useState('');
  const [exportOptions, setExportOptions] = useState<ExportOptions>({
      format: 'auto',
      maxHeight: 0,
      quality: 'high',
    }),
    [photoFormat, setPhotoFormat] = useState<'jpeg' | 'png'>('jpeg'),
    [photoQuality, setPhotoQuality] = useState(0.92),
    [result, setResult] = useState<ExportResult | null>(null);
  const video = useRef<HTMLVideoElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    histogram = useRef<HTMLCanvasElement>(null),
    frame = useRef<HTMLDivElement>(null),
    fileInput = useRef<HTMLInputElement>(null),
    gradeInput = useRef<HTMLInputElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const renderer = useRef<GradingRenderer | null>(null),
    abort = useRef<AbortController | null>(null),
    loadId = useRef(0),
    stepId = useRef(0),
    mounted = useRef(true);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const current = useRef({ media, settings, compare, divider, previewSize });
  current.current = { media, settings, compare, divider, previewSize };
  const history = useRef<{ past: Settings[]; future: Settings[]; last: number }>({
    past: [],
    future: [],
    last: 0,
  });
  const cleanupResult = useRef<ExportResult | null>(null);
  const staging = useRef<HTMLCanvasElement | null>(null),
    lastHistogram = useRef(0),
    lastTime = useRef(0);
  const change = useCallback((next: Settings) => {
    const h = history.current;
    if (Date.now() - h.last > 400) {
      h.past.push(structuredClone(settingsRef.current));
      if (h.past.length > 100) h.past.shift();
    }
    h.future = [];
    h.last = Date.now();
    settingsRef.current = next;
    setSettings(next);
    setRevision((r) => r + 1);
  }, []);
  const undo = useCallback(() => {
    const h = history.current;
    if (!h.past.length) return;
    h.future.push(settingsRef.current);
    const s = h.past.pop()!;
    settingsRef.current = s;
    setSettings(s);
    h.last = 0;
    setRevision((r) => r + 1);
  }, []);
  const redo = useCallback(() => {
    const h = history.current;
    if (!h.future.length) return;
    h.past.push(settingsRef.current);
    const s = h.future.pop()!;
    settingsRef.current = s;
    setSettings(s);
    h.last = 0;
    setRevision((r) => r + 1);
  }, []);
  const reset = () => {
    history.current.last = 0;
    change(neutral());
  };
  const draw = useCallback((forceHistogram = false) => {
    const { media: m, settings: s, compare: c, divider: d, previewSize: ps } = current.current;
    if (!renderer.current || !canvas.current) return;
    try {
      if (!m) {
        const demo = staging.current!;
        demo.width = 960;
        demo.height = 540;
        drawScene(demo.getContext('2d')!);
        renderer.current.render(demo, 960, 540, neutral());
        return;
      }
      const source = m.kind === 'photo' ? m.image : video.current;
      if (!source || (source instanceof HTMLVideoElement && source.readyState < 2)) return;
      const scale = Math.min(1, ps / Math.max(m.width, m.height)),
        w = Math.max(1, Math.round(m.width * scale)),
        h = Math.max(1, Math.round(m.height * scale));
      const stage = staging.current!;
      if (stage.width !== w || stage.height !== h) {
        stage.width = w;
        stage.height = h;
      }
      const ctx = stage.getContext('2d', { colorSpace: 'srgb' })!;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(source, 0, 0, w, h);
      renderer.current.render(stage, w, h, s, c, d);
      if (
        histogram.current &&
        (forceHistogram || performance.now() - lastHistogram.current > 250)
      ) {
        drawHistogram(canvas.current, histogram.current);
        lastHistogram.current = performance.now();
      }
    } catch (e) {
      setError(message(e));
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    staging.current = document.createElement('canvas');
    try {
      renderer.current = new GradingRenderer(canvas.current!);
      draw(true);
    } catch (e) {
      setError(message(e));
    }
    return () => {
      mounted.current = false;
      abort.current?.abort();
      renderer.current?.dispose();
      cleanupResult.current?.cleanup().catch(() => {});
    };
  }, [draw]);
  useEffect(() => {
    draw(true);
  }, [settings, compare, divider, previewSize, media, draw]);
  useEffect(
    () => () => {
      if (media) releaseMedia(media);
    },
    [media],
  );
  useEffect(() => {
    const el = video.current;
    if (!el || !playing) return;
    let active = true,
      id = 0;
    const update = (_now: number, metadata?: VideoFrameCallbackMetadata) => {
      if (!active) return;
      draw();
      if (performance.now() - lastTime.current > 80) {
        setTime(metadata?.mediaTime ?? el.currentTime);
        lastTime.current = performance.now();
      }
      id =
        'requestVideoFrameCallback' in el
          ? el.requestVideoFrameCallback(update)
          : requestAnimationFrame(update);
    };
    id =
      'requestVideoFrameCallback' in el
        ? el.requestVideoFrameCallback(update)
        : requestAnimationFrame(update);
    return () => {
      active = false;
      if ('cancelVideoFrameCallback' in el) el.cancelVideoFrameCallback(id);
      else cancelAnimationFrame(id);
    };
  }, [playing, draw, media]);
  useEffect(() => {
    if (exportOpen) dialog.current?.showModal();
    else dialog.current?.close();
  }, [exportOpen]);
  useEffect(() => {
    // Also recover an already-open editor that still has the old all-tracks default.
    if (
      (exportOptions.audioTrackId === undefined || exportOptions.audioTrackId === 'all') &&
      recommendedAudioSelection(media?.audioTracks ?? []) === 'compatible'
    ) {
      setExportOptions((options) => ({ ...options, audioTrackId: 'compatible' }));
      setExportError('');
      setExportLabel('');
      setProgress(0);
    }
  }, [media, exportOptions.audioTrackId]);
  const importFile = useCallback(
    async (file: File) => {
      if (busy) return;
      const id = ++loadId.current;
      setLoading(true);
      setError('');
      setNotice('');
      video.current?.pause();
      try {
        const m = await loadMedia(file);
        if (id !== loadId.current || !mounted.current) {
          releaseMedia(m);
          return;
        }
        setMedia(m);
        setExportOptions((options) => ({
          ...options,
          audioTrackId: recommendedAudioSelection(m.audioTracks ?? []),
        }));
        setTimelineExpanded(false);
        setExportError('');
        setExportLabel('');
        setProgress(0);
        setResult(null);
        const s = neutral();
        settingsRef.current = s;
        setSettings(s);
        history.current = { past: [], future: [], last: 0 };
        setRevision((r) => r + 1);
        setTime(0);
        setPlaying(false);
        setCompare(0);
        setZoom(1);
        setPan({ x: 0, y: 0 });
        setSpeed(1);
        setNotice(m.warning || '');
      } catch (e) {
        if (id === loadId.current) setError(message(e));
      } finally {
        if (id === loadId.current) setLoading(false);
      }
    },
    [busy],
  );
  const demo = async () => {
    setLoading(true);
    setError('');
    try {
      await importFile(await makeDemo());
    } catch (e) {
      setError(`Could not create the demo: ${message(e)}. You can still import your own file.`);
    } finally {
      setLoading(false);
    }
  };
  const togglePlay = useCallback(() => {
    const v = video.current;
    if (!v || !current.current.media || busy) return;
    if (v.paused)
      void v.play().catch((e) => {
        if (e.name !== 'AbortError') setError(message(e));
      });
    else v.pause();
  }, [busy]);
  const seek = (value: number) => {
    const v = video.current;
    if (!v) return;
    v.pause();
    v.currentTime = Math.max(0, Math.min(value, Math.max(0, (media?.duration || 0) - 0.00001)));
    setTime(v.currentTime);
  };
  const step = useCallback(async (direction: number) => {
    const m = current.current.media,
      v = video.current;
    if (!m || !v || !m.sink) return;
    const id = ++stepId.current;
    v.pause();
    try {
      const sample = await m.sink.getSample(v.currentTime + 0.000001);
      if (!sample) return;
      let timestamp = sample.timestamp;
      sample.close();
      if (direction < 0) {
        const prior = await m.sink.getSample(timestamp - 0.00001);
        timestamp = prior?.timestamp ?? 0;
        prior?.close();
      } else {
        for await (const next of m.sink.samples(timestamp)) {
          const nextTime = next.timestamp;
          next.close();
          if (nextTime > timestamp + 0.000001) {
            timestamp = nextTime;
            break;
          }
        }
      }
      if (id === stepId.current && m === current.current.media) {
        v.currentTime = Math.max(0, Math.min(timestamp + 0.000001, m.duration - 0.00001));
        setTime(v.currentTime);
      }
    } catch (e) {
      setError(message(e));
    }
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        (e.target as HTMLElement).matches('input,select,textarea,button,a,summary,[role=slider]') ||
        exportOpen
      )
        return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      }
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        void step(-1);
      }
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        void step(1);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      }
      if (e.key === '\\') setCompare((c) => (c === 1 ? 0 : 1));
      if (e.key.toLowerCase() === 'f' && !e.ctrlKey && !e.metaKey && !e.altKey)
        setFocusMode((value) => !value);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [togglePlay, step, undo, redo, exportOpen]);
  const beginExport = async () => {
    if (!media || busy) return;
    video.current?.pause();
    setBusy(true);
    setExportError('');
    setProgress(0);
    setResult(null);
    setExportLabel('Preparing local export…');
    abort.current = new AbortController();
    try {
      await cleanupResult.current?.cleanup();
      cleanupResult.current = null;
      if (media.kind === 'photo') {
        const blob = await exportPhoto(
          media.image!,
          settingsRef.current,
          photoFormat,
          photoQuality,
        );
        if (abort.current.signal.aborted) throw new DOMException('Export canceled', 'AbortError');
        download(
          blob,
          `${media.file.name.replace(/\.[^.]+$/, '')}-graded.${photoFormat === 'jpeg' ? 'jpg' : 'png'}`,
        );
        setProgress(1);
        setExportLabel('Full-resolution photo downloaded');
      } else {
        const r = await exportVideo(
          media.file,
          settingsRef.current,
          exportOptions,
          abort.current.signal,
          (p, l) => {
            setProgress(p);
            setExportLabel(l);
          },
        );
        cleanupResult.current = r;
        setResult(r);
        download(r.blob, `${media.file.name.replace(/\.[^.]+$/, '')}-graded.${r.extension}`);
      }
    } catch (e) {
      if (abort.current.signal.aborted) {
        setExportLabel('Export canceled. Temporary files released.');
        setProgress(0);
      } else {
        setExportError(message(e));
        setExportLabel('Export could not finish');
      }
    } finally {
      setBusy(false);
    }
  };
  const saveSettings = () =>
    download(
      new Blob(
        [JSON.stringify({ version: 1, source: media?.file.name, adjustments: settings }, null, 2)],
        { type: 'application/json' },
      ),
      'esthete-grade.json',
    );
  const panStart = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const isVideo = media?.kind === 'video';
  const isPortrait = !!media && media.height > media.width;
  const audioTracks = media?.audioTracks ?? [];
  const hasUnsupportedAudio = audioTracks.some((track) => !track.codec);
  const supportedAudio = audioTracks.filter((track) => track.codec);
  const selectedAudio = audioTracks.filter((track) =>
    exportOptions.audioTrackId === 'compatible'
      ? !!track.codec
      : typeof exportOptions.audioTrackId === 'number'
        ? track.id === exportOptions.audioTrackId
        : true,
  );
  const excludedAudio = audioTracks.filter((track) => !selectedAudio.includes(track));
  const audioBlocked =
    isVideo &&
    !!media.audio &&
    (!selectedAudio.length || selectedAudio.some((track) => !track.codec));
  void revision;
  return (
    <div
      className={`app ${dragging ? 'is-dragging' : ''} ${focusMode ? 'focus-mode' : ''} ${media ? 'has-media' : 'welcome'} ${isPortrait ? 'portrait-media' : ''}`}
      style={
        { '--media-aspect': media ? media.width / media.height : 16 / 9 } as React.CSSProperties
      }
      onDragOver={(e) => {
        e.preventDefault();
        if (!busy) setDragging(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files[0]) void importFile(e.dataTransfer.files[0]);
      }}
    >
      <input
        ref={fileInput}
        data-testid="media-input"
        hidden
        type="file"
        accept="video/*,image/jpeg,image/png,image/webp,.mkv,.mov,.webm,.mp4"
        onChange={(e) => {
          if (e.target.files?.[0]) void importFile(e.target.files[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={gradeInput}
        hidden
        type="file"
        accept=".json"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f)
            try {
              const parsed = JSON.parse(await f.text());
              history.current.last = 0;
              change(sanitize(parsed.adjustments ?? parsed));
              setNotice('Saved adjustments loaded.');
            } catch {
              setError('This adjustment file is not valid JSON.');
            }
          e.target.value = '';
        }}
      />
      <video
        ref={video}
        src={isVideo ? media.url : undefined}
        className="source-video"
        playsInline
        preload="auto"
        muted={muted}
        onLoadedData={() => {
          if (video.current) {
            video.current.playbackRate = speed;
          }
          draw(true);
        }}
        onSeeked={() => {
          draw(true);
          setTime(video.current?.currentTime ?? 0);
        }}
        onPlay={() => setPlaying(true)}
        onPause={() => {
          setPlaying(false);
          setTime(video.current?.currentTime ?? 0);
          draw(true);
        }}
        onEnded={() => {
          setPlaying(false);
          setTime(media?.duration ?? 0);
        }}
        onError={() => {
          if (media)
            setError('The browser could not play this video codec. Try SDR H.264 MP4 or VP9 WebM.');
        }}
      />
      <header className="topbar">
        <Brand />
        <div className="project-name">
          {media ? (
            <>
              {isVideo ? <FilmStrip size={15} /> : <ImageIcon size={15} />}
              <span>{media.file.name}</span>
              <span className="project-state">
                {JSON.stringify(settings) === JSON.stringify(neutral())
                  ? 'Original grade'
                  : 'Adjusted'}
              </span>
            </>
          ) : (
            <>
              <span className="atelier-label">ATELIER</span>
              <span className="project-subtitle">Photo & motion studio</span>
            </>
          )}
        </div>
        <div className="top-actions">
          <button
            className="button secondary"
            onClick={() => fileInput.current?.click()}
            disabled={loading || busy}
          >
            <Plus size={16} />
            Import<span className="desktop-only"> media</span>
          </button>
          <button
            className="button primary"
            onClick={() => {
              setExportOpen(true);
              setExportError('');
            }}
            disabled={!media || busy || loading}
          >
            <ArrowSquareOut size={16} />
            Export
            <CaretDown size={12} />
          </button>
        </div>
      </header>
      <main className="workspace">
        <section className="editor">
          <div className="editor-toolbar">
            <div className="workspace-label">
              {isVideo ? <FilmStrip size={14} /> : <ImageIcon size={14} />}{' '}
              <span>{isVideo ? 'VIDEO' : media ? 'PHOTO' : 'WORKSPACE'}</span>
              <span className="toolbar-separator" />
              <span>{media ? `${media.width} × ${media.height}` : 'Your next study'}</span>
            </div>
            <div className="toolbar-actions">
              <button
                className="icon-button focus-toggle"
                aria-label={focusMode ? 'Show adjustments' : 'Focus preview'}
                aria-pressed={focusMode}
                title="Focus preview (F)"
                onClick={() => setFocusMode(!focusMode)}
              >
                <SlidersHorizontal size={17} />
              </button>
              <span className="toolbar-separator" />
              <button
                className="icon-button"
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
                onClick={undo}
                disabled={!history.current.past.length || busy}
              >
                <ArrowCounterClockwise size={17} />
              </button>
              <button
                className="icon-button"
                title="Redo (Ctrl+Shift+Z)"
                aria-label="Redo"
                onClick={redo}
                disabled={!history.current.future.length || busy}
              >
                <ArrowClockwise size={17} />
              </button>
              <span className="toolbar-separator" />
              <button className="text-button" onClick={reset} disabled={!media || busy}>
                Reset all
              </button>
            </div>
          </div>
          {(error || notice) && (
            <div className={`banner ${error ? 'error' : ''}`} role={error ? 'alert' : 'status'}>
              <Info size={17} />
              <span>{error || notice}</span>
              <button
                aria-label="Dismiss message"
                className="icon-button small"
                onClick={() => {
                  setError('');
                  setNotice('');
                }}
              >
                <X size={14} />
              </button>
            </div>
          )}
          <div
            className={`stage ${!media ? 'empty' : ''}`}
            onPointerDown={(e) => {
              if (zoom <= 1) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              panStart.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
            }}
            onPointerMove={(e) => {
              if (panStart.current)
                setPan({
                  x: panStart.current.px + e.clientX - panStart.current.x,
                  y: panStart.current.py + e.clientY - panStart.current.y,
                });
            }}
            onPointerUp={() => (panStart.current = null)}
            onPointerCancel={() => (panStart.current = null)}
          >
            <div
              ref={frame}
              className="preview-frame"
              style={
                {
                  '--aspect': (media?.width ?? 960) / (media?.height ?? 540),
                  aspectRatio: (media?.width ?? 960) / (media?.height ?? 540),
                  transform: `translate(${pan.x}px,${pan.y}px) scale(${zoom})`,
                } as React.CSSProperties
              }
            >
              <canvas ref={canvas} aria-label="Graded media preview" data-testid="preview" />
              {media && compare === 2 && (
                <>
                  <span className="comparison-label original">ORIGINAL</span>
                  <span className="comparison-label edited">EDITED</span>
                  <div
                    className="comparison-divider"
                    style={{ left: `${divider * 100}%` }}
                    role="slider"
                    aria-label="Comparison divider"
                    tabIndex={0}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={Math.round(divider * 100)}
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                        e.stopPropagation();
                        setDivider((d) =>
                          Math.max(0, Math.min(1, d + (e.key === 'ArrowRight' ? 0.02 : -0.02))),
                        );
                      }
                    }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.currentTarget.setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={(e) => {
                      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                        const r = frame.current!.getBoundingClientRect();
                        setDivider(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
                      }
                    }}
                  >
                    <span>
                      <CaretDown size={15} />
                    </span>
                  </div>
                </>
              )}
              {media && compare === 1 && (
                <span className="comparison-label original">ORIGINAL</span>
              )}
            </div>
            {!media && (
              <div className="empty-content">
                <BrandMark className="welcome-monogram" />
                <span className="eyebrow">THE ESTHETE ATELIER</span>
                <h1>
                  Color, with
                  <br />
                  intention.
                </h1>
                <p>
                  Shape the light. Set the feeling.
                  <br />A considered finish for every frame.
                </p>
                <button
                  className="button primary"
                  disabled={loading}
                  onClick={() => fileInput.current?.click()}
                >
                  <FolderOpen size={18} />
                  Open a video or photo
                </button>
                <button className="demo-button" disabled={loading} onClick={() => void demo()}>
                  <Play size={12} weight="fill" />
                  Try the motion study<span>04 sec</span>
                </button>
                <span className="drop-hint">
                  Drop a video, JPEG, PNG or WebP anywhere.
                  <br />
                  Local processing. Your originals stay untouched.
                </span>
              </div>
            )}
            {loading && (
              <div className="loading-overlay" role="status">
                <span className="spinner" />
                Preparing your media…
              </div>
            )}
          </div>
          <div className="preview-toolbar">
            <div className="segmented">
              <button disabled={!media} aria-pressed={compare === 0} onClick={() => setCompare(0)}>
                Edited
              </button>
              <button disabled={!media} aria-pressed={compare === 1} onClick={() => setCompare(1)}>
                Original
              </button>
              <button
                disabled={!media}
                title="Split comparison"
                aria-label="Split comparison"
                aria-pressed={compare === 2}
                onClick={() => setCompare(2)}
              >
                <CircleHalf size={16} />
              </button>
            </div>
            <div className="view-options">
              <label className="preview-quality">
                <span>Preview</span>
                <select
                  aria-label="Preview resolution"
                  value={previewSize}
                  onChange={(e) => setPreviewSize(+e.target.value)}
                >
                  <option value={960}>960 px</option>
                  <option value={1280}>1280 px</option>
                  <option value={1920}>1920 px</option>
                  <option value={7680}>Full</option>
                </select>
              </label>
              <span className="toolbar-separator" />
              <select
                aria-label="Zoom"
                value={zoom}
                onChange={(e) => {
                  setZoom(+e.target.value);
                  setPan({ x: 0, y: 0 });
                }}
              >
                <option value={1}>Fit</option>
                <option value={1.5}>150%</option>
                <option value={2}>200%</option>
                <option value={3}>300%</option>
              </select>
              <button
                className="icon-button"
                title="Fit to screen"
                aria-label="Fit to screen"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
              >
                <ArrowsOutSimple size={16} />
              </button>
            </div>
          </div>
          <section
            hidden={!isVideo}
            className={`timeline ${!isVideo ? 'inactive' : ''} ${isPortrait && !timelineExpanded ? 'compact' : ''}`}
            aria-label="Video timeline"
          >
            <div className="transport">
              <div className="transport-left">
                <button
                  className="icon-button"
                  aria-label="Previous frame"
                  title="Previous frame (←)"
                  disabled={!isVideo || !media.sink || busy}
                  onClick={() => void step(-1)}
                >
                  <SkipBack size={16} />
                </button>
                <button
                  className="play-button"
                  aria-label={playing ? 'Pause' : 'Play'}
                  disabled={!isVideo || busy}
                  onClick={togglePlay}
                >
                  {playing ? <Pause size={18} weight="fill" /> : <Play size={18} weight="fill" />}
                </button>
                <button
                  className="icon-button"
                  aria-label="Next frame"
                  title="Next frame (→)"
                  disabled={!isVideo || !media.sink || busy}
                  onClick={() => void step(1)}
                >
                  <SkipForward size={16} />
                </button>
                <div className="time-display">
                  <strong>{timecode(time, true)}</strong>
                  <span>/ {timecode(media?.duration ?? 0, true)}</span>
                </div>
              </div>
              <div className="transport-right">
                {isPortrait && (
                  <button
                    className="icon-button timeline-toggle"
                    aria-label={timelineExpanded ? 'Compact timeline' : 'Expand timeline'}
                    title={timelineExpanded ? 'Compact timeline' : 'Expand timeline'}
                    aria-expanded={timelineExpanded}
                    onClick={() => setTimelineExpanded(!timelineExpanded)}
                  >
                    <FilmStrip size={17} />
                  </button>
                )}
                <select
                  aria-label="Playback speed"
                  value={speed}
                  disabled={!isVideo}
                  onChange={(e) => {
                    setSpeed(+e.target.value);
                    if (video.current) video.current.playbackRate = +e.target.value;
                  }}
                >
                  {[0.25, 0.5, 1, 1.5, 2].map((s) => (
                    <option key={s} value={s}>
                      {s}×
                    </option>
                  ))}
                </select>
                <button
                  className="icon-button"
                  aria-label={muted ? 'Unmute' : 'Mute'}
                  disabled={!isVideo || !media.audio}
                  onClick={() => setMuted(!muted)}
                >
                  {muted || !media?.audio ? <SpeakerSlash size={17} /> : <SpeakerHigh size={17} />}
                </button>
              </div>
            </div>
            <div className="timeline-track">
              <div className="timeline-ruler">
                {Array.from({ length: 7 }, (_, i) => (
                  <span key={i}>{timecode(((media?.duration ?? 0) * i) / 6)}</span>
                ))}
              </div>
              <div className="clip-track">
                <span className="clip-icon">
                  <FilmStrip size={16} />
                </span>
                <span>
                  {media?.kind === 'video'
                    ? media.file.name
                    : media
                      ? 'Photo · no timeline'
                      : 'Your story starts here'}
                </span>
                {isVideo && (
                  <div
                    className="playhead"
                    style={{ left: `${Math.min(100, (time / media.duration) * 100)}%` }}
                  >
                    <i />
                  </div>
                )}
              </div>
              <input
                className="timeline-scrubber"
                aria-label="Scrub video"
                type="range"
                min={0}
                max={media?.duration || 1}
                step={0.001}
                value={time}
                disabled={!isVideo || busy}
                onChange={(e) => seek(+e.target.value)}
              />
            </div>
            <div className="timeline-footer">
              <span>
                {media
                  ? isVideo
                    ? `${media.audio ? `${media.audio} audio track${media.audio > 1 ? 's' : ''}` : 'Silent video'} · Source timing preserved`
                    : 'Full-resolution photo export'
                  : 'Video first. Photos welcome.'}
              </span>
              <span className="desktop-only">SPACE to play · ← → frame step</span>
            </div>
          </section>
          {!isVideo && (
            <div className="photo-workspace-note">
              <ShieldCheck size={14} />
              <span>
                {media
                  ? 'Your preview uses the same color pipeline as the full-resolution export.'
                  : 'A private workspace for your pictures and motion.'}
              </span>
              <span className="desktop-only">ESTHETE / ATELIER</span>
            </div>
          )}
        </section>
        <aside className="sidebar">
          <div className="sidebar-title">
            <div>
              <SlidersHorizontal size={19} />
              <h2>Develop</h2>
            </div>
            <span>{isVideo ? 'Entire clip' : media ? 'Photo' : 'Adjustments'}</span>
          </div>
          <Histogram ref={histogram} />
          {!media && (
            <p className="adjustments-hint">Open media or try the motion study to begin.</p>
          )}
          <fieldset disabled={!media || busy} className="adjustments-fieldset">
            <Controls
              settings={settings}
              change={change}
              selectedBand={selectedBand}
              setSelectedBand={setSelectedBand}
            />
          </fieldset>
          <div className="settings-tools">
            <button
              className="text-button"
              onClick={saveSettings}
              disabled={!media || busy}
              title="Download your adjustments so you can restore them later"
            >
              <DownloadSimple size={14} />
              Save adjustments
            </button>
            <button
              className="text-button"
              onClick={() => gradeInput.current?.click()}
              disabled={busy}
            >
              Load
            </button>
          </div>
        </aside>
      </main>
      <footer className="statusbar">
        <span>
          <ShieldCheck size={13} />
          On your device. Always.
        </span>
        <span>
          {media ? media.color : 'SDR color workspace'}
          <span className="status-separator">/</span>Original preserved
        </span>
        <div className="footer-links">
          <button className="text-button" popoverTarget="keyboard-help">
            Keyboard shortcuts
          </button>
          <a href="/workflow.html" target="_blank" rel="noreferrer">
            Workflow guide <ArrowSquareOut size={12} />
          </a>
        </div>
      </footer>
      <div id="keyboard-help" popover="auto" className="keyboard-help">
        <h2>At your fingertips.</h2>
        <p>When focus is outside a control:</p>
        <dl>
          <div>
            <dt>Play / pause</dt>
            <dd>
              <kbd>Space</kbd>
            </dd>
          </div>
          <div>
            <dt>Step a frame</dt>
            <dd>
              <kbd>←</kbd> <kbd>→</kbd>
            </dd>
          </div>
          <div>
            <dt>Original / edited</dt>
            <dd>
              <kbd>\</kbd>
            </dd>
          </div>
          <div>
            <dt>Focus preview</dt>
            <dd>
              <kbd>F</kbd>
            </dd>
          </div>
          <div>
            <dt>Undo</dt>
            <dd>
              <kbd>Ctrl / ⌘ Z</kbd>
            </dd>
          </div>
          <div>
            <dt>Redo</dt>
            <dd>
              <kbd>Ctrl / ⌘ Shift Z</kbd>
            </dd>
          </div>
        </dl>
        <button
          className="button secondary"
          popoverTarget="keyboard-help"
          popoverTargetAction="hide"
        >
          Close shortcuts
        </button>
      </div>
      {dragging && (
        <div className="drop-overlay">
          <FolderOpen size={40} />
          <h2>Drop it into a new light.</h2>
          <p>Video or photo · processed on your device</p>
        </div>
      )}
      <dialog
        ref={dialog}
        className="export-dialog"
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) setExportOpen(false);
        }}
        onClick={(e) => {
          if (e.target === dialog.current && !busy) setExportOpen(false);
        }}
        aria-labelledby="export-heading"
      >
        <div className="dialog-heading">
          <div>
            <span className="eyebrow">THE FINISHING TOUCH</span>
            <h2 id="export-heading">Export your {isVideo ? 'video' : 'photo'}.</h2>
          </div>
          <button
            aria-label="Close export"
            className="icon-button"
            disabled={busy}
            onClick={() => setExportOpen(false)}
          >
            <X size={20} />
          </button>
        </div>
        <div className="export-body">
          <p className="dialog-intro">
            Your grade, at the resolution you choose. Your original stays untouched.
          </p>
          {media && (
            <div className="export-source">
              <span>{isVideo ? <FilmStrip size={18} /> : <ImageIcon size={18} />}</span>
              <div>
                <strong>{media.file.name}</strong>
                <small>
                  {media.width} × {media.height}
                  {isVideo
                    ? ` · ${timecode(media.duration)} · ${media.audio} audio track${media.audio === 1 ? '' : 's'}`
                    : ' · Full-resolution photo'}
                </small>
              </div>
            </div>
          )}
          <fieldset disabled={busy} className="export-fields">
            {isVideo ? (
              <>
                <label>
                  Format
                  <select
                    aria-label="Export format"
                    value={exportOptions.format}
                    onChange={(e) =>
                      setExportOptions({
                        ...exportOptions,
                        format: e.target.value as ExportOptions['format'],
                      })
                    }
                  >
                    <option value="auto">Automatic · prefer MP4 / H.264</option>
                    <option value="mp4">MP4 · H.264</option>
                    <option value="webm">WebM · VP9 / VP8</option>
                  </select>
                </label>
                <label>
                  Resolution
                  <select
                    aria-label="Export resolution"
                    value={exportOptions.maxHeight}
                    onChange={(e) =>
                      setExportOptions({ ...exportOptions, maxHeight: +e.target.value })
                    }
                  >
                    <option value={0}>
                      Original · {media?.width} × {media?.height}
                    </option>
                    <option value={1080}>Up to 1080p</option>
                    <option value={720}>Up to 720p</option>
                    <option value={480}>Up to 480p</option>
                  </select>
                </label>
                <label>
                  Quality
                  <select
                    aria-label="Export quality"
                    value={exportOptions.quality}
                    onChange={(e) =>
                      setExportOptions({
                        ...exportOptions,
                        quality: e.target.value as ExportOptions['quality'],
                      })
                    }
                  >
                    <option value="medium">Balanced · smaller file</option>
                    <option value="high">High · recommended</option>
                    <option value="very-high">Maximum</option>
                  </select>
                </label>
                {!!media?.audio && (
                  <label>
                    Audio
                    <select
                      aria-label="Export audio"
                      aria-describedby="export-audio-note"
                      value={exportOptions.audioTrackId ?? 'all'}
                      onChange={(event) => {
                        setExportOptions({
                          ...exportOptions,
                          audioTrackId:
                            event.target.value === 'all' || event.target.value === 'compatible'
                              ? event.target.value
                              : Number(event.target.value),
                        });
                        setExportError('');
                        setExportLabel('');
                        setProgress(0);
                      }}
                    >
                      {hasUnsupportedAudio && !!supportedAudio.length && (
                        <option value="compatible">
                          Standard audio ·{' '}
                          {supportedAudio.map((track) => track.codec!.toUpperCase()).join(' + ')}{' '}
                          (recommended)
                        </option>
                      )}
                      <option value="all" disabled={hasUnsupportedAudio}>
                        All source audio tracks{hasUnsupportedAudio ? ' · unavailable' : ''}
                      </option>
                      {(media.audioTracks ?? []).map((track) => (
                        <option key={track.id} value={track.id} disabled={!track.codec}>
                          {track.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <div className="export-audio" id="export-audio-note">
                  {audioBlocked ? <Info size={16} /> : <Check size={16} />}
                  {media?.audio
                    ? audioBlocked
                      ? 'Audio needs conversion before export'
                      : exportOptions.audioTrackId === 'compatible'
                        ? 'Standard soundtrack included · original timing'
                        : typeof exportOptions.audioTrackId === 'number'
                          ? `${selectedAudio[0]?.label ?? 'Selected audio'} included`
                          : 'All source audio tracks selected'
                    : 'Silent source · no audio track'}
                </div>
                {audioBlocked && (
                  <p className="help audio-warning" role="status">
                    {audioCompatibilityNote(audioTracks)}
                  </p>
                )}
                {!!excludedAudio.length && (
                  <p className="help audio-warning" role="status">
                    {excludedAudio
                      .map((track) =>
                        track.containerCodec === 'apac' ? 'APAC spatial audio' : track.label,
                      )
                      .join(', ')}{' '}
                    is not included.{' '}
                    {exportOptions.audioTrackId === 'compatible'
                      ? 'Your standard soundtrack is kept in sync; spatial audio is unsupported in this browser.'
                      : 'Only the selected soundtrack will be exported.'}
                  </p>
                )}
              </>
            ) : (
              <>
                <label>
                  Format
                  <select
                    aria-label="Photo export format"
                    value={photoFormat}
                    onChange={(e) => setPhotoFormat(e.target.value as 'jpeg' | 'png')}
                  >
                    <option value="jpeg">JPEG</option>
                    <option value="png">PNG · lossless</option>
                  </select>
                </label>
                {photoFormat === 'jpeg' && (
                  <label>
                    JPEG quality · {Math.round(photoQuality * 100)}%
                    <input
                      aria-label="JPEG quality"
                      type="range"
                      min={0.1}
                      max={1}
                      step={0.01}
                      value={photoQuality}
                      onChange={(e) => setPhotoQuality(+e.target.value)}
                    />
                  </label>
                )}
                <p className="help">
                  Original resolution · {media?.width} × {media?.height}
                </p>
              </>
            )}
          </fieldset>
          {exportLabel && (
            <div className="export-progress" role="status">
              <div>
                <span>{exportLabel}</span>
                <strong>{Math.round(progress * 100)}%</strong>
              </div>
              <progress max={1} value={progress} />
            </div>
          )}
          {exportError && (
            <div className="export-error" role="alert">
              {exportError}
              <button className="text-button" onClick={saveSettings}>
                Save adjustments
              </button>
            </div>
          )}
          {result && (
            <p className="help">
              {result.width} × {result.height} · {result.frames.toLocaleString()} frames ·{' '}
              {(result.blob.size / 1024 / 1024).toFixed(1)} MB{' '}
              <button
                className="text-button"
                onClick={() => download(result.blob, `esthete-graded.${result.extension}`)}
              >
                Download again
              </button>
            </p>
          )}
          <p className="help export-note">
            {isVideo
              ? 'Automatic format tries MP4, then WebM. The selected soundtrack is preserved; export stops if it cannot be included.'
              : 'Photos export at their original resolution with your current grade.'}
          </p>
        </div>
        <div className="dialog-actions">
          <span>
            <ShieldCheck size={14} />
            No uploads
          </span>
          {busy ? (
            <button
              className="button secondary"
              onClick={() => {
                abort.current?.abort();
                setExportLabel('Canceling and releasing resources…');
              }}
            >
              Cancel export
            </button>
          ) : (
            <button
              className="button primary"
              disabled={audioBlocked}
              onClick={() => void beginExport()}
            >
              <DownloadSimple size={17} />
              {progress === 1 ? 'Export again' : 'Export & download'}
            </button>
          )}
        </div>
      </dialog>
    </div>
  );
}
