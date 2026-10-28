// Metro's `require.context` (enabled by Expo). Not part of the default TypeScript libs.
interface NodeRequire {
  context(
    directory: string,
    includeSubdirectories: boolean,
    filter: RegExp,
  ): {
    keys(): string[];
    <T = unknown>(id: string): T;
  };
}
