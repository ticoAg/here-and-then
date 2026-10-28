import { describe, expect, it } from 'vitest';
import { parseProcStatus } from '../src';

const STATUS = `Name:\tio.github.ticoag.hereandthen
VmPeak:\t 9876543 kB
VmSize:\t 9000000 kB
VmHWM:\t  654321 kB
VmRSS:\t  500000 kB
RssAnon:\t  400000 kB
Threads:\t68
`;

describe('parseProcStatus', () => {
  it('reads the current and the peak resident size', () => {
    expect(parseProcStatus(STATUS)).toEqual({ rssKb: 500_000, peakRssKb: 654_321 });
  });

  it('does not mistake RssAnon or VmSize for VmRSS', () => {
    expect(parseProcStatus('RssAnon: 1 kB\nVmSize: 2 kB\n')).toBeNull();
  });

  it('allows a missing peak', () => {
    expect(parseProcStatus('VmRSS: 12 kB\n')).toEqual({ rssKb: 12, peakRssKb: null });
  });

  it('is null for text that is not a status file', () => {
    expect(parseProcStatus('')).toBeNull();
  });
});
