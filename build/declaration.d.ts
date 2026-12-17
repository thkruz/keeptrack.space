declare module 'clean-terminal-webpack-plugin' {
  const CleanTerminalPlugin: any;

  export default CleanTerminalPlugin;
}

declare module '@semantic-release/commit-analyzer' {
  export function analyzeCommits(pluginConfig: Record<string, unknown>, context: Record<string, unknown>): Promise<string | null | undefined>;
}
