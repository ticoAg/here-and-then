import expo from 'eslint-config-expo/flat.js';
import prettier from 'eslint-config-prettier';

export default [
  { ignores: ['android/**', 'ios/**', '.expo/**', 'dist/**', 'modules/*/android/**'] },
  ...expo,
  prettier,
];
