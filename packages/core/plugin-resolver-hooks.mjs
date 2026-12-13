const PREFIX = '@agy-max/core/';
let libUrl = '';
let allowed = new Set();

export async function initialize(data) {
  libUrl = data.libUrl;
  allowed = new Set(data.allowed);
}

export async function resolve(specifier, context, nextResolve) {
  if (!specifier.startsWith(PREFIX)) return nextResolve(specifier, context);
  const name = specifier.slice(PREFIX.length);
  if (!allowed.has(name)) {
    const error = new Error(`Antigravity Max core does not export ${name} to plugins`);
    error.code = 'ERR_MODULE_NOT_FOUND';
    throw error;
  }
  return { url: new URL(name, libUrl).href, shortCircuit: true };
}
