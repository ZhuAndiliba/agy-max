import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Plugins are only accepted when signed by a key listed here, whether they come online, from an offline file or a collection.
export const TRUSTED_PLUGIN_KEYS = Object.freeze(JSON.parse(readFileSync(new URL('./trusted-plugin-keys.json', import.meta.url), 'utf8')));

export const keyIdOf = spkiBase64 => createHash('sha256').update(Buffer.from(spkiBase64, 'base64')).digest('hex').slice(0, 16);

// The signature covers the identity and every file digest; validateModuleBundle ties each digest to its bytes.
export function bundleSigningPayload(bundle) {
  const files = [...bundle.files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return Buffer.from(`agy-max-module-v1\n${bundle.id}\n${bundle.version}\n${files.map(f => `${f.path}\t${f.sha256}\n`).join('')}`, 'utf8');
}

export function verifySignature(payload, signature, keys = TRUSTED_PLUGIN_KEYS) {
  if (!signature || signature.alg !== 'ed25519' || typeof signature.keyId !== 'string' || typeof signature.value !== 'string') return false;
  const spki = Object.hasOwn(keys, signature.keyId) ? keys[signature.keyId] : '';
  if (!spki) return false;
  try {
    const key = createPublicKey({ key: Buffer.from(spki, 'base64'), format: 'der', type: 'spki' });
    return verify(null, payload, key, Buffer.from(signature.value, 'base64'));
  } catch {
    return false;
  }
}

export function assertSignedBundle(bundle, keys = TRUSTED_PLUGIN_KEYS) {
  if (!verifySignature(bundleSigningPayload(bundle), bundle?.signature, keys)) throw new Error(`插件包 ${bundle?.id || ''} 签名无效或来源不受信任`);
  return bundle;
}

export function parseSignedCatalog(catalogBytes, signatureText, keys = TRUSTED_PLUGIN_KEYS) {
  let signature;
  try { signature = JSON.parse(String(signatureText)); } catch { signature = null; }
  if (!verifySignature(Buffer.from(catalogBytes), signature, keys)) throw new Error('插件目录签名无效或来源不受信任');
  const catalog = JSON.parse(Buffer.from(catalogBytes).toString('utf8'));
  if (catalog?.format !== 1 || catalog.kind !== 'agy-max-plugin-catalog' || !Array.isArray(catalog.plugins) || typeof catalog.tag !== 'string') {
    throw new Error('插件目录格式无效');
  }
  return catalog;
}
