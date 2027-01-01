// Talks to GitHub. Used by both the website and the browser extension.
// Every save is one atomic commit holding the images and the updated data/library.json.

const LIB = 'data/library.json';
const MUTATION = `mutation($input: CreateCommitOnBranchInput!) {
  createCommitOnBranch(input: $input) { commit { oid } }
}`;

export const emptyLibrary = () => ({ version: 1, profile: { name: '', about: '' }, channels: {}, blocks: {} });

export const newId = () =>
  Date.now().toString(36) + Math.random().toString(36).slice(2, 7).padEnd(5, '0');

export function normalise(lib) {
  const e = emptyLibrary();
  return { ...e, ...lib, profile: { ...e.profile, ...lib?.profile }, channels: lib?.channels || {}, blocks: lib?.blocks || {} };
}

// One item per line keeps git history small and readable.
export function serialise(lib) {
  const rows = o => {
    const k = Object.keys(o);
    return k.length ? '{\n' + k.map(i => `${JSON.stringify(i)}:${JSON.stringify(o[i])}`).join(',\n') + '\n}' : '{}';
  };
  return `{"version":1,\n"profile":${JSON.stringify(lib.profile)},\n"channels":${rows(lib.channels)},\n"blocks":${rows(lib.blocks)}}\n`;
}

// Changes are small operations, replayed on the newest library. That way the
// extension and an open website tab can both save without overwriting each other.
// Returns the media files that are no longer needed.
export function applyOps(lib, ops) {
  const gone = [];
  for (const op of ops) {
    if (op.do === 'profile') Object.assign(lib.profile, op.patch);
    else if (op.do === 'add') lib[op.in][op.id] = { ...op.value };
    else if (op.do === 'edit') {
      const it = lib[op.in][op.id];
      if (!it) continue;
      // Swapping an image for a better copy leaves the old files unused.
      for (const k of ['src', 'thumb', 'clip']) if (op.patch[k] && it[k] !== op.patch[k] && it[k]?.startsWith('media/')) gone.push(it[k]);
      Object.assign(it, op.patch);
    } else if (op.do === 'delete') {
      const it = lib[op.in][op.id];
      if (!it) continue;
      if (op.in === 'blocks') {
        for (const p of [it.src, it.thumb, it.clip]) if (p && p.startsWith('media/')) gone.push(p);
      } else {
        for (const c of Object.values(lib.channels)) if (c.parent === op.id) c.parent = it.parent || null;
        for (const b of Object.values(lib.blocks)) if (b.channels?.includes(op.id)) b.channels = b.channels.filter(x => x !== op.id);
      }
      delete lib[op.in][op.id];
    }
  }
  return [...new Set(gone)];
}

export function bytesToBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
const blobToBase64 = async b => bytesToBase64(new Uint8Array(await b.arrayBuffer()));

export class Store {
  constructor({ owner, repo, token, branch, api }) {
    Object.assign(this, { owner, repo, token, branch: branch || 'main', api: api || 'https://api.github.com' });
  }

  async req(path, { accept, ...init } = {}) {
    let r;
    try {
      r = await fetch(this.api + path, {
        cache: 'no-store', ...init,
        headers: { Accept: accept || 'application/vnd.github+json', Authorization: `Bearer ${this.token}`, ...(init.body ? { 'Content-Type': 'application/json' } : {}) },
      });
    } catch { throw new Error('GitHub can’t be reached. Check your connection.'); }
    if (r.ok) return r;
    const body = await r.json().catch(() => ({}));
    const err = new Error(
      r.status === 401 ? 'GitHub rejected the token. It may have expired; create a new one and reconnect.'
      : r.status === 429 || (r.status === 403 && /rate limit/i.test(body.message || '')) ? 'GitHub is limiting requests. Wait a few minutes, then retry.'
      : r.status === 403 ? 'The token can’t do this. It needs Contents: Read and write on this repository.'
      : r.status === 404 ? 'Repository not found. Check the name, and that the token covers this repository.'
      : `GitHub error ${r.status}: ${body.message || 'unknown'}`);
    err.status = r.status;
    throw err;
  }

  get base() { return `/repos/${encodeURIComponent(this.owner)}/${encodeURIComponent(this.repo)}`; }

  // Finds the default branch and makes one small commit if needed (this also proves the token can write).
  async connect() {
    const info = await (await this.req(this.base)).json();
    this.branch = info.default_branch;
    this.owner = info.owner.login;
    this.repo = info.name;
    try { await this.req(`${this.base}/contents/.nojekyll?ref=${encodeURIComponent(this.branch)}`); }
    catch (e) {
      if (e.status !== 404) throw e;
      await this.commit([], [{ path: '.nojekyll', blob: new Blob(['\n']) }], 'Set up library');
    }
    return { owner: this.owner, repo: this.repo, branch: this.branch };
  }

  async head() {
    const ref = this.branch.split('/').map(encodeURIComponent).join('/');
    return (await (await this.req(`${this.base}/git/ref/heads/${ref}`)).json()).object.sha;
  }

  async load(oid) {
    oid ||= await this.head();
    try {
      const r = await this.req(`${this.base}/contents/${LIB}?ref=${oid}`, { accept: 'application/vnd.github.raw+json' });
      return { oid, lib: normalise(JSON.parse(await r.text())) };
    } catch (e) {
      if (e.status === 404) return { oid, lib: emptyLibrary() };
      if (e instanceof SyntaxError) throw new Error('data/library.json is damaged. Restore an earlier version from the repository history.');
      throw e;
    }
  }

  async commit(ops, files = [], headline = 'Update library') {
    const additions = [];
    for (const f of files) additions.push({ path: f.path, contents: await blobToBase64(f.blob) });
    for (let attempt = 0; ; attempt++) {
      const { oid, lib } = await this.load();
      const added = new Set(files.map(f => f.path));
      const gone = applyOps(lib, ops);
      const deletions = gone.filter(p => !added.has(p)).map(path => ({ path }));
      const skip = new Set(gone);
      const input = {
        branch: { repositoryNameWithOwner: `${this.owner}/${this.repo}`, branchName: this.branch },
        message: { headline }, expectedHeadOid: oid,
        fileChanges: {
          additions: [...additions.filter(a => !skip.has(a.path)), { path: LIB, contents: bytesToBase64(new TextEncoder().encode(serialise(lib))) }],
          deletions,
        },
      };
      const out = await (await this.req('/graphql', { method: 'POST', body: JSON.stringify({ query: MUTATION, variables: { input } }) })).json();
      if (!out.errors) return { lib, oid: out.data.createCommitOnBranch.commit.oid };
      const msg = out.errors.map(e => e.message).join(' ');
      const stale = out.errors.some(e => e.type === 'STALE_DATA') || /expected.*(head|oid|point)/i.test(msg);
      if (stale && attempt < 6) { await new Promise(r => setTimeout(r, 300 * 2 ** attempt * (0.6 + Math.random()))); continue; }
      throw new Error(/not accessible|permission/i.test(msg) ? 'The token can’t save. It needs Contents: Read and write on this repository.' : `GitHub couldn’t save: ${msg}`);
    }
  }
}

export const siteUrl = ({ owner, repo }) =>
  repo.toLowerCase() === `${owner}.github.io`.toLowerCase() ? `https://${owner}.github.io/` : `https://${owner}.github.io/${repo}/`;

export function safeUrl(u) {
  try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch { return ''; }
}

export function parseVideo(u) {
  let x; try { x = new URL(u); } catch { return null; }
  const h = x.hostname.replace(/^(www|m|music)\./, '');
  let id;
  if (h === 'youtu.be') id = x.pathname.slice(1).split('/')[0];
  else if (h === 'youtube.com' || h === 'youtube-nocookie.com') id = x.searchParams.get('v') || x.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1];
  if (id && /^[\w-]{11}$/.test(id)) {
    const short = x.pathname.startsWith('/shorts/');
    return { site: 'YouTube', id, short, url: short ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
      embed: `https://www.youtube-nocookie.com/embed/${id}`,
      thumbs: [...(short ? ['oardefault'] : []), 'maxresdefault', 'hqdefault'].map(n => `https://i.ytimg.com/vi/${id}/${n}.jpg`) };
  }
  const v = h === 'vimeo.com' && x.pathname.match(/^\/(\d+)/)?.[1];
  return v ? { site: 'Vimeo', id: v, short: false, url: `https://vimeo.com/${v}`, embed: `https://player.vimeo.com/video/${v}`, thumbs: [] } : null;
}
