// Lets one password sign in any browser. The GitHub token is stored in the repository
// encrypted with that password (AES-256-GCM, key from PBKDF2), never in readable form.
import { bytesToBase64 } from './store.js';

export const KEY_FILE = 'data/key.json';
export const MIN_LENGTH = 14;
const ITERATIONS = 1_000_000;
const bytes = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function keyFrom(password, salt, iterations) {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function lock(token, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(password, salt, ITERATIONS), new TextEncoder().encode(token));
  return JSON.stringify({ v: 1, iterations: ITERATIONS, salt: bytesToBase64(salt), iv: bytesToBase64(iv), data: bytesToBase64(new Uint8Array(data)) });
}

export async function unlock(box, password) {
  try {
    const key = await keyFrom(password, bytes(box.salt), box.iterations);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(box.iv) }, key, bytes(box.data)));
  } catch { throw new Error('That password isn’t right.'); }
}

// Returns the encrypted box, or null if no password has been set up.
export async function findBox({ owner, repo, branch = 'main', api = 'https://api.github.com' }) {
  for (const [url, headers] of [
    [`${api}/repos/${owner}/${repo}/contents/${KEY_FILE}`, { Accept: 'application/vnd.github.raw+json' }],
    [`https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${KEY_FILE}`, {}],
  ]) {
    try {
      const r = await fetch(url, { headers, cache: 'no-store' });
      if (r.ok) { const b = await r.json(); if (b.data && b.salt && b.iv) return b; }
    } catch { /* try the next place */ }
  }
  return null;
}
