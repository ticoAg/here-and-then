const { getDefaultConfig } = require('expo/metro-config');

// Expo's default config detects the pnpm workspace root (watchFolders, nodeModulesPaths).
const config = getDefaultConfig(__dirname);
config.resolver.sourceExts.push('sql'); // drizzle migrations
module.exports = config;
