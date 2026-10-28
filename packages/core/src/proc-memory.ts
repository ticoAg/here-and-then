// Memory of the app process on Linux/Android, read from `/proc/self/status` for the S4 spike.

export type ProcessMemory = {
  /** Resident set size now (`VmRSS`), in kilobytes. */
  rssKb: number;
  /** Highest resident set size since the process started (`VmHWM`), in kilobytes. Null if absent. */
  peakRssKb: number | null;
};

/** Parses the text of `/proc/<pid>/status`; null when it has no `VmRSS` line. */
export function parseProcStatus(text: string): ProcessMemory | null {
  const kb = (key: string): number | null => {
    const match = new RegExp(`^${key}:\\s*(\\d+)\\s*kB`, 'm').exec(text);
    return match ? Number(match[1]) : null;
  };
  const rssKb = kb('VmRSS');
  if (rssKb == null) return null;
  return { rssKb, peakRssKb: kb('VmHWM') };
}
