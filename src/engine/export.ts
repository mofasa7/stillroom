import {
  ALL_FORMATS,
  BlobSource,
  Input,
  Output,
  Mp4OutputFormat,
  WebMOutputFormat,
  StreamTarget,
  Conversion,
  Quality,
  canEncodeVideo,
  VideoSample,
  VideoSampleSink,
  VideoSampleSource,
  type VideoCodec,
} from 'mediabunny';
import { GradingRenderer } from './renderer';
import { sanitize, type Settings } from './settings';
import { inspectAudioTracks, audioCompatibilityNote } from './audio';

export type ExportOptions = {
  format: 'auto' | 'mp4' | 'webm';
  maxHeight: number;
  quality: 'medium' | 'high' | 'very-high';
  /** All tracks by default. 'compatible' is the editor's disclosed standard-audio option. */
  audioTrackId?: number | 'all' | 'compatible';
};
export type ExportResult = {
  blob: Blob;
  extension: string;
  width: number;
  height: number;
  frames: number;
  audioTracks: number;
  excludedAudioTracks: number;
  cleanup: () => Promise<void>;
};
export async function exportVideo(
  file: File,
  settings: Settings,
  options: ExportOptions,
  signal: AbortSignal,
  progress: (p: number, label: string) => void,
): Promise<ExportResult> {
  if (!('VideoEncoder' in globalThis) || !('VideoDecoder' in globalThis))
    throw new Error(
      'WebCodecs is unavailable. Open this project in current Chrome / Edge, or use npm run export:local (see README). Your media stays local.',
    );
  if (!navigator.storage?.getDirectory)
    throw new Error(
      'Disk-backed local export is unavailable. Use current Chrome / Edge outside private mode, or the local export companion described in README.',
    );
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  let renderer: GradingRenderer | undefined;
  let conversion: Conversion | undefined;
  let output: Output | undefined;
  let videoSource: VideoSampleSource | undefined;
  let writer: FileSystemWritableFileStream | undefined;
  let root: FileSystemDirectoryHandle | undefined;
  let name = '';
  const check = () => {
    if (signal.aborted) throw new DOMException('Export canceled', 'AbortError');
  };
  const abort = () => {
    void conversion?.cancel().catch(() => {});
    void output?.cancel().catch(() => {});
  };
  signal.addEventListener('abort', abort);
  try {
    check();
    progress(0, 'Checking codecs and audio…');
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode()))
      throw new Error(
        'The video codec cannot be decoded by WebCodecs. Use an SDR H.264 / VP9 source or the local export companion.',
      );
    if (await track.hasHighDynamicRange())
      throw new Error('HDR export is unsupported. Convert the source to SDR Rec.709 first.');
    const sourceWidth = await track.getDisplayWidth(),
      sourceHeight = await track.getDisplayHeight();
    const scale = options.maxHeight ? Math.min(1, options.maxHeight / sourceHeight) : 1;
    const width =
        scale === 1 ? sourceWidth : Math.max(2, Math.round((sourceWidth * scale) / 2) * 2),
      height = scale === 1 ? sourceHeight : Math.max(2, Math.round((sourceHeight * scale) / 2) * 2);
    const allAudio = await input.getAudioTracks();
    const audioInfo = await inspectAudioTracks(input);
    const audio =
      options.audioTrackId === undefined || options.audioTrackId === 'all'
        ? allAudio
        : options.audioTrackId === 'compatible'
          ? allAudio.filter((track) => audioInfo.some((info) => info.id === track.id && info.codec))
          : allAudio.filter((track) => track.id === options.audioTrackId);
    if (options.audioTrackId === 'compatible' && allAudio.length && !audio.length)
      throw new Error(audioCompatibilityNote(audioInfo));
    if (typeof options.audioTrackId === 'number' && !audio.length)
      throw new Error(
        'The selected audio track is not present in this file. Reopen Audio and select a source track.',
      );
    if (
      audioInfo.some((track) => audio.some((selected) => selected.id === track.id) && !track.codec)
    )
      throw new Error(audioCompatibilityNote(audioInfo));
    const grade = sanitize(structuredClone(settings));
    const canvas = new OffscreenCanvas(width, height);
    renderer = new GradingRenderer(canvas);
    const staging = new OffscreenCanvas(width, height),
      ctx = staging.getContext('2d', { colorSpace: 'srgb', alpha: false })!;
    root = await navigator.storage.getDirectory();
    name = `stillroom-export-${crypto.randomUUID()}`;
    const handle = await root.getFileHandle(name, { create: true });
    let extension = '',
      frames = 0;
    const candidates: { ext: string; codec: VideoCodec }[] =
      options.format === 'mp4'
        ? [{ ext: 'mp4', codec: 'avc' }]
        : options.format === 'webm'
          ? [
              { ext: 'webm', codec: 'vp9' },
              { ext: 'webm', codec: 'vp8' },
            ]
          : [
              { ext: 'mp4', codec: 'avc' },
              { ext: 'webm', codec: 'vp9' },
              { ext: 'webm', codec: 'vp8' },
            ];
    const failures: string[] = [];
    for (const candidate of candidates) {
      check();
      if (!(await canEncodeVideo(candidate.codec, { width, height }))) {
        failures.push(`${candidate.codec} encoder unavailable`);
        continue;
      }
      writer = await handle.createWritable();
      const currentWriter = writer;
      output = new Output({
        format:
          candidate.ext === 'mp4'
            ? new Mp4OutputFormat({ fastStart: 'fragmented' })
            : new WebMOutputFormat(),
        target: new StreamTarget(
          new WritableStream({
            write: (chunk) =>
              currentWriter.write({ type: 'write', position: chunk.position, data: chunk.data }),
          }),
          { chunked: true, chunkSize: 1024 * 1024 },
        ),
      });
      videoSource = new VideoSampleSource({
        codec: candidate.codec,
        quality: new Quality(options.quality),
      });
      output.addVideoTrack(videoSource);
      conversion = await Conversion.init({
        input,
        output,
        composable: true,
        video: { discard: true },
        audio: (track) =>
          audio.some((selected) => selected.id === track.id) ? {} : { discard: true },
        trim: { start: 0 },
        copy: { shiftTolerance: 0 },
        showWarnings: false,
      });
      const lostAudio = conversion.discardedTracks.filter((t) =>
        audio.includes(t.track as (typeof audio)[number]),
      );
      if (conversion.isValid && !lostAudio.length) {
        extension = candidate.ext;
        break;
      }
      failures.push(
        `${candidate.ext}: ${lostAudio.map((t) => `audio track ${t.track.number}: ${t.reason.replaceAll('_', ' ')}`).join(', ') || 'audio conversion unavailable'}`,
      );
      await conversion.cancel();
      conversion = undefined;
      await output.cancel();
      output = undefined;
      await writer.abort();
      writer = undefined;
    }
    if (!conversion || !extension)
      throw new Error(
        `Cannot export the selected video and audio tracks in this browser. ${failures.join('; ')}. Try the other format or the local companion. No audio has been omitted.`,
      );
    check();
    await output!.start();
    const duration = await input.computeDuration();
    const videoEnd =
      (await track.getDurationFromMetadata()) ??
      (await input.getDurationFromMetadata()) ??
      (await track.computeDuration());
    let audioUntil = 0;
    const encode = async (sample: VideoSample, nextTimestamp?: number) => {
      check();
      // Some valid containers omit BlockDuration at cluster boundaries. Never drop
      // these frames: the following presentation timestamp gives their duration.
      const end =
        sample.timestamp +
        (sample.duration > 0
          ? sample.duration
          : Math.max(0, (nextTimestamp ?? videoEnd) - sample.timestamp));
      const timestamp = Math.max(0, sample.timestamp);
      if (end <= timestamp)
        throw new Error(
          `A frame has no recoverable duration (timestamp ${timestamp}, duration ${sample.duration}, next ${nextTimestamp}, end ${videoEnd}). Repair the source timestamps before exporting.`,
        );
      sample.draw(ctx, 0, 0, width, height);
      renderer!.render(staging, width, height, grade);
      const processed = new VideoSample(canvas, { timestamp, duration: end - timestamp });
      try {
        await videoSource!.add(processed);
      } finally {
        processed.close();
      }
      frames++;
      // Advance audio in small windows, bounding muxer interleave queues as well
      // as decoded-frame memory even when rendering is slower than real time.
      if (timestamp >= audioUntil) {
        audioUntil = timestamp + 0.5;
        await conversion!.execute({ until: audioUntil });
      }
      progress(
        Math.min(0.99, end / duration),
        `Encoding ${extension.toUpperCase()} · ${frames.toLocaleString()} frames`,
      );
    };
    let pending: VideoSample | undefined;
    try {
      for await (const sample of new VideoSampleSink(track).samples()) {
        try {
          if (pending) await encode(pending, sample.timestamp);
        } catch (error) {
          sample.close();
          throw error;
        } finally {
          pending?.close();
        }
        pending = sample;
      }
      if (pending) await encode(pending);
    } finally {
      pending?.close();
    }
    videoSource!.close();
    await conversion.execute();
    check();
    await output!.finalize();
    check();
    await writer!.close();
    writer = undefined;
    const blob = await handle.getFile();
    progress(
      1,
      `${extension.toUpperCase()} ready · ${audio.length ? (allAudio.length === audio.length ? 'audio preserved' : `selected audio preserved · ${allAudio.length - audio.length} other track(s) excluded`) : 'silent source'}`,
    );
    const directory = root,
      temporaryName = name;
    name = '';
    return {
      blob,
      extension,
      width,
      height,
      frames,
      audioTracks: audio.length,
      excludedAudioTracks: allAudio.length - audio.length,
      cleanup: () => directory.removeEntry(temporaryName),
    };
  } catch (error) {
    if (signal.aborted) throw new DOMException('Export canceled', 'AbortError');
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    if (conversion && conversion.state !== 'done') await conversion.cancel().catch(() => {});
    if (output && output.state !== 'finalized') await output.cancel().catch(() => {});
    if (writer) await writer.abort().catch(() => {});
    if (root && name) await root.removeEntry(name).catch(() => {});
    renderer?.dispose();
    input.dispose();
  }
}
export async function exportPhoto(
  image: HTMLImageElement,
  settings: Settings,
  format: 'jpeg' | 'png',
  quality: number,
) {
  const canvas = new OffscreenCanvas(image.naturalWidth, image.naturalHeight),
    renderer = new GradingRenderer(canvas);
  try {
    // Same explicit sRGB staging used by photo/video preview and video export.
    const stage = new OffscreenCanvas(canvas.width, canvas.height);
    stage.getContext('2d', { colorSpace: 'srgb' })!.drawImage(image, 0, 0);
    renderer.render(stage, canvas.width, canvas.height, sanitize(settings));
    return await canvas.convertToBlob({ type: `image/${format}`, quality });
  } finally {
    renderer.dispose();
  }
}
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
