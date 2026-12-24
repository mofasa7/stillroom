import type { Input } from 'mediabunny';

export type AudioTrackInfo = {
  id: number;
  number: number;
  codec: string | null;
  containerCodec: string;
  isDefault: boolean;
  label: string;
};

/** The editor offers supported sound explicitly; the export API still defaults to all tracks. */
export function recommendedAudioSelection(tracks: AudioTrackInfo[]): 'all' | 'compatible' {
  return tracks.some((track) => !track.codec) && tracks.some((track) => track.codec)
    ? 'compatible'
    : 'all';
}

export async function inspectAudioTracks(input: Input): Promise<AudioTrackInfo[]> {
  const tracks = await input.getAudioTracks();
  return Promise.all(
    tracks.map(async (track) => {
      const codec = await track.getCodec();
      const containerCodec = String((await track.getInternalCodecId()) ?? 'unknown');
      const name =
        containerCodec === 'apac' ? 'APAC spatial audio' : (codec ?? containerCodec).toUpperCase();
      return {
        id: track.id,
        number: track.number,
        codec,
        containerCodec,
        isDefault: (await track.getDisposition()).default === true,
        label: `Track ${track.number} · ${name}${codec ? '' : ' (unsupported)'}`,
      };
    }),
  );
}

export function audioCompatibilityNote(tracks: AudioTrackInfo[]) {
  const unsupported = tracks.filter((track) => !track.codec);
  if (!unsupported.length) return '';
  const alternative =
    tracks.find((track) => track.codec && track.isDefault) ?? tracks.find((track) => track.codec);
  const names = unsupported.map((track) => track.label).join(', ');
  return alternative
    ? `${names} cannot be exported by this reader. Choose ${alternative.label} under Audio to keep that soundtrack. Other audio tracks, including spatial audio if present, will be excluded only when you choose a single track.`
    : `${names} cannot be read. Changing MP4 to WebM or using the same Chrome companion will not fix an unknown source codec. Convert the audio to AAC with software that supports this codec, then reimport the video.`;
}
