import { register } from 'node:module';

// The public core API for plugins: `import ... from '@agy-max/core/<file>'`. Anything else in core stays private,
// so a plugin never depends on where the core keeps its internal files.
export const PUBLIC_CORE_MODULES = Object.freeze([
  'agy-fast-bundle.mjs',
  'analytics.mjs',
  'credential-vault.mjs',
  'dashboard.mjs',
  'database.mjs',
  'goals.mjs',
  'launcher.mjs',
  'memory-booster.mjs',
  'package.mjs',
  'paths.mjs',
  'pricing.mjs',
  'prism-service.mjs',
  'protobuf.mjs',
  'proxy.mjs',
  'session-parser.mjs',
  'settings.mjs',
  'ssh-remote.mjs',
  'ssh-uninstall-credentials.mjs',
  'transcript-search.mjs',
  'update-manager.mjs',
  'updates.mjs',
  'workspace-explorer.mjs'
]);

// Client helpers a plugin may ask the core to inline before its own scripts (module.json "coreClientHelpers").
export const PUBLIC_CORE_CLIENT_HELPERS = Object.freeze(['dashboard.mjs', 'account-helpers.mjs', 'zh-tw.mjs']);

let registered = false;
export function registerPluginResolver({ libUrl = new URL('../../lib/', import.meta.url).href } = {}) {
  if (registered) return;
  register('./plugin-resolver-hooks.mjs', import.meta.url, { data: { libUrl, allowed: [...PUBLIC_CORE_MODULES] } });
  registered = true;
}
