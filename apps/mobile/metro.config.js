const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

// Expo's default config detects the pnpm workspace root (watchFolders, nodeModulesPaths).
const config = getDefaultConfig(__dirname);
config.resolver.sourceExts.push('sql'); // drizzle migrations
// whisper.rn -> safe-buffer -> require('buffer'): React Native has no such module (see the shim).
config.resolver.extraNodeModules = {
  ...config.resolver.extraNodeModules,
  buffer: path.resolve(__dirname, 'src/platform/transcriber/buffer-shim.js'),
};
module.exports = config;
