module.exports = function (api) {
  api.cache(true);
  return {
    presets: ['babel-preset-expo'],
    // drizzle-kit's expo driver emits `import m0000 from './0000_x.sql'`; inline the SQL as a string.
    plugins: [['inline-import', { extensions: ['.sql'] }]],
  };
};
