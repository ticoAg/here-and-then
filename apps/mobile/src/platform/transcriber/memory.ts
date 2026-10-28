import { parseProcStatus, type ProcessMemory } from '@hereandthen/core';

import { mediaFiles } from '../media-files';

/**
 * Resident memory of this app process from `/proc/self/status` (Linux and Android), or null when
 * it cannot be read. Used by the S4 tool to report the peak while a model runs. The Java and the
 * native heap are both part of the resident size, which is what the system's low-memory killer
 * looks at. (Reading /proc through expo-file-system is not yet confirmed on a phone: when it
 * returns null, `adb shell dumpsys meminfo <package>` gives the same number.)
 */
export function readProcessMemory(): ProcessMemory | null {
  const text = mediaFiles.readText('file:///proc/self/status');
  return text ? parseProcStatus(text) : null;
}
