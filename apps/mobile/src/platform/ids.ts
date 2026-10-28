import { createUuidV7 } from '@hereandthen/core';
import { getRandomValues } from 'expo-crypto';

// Hermes has no global crypto.getRandomValues; expo-crypto provides it.
export const newId = createUuidV7({ random: getRandomValues });
