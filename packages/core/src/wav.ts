// Just enough of the WAV (RIFF) format to know how long a recording is: the S4 tool measures
// transcription speed against the length of the audio.

export type WavInfo = {
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  /** Bytes of audio data. 0 when the header does not say (a file still being written). */
  dataBytes: number;
  /** Offset of the audio data in the file. */
  dataOffset: number;
};

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8);
const u32 = (b: Uint8Array, o: number) =>
  (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16) | (b[o + 3]! << 24)) >>> 0;
const tag = (b: Uint8Array, o: number) =>
  String.fromCharCode(b[o]!, b[o + 1]!, b[o + 2]!, b[o + 3]!);

/** Reads the header of a PCM WAV file from its first bytes; null if they are not a WAV header. */
export function parseWavHeader(bytes: Uint8Array): WavInfo | null {
  if (bytes.length < 12 || tag(bytes, 0) !== 'RIFF' || tag(bytes, 8) !== 'WAVE') return null;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let offset = 12;
  while (offset + 8 <= bytes.length) {
    const id = tag(bytes, offset);
    const size = u32(bytes, offset + 4);
    const body = offset + 8;
    if (id === 'fmt ' && body + 16 <= bytes.length) {
      channels = u16(bytes, body + 2);
      sampleRate = u32(bytes, body + 4);
      bitsPerSample = u16(bytes, body + 14);
    } else if (id === 'data') {
      if (channels === 0 || sampleRate === 0 || bitsPerSample === 0) return null;
      return { channels, sampleRate, bitsPerSample, dataBytes: size, dataOffset: body };
    }
    offset = body + size + (size % 2);
  }
  return null;
}

/**
 * Length in milliseconds of a PCM WAV file. `fileBytes` is the size of the whole file, used when
 * the header's data size is 0 or the "unknown" marker 0xFFFFFFFF (writers that stream).
 */
export function wavDurationMs(info: WavInfo, fileBytes: number): number {
  const frameBytes = info.channels * (info.bitsPerSample / 8);
  if (frameBytes <= 0 || info.sampleRate <= 0) return 0;
  const available = Math.max(0, fileBytes - info.dataOffset);
  const declared =
    info.dataBytes === 0 || info.dataBytes === 0xffffffff ? available : info.dataBytes;
  const bytes = Math.min(declared, available);
  return Math.round((bytes / frameBytes / info.sampleRate) * 1000);
}
