import { ALL_FORMATS, BlobSource, Input, VideoSampleSink } from 'mediabunny';
import {
  inspectAudioTracks,
  audioCompatibilityNote,
  recommendedAudioSelection,
  type AudioTrackInfo,
} from './audio';
export type Media = {
  file: File;
  url: string;
  kind: 'video' | 'photo';
  width: number;
  height: number;
  duration: number;
  audio: number;
  audioTracks?: AudioTrackInfo[];
  color: string;
  warning?: string;
  input?: Input;
  sink?: VideoSampleSink;
  image?: HTMLImageElement;
};
export async function inspectVideo(file: File) {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track)
      throw new Error('This file contains no readable video track. Try an SDR MP4 or WebM file.');
    const space = await track.getColorSpace();
    if (await track.hasHighDynamicRange())
      throw new Error(
        'HDR / wide-gamut video is not supported in this SDR editor. Convert it to SDR Rec.709 before importing; no automatic HDR tone mapping is applied.',
      );
    const decodable = await track.canDecode();
    const audio = await inspectAudioTracks(input);
    return {
      input,
      sink: decodable ? new VideoSampleSink(track) : undefined,
      width: await track.getDisplayWidth(),
      height: await track.getDisplayHeight(),
      duration: await input.computeDuration(),
      audio: audio.length,
      audioTracks: audio,
      color: space.primaries ? 'SDR · ' + space.primaries.toUpperCase() : 'SDR assumed',
      warning: !decodable
        ? 'Browser playback may work, but WebCodecs cannot decode this track for export. Use the local export companion or convert the source to SDR H.264 / VP9.'
        : (recommendedAudioSelection(audio) === 'all' ? audioCompatibilityNote(audio) : '') ||
          (!space.primaries
            ? 'Source color metadata is missing. SDR sRGB / Rec.709 is assumed; HDR without metadata cannot be detected.'
            : undefined),
    };
  } catch (e) {
    input.dispose();
    throw e;
  }
}
export async function loadMedia(file: File): Promise<Media> {
  const url = URL.createObjectURL(file);
  try {
    if (/^image\//.test(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name)) {
      const image = new Image();
      image.src = url;
      await image.decode().catch(() => {
        throw new Error('This image cannot be decoded. Try a JPEG, PNG, or WebP image.');
      });
      return {
        file,
        url,
        kind: 'photo',
        width: image.naturalWidth,
        height: image.naturalHeight,
        duration: 0,
        audio: 0,
        color: 'sRGB output',
        image,
      };
    }
    const info = await inspectVideo(file);
    return { file, url, kind: 'video', ...info };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}
export function releaseMedia(media: Media) {
  URL.revokeObjectURL(media.url);
  media.input?.dispose();
}
export function timecode(time: number, precise = false) {
  const t = Math.max(0, Number.isFinite(time) ? time : 0);
  return `${Math.floor(t / 60)
    .toString()
    .padStart(2, '0')}:${Math.floor(t % 60)
    .toString()
    .padStart(2, '0')}${
    precise
      ? '.' +
        Math.floor((t % 1) * 1000)
          .toString()
          .padStart(3, '0')
      : ''
  }`;
}
