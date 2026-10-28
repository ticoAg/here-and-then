import { describe, expect, it } from 'vitest';
import { parseWavHeader, wavDurationMs } from '../src';

/** A canonical 44-byte header followed by `dataBytes` of silence (only `fileBytes` are returned). */
function wav(opts: { sampleRate: number; channels: number; dataBytes: number; extra?: number[] }) {
  const header = new Uint8Array(44 + (opts.extra?.length ?? 0));
  const view = new DataView(header.buffer);
  const put = (o: number, s: string) => [...s].forEach((c, i) => (header[o + i] = c.charCodeAt(0)));
  put(0, 'RIFF');
  view.setUint32(4, 36 + opts.dataBytes, true);
  put(8, 'WAVE');
  put(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, opts.channels, true);
  view.setUint32(24, opts.sampleRate, true);
  view.setUint32(28, opts.sampleRate * opts.channels * 2, true);
  view.setUint16(32, opts.channels * 2, true);
  view.setUint16(34, 16, true);
  const dataAt = 36 + (opts.extra?.length ?? 0);
  opts.extra?.forEach((b, i) => (header[36 + i] = b));
  put(dataAt, 'data');
  view.setUint32(dataAt + 4, opts.dataBytes, true);
  return header;
}

describe('parseWavHeader', () => {
  it('reads the format and the data size of a 16 kHz mono recording', () => {
    const info = parseWavHeader(wav({ sampleRate: 16000, channels: 1, dataBytes: 1_920_000 }));
    expect(info).toEqual({
      channels: 1,
      sampleRate: 16000,
      bitsPerSample: 16,
      dataBytes: 1_920_000,
      dataOffset: 44,
    });
  });

  it('skips chunks between fmt and data', () => {
    // A 'LIST' chunk of 4 bytes of payload.
    const extra = [0x4c, 0x49, 0x53, 0x54, 4, 0, 0, 0, 1, 2, 3, 4];
    const info = parseWavHeader(wav({ sampleRate: 8000, channels: 1, dataBytes: 100, extra }));
    expect(info?.dataOffset).toBe(56);
    expect(info?.dataBytes).toBe(100);
  });

  it('is null for other data', () => {
    expect(parseWavHeader(new Uint8Array(0))).toBeNull();
    expect(parseWavHeader(new Uint8Array(64))).toBeNull();
    expect(parseWavHeader(Uint8Array.from('RIFF....AVI LIST', (c) => c.charCodeAt(0)))).toBeNull();
  });
});

describe('wavDurationMs', () => {
  it('is 60 seconds for a minute of 16 kHz mono 16-bit audio', () => {
    const info = parseWavHeader(wav({ sampleRate: 16000, channels: 1, dataBytes: 1_920_000 }))!;
    expect(wavDurationMs(info, 44 + 1_920_000)).toBe(60_000);
  });

  it('counts both channels of stereo', () => {
    const info = parseWavHeader(wav({ sampleRate: 44100, channels: 2, dataBytes: 44100 * 4 }))!;
    expect(wavDurationMs(info, 44 + 44100 * 4)).toBe(1000);
  });

  it('falls back to the file size when the header has no data size, and never exceeds the file', () => {
    const streaming = parseWavHeader(wav({ sampleRate: 16000, channels: 1, dataBytes: 0 }))!;
    expect(wavDurationMs(streaming, 44 + 32_000)).toBe(1000);
    const lying = parseWavHeader(wav({ sampleRate: 16000, channels: 1, dataBytes: 1_920_000 }))!;
    expect(wavDurationMs(lying, 44 + 32_000)).toBe(1000);
  });
});
