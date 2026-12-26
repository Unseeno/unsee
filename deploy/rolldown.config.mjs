const SERVERS = ['market', 'api', 'engine']

/** Each server becomes one file, so the VPS needs no node_modules. */
export default SERVERS.map((name) => ({
  input: `../backend/src/${name}-main.ts`,
  platform: 'node',
  // The older format of some packages looks for files that aren't there after bundling.
  resolve: { mainFields: ['module', 'main'] },
  output: { file: `build/${name}.mjs`, format: 'esm', codeSplitting: false },
}))
