const { getDefaultConfig } = require('expo/metro-config');

// Expo's default config detects the pnpm workspace root (watchFolders, nodeModulesPaths).
module.exports = getDefaultConfig(__dirname);
