import type { Transcriber } from './types';

/**
 * Placeholder until the whisper.rn adapter lands (M2, issue #21 and spike S4). The feature that
 * builds it replaces this file with its adapter and nothing else in the app changes.
 */
export const transcriber: Transcriber = {
  isSupported: () => false,
  getModel: () => Promise.resolve(null),
  ensureModel: () => Promise.reject(new Error('Transcriber is not supported in this build.')),
  transcribe: () => Promise.reject(new Error('Transcriber is not supported in this build.')),
};
