import { Store, emptyLibrary, normalise, applyOps, newId, safeUrl, parseVideo } from './extension/shared/store.js';
import { lock, unlock, findBox, KEY_FILE, MIN_LENGTH } from './extension/shared/unlock.js';
import { prepareImage } from './extension/shared/media.js';
import { prepareClip, clipExt } from './extension/shared/clips.js';

const $ = s => document.querySelector(s);
const PAGE = 120;                       // tiles rendered at a time
const BATCH = 12 * 1024 * 1024;         // most image data in one commit
const KEY = 'library:' + location.pathname.replace(/index\.html$/, '');

function h(tag, props, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className = v;
    else if (k in e && k !== 'list' && k !== 'draggable') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  e.append(...kids.flat(9).filter(k => k != null && k !== false));
  return e;
}
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(KEY + k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch { } };

/* ---------- state ---------- */
let lib = emptyLibrary();
let cfg = read('cfg', null);
// The site used to live at /library/. Carry that browser's connection over so nobody has to reconnect.
const OLD = 'library:/library/cfg';
let moved = false;
if (!cfg && !KEY.endsWith(':/library/')) {
  try { cfg = JSON.parse(localStorage.getItem(OLD)); moved = !!cfg; } catch { }
}
let store = cfg && new Store(cfg);
let prefs = { sort: 'new', view: 'grid', size: 220, ...read('prefs', {}) };
let headOid = null, loadError = '', ready = false;
let jobs = [], flushing = false, timer = 0, saveError = '', processing = 0;
let picking = false, picked = new Set(), lastPicked = null;
let shown = PAGE, current = [], openId = null;
const local = new Map();                // path -> object URL for images added in this tab
const canEdit = () => !!store;

const guess = (() => {
  const m = location.hostname.match(/^(.+)\.github\.io$/);
  return m ? { owner: m[1], repo: location.pathname.split('/')[1] || location.hostname, branch: 'main' } : null;
})();

/* ---------- saving ---------- */
function change(ops, files = []) {
  applyOps(lib, ops);
  for (const f of files) local.set(f.path, URL.createObjectURL(f.blob));
  jobs.push({ ops, files });
  saveError = '';
  schedule();
  status();
}
const edit = (where, id, patch) => change([{ do: 'edit', in: where, id, patch }]);
const schedule = (ms = 900) => { clearTimeout(timer); timer = setTimeout(flush, ms); };

async function flush() {
  if (flushing || !jobs.length || !store) return;
  flushing = true; status();
  const take = [];
  let size = 0;
  for (const j of jobs) {
    const s = j.files.reduce((n, f) => n + f.blob.size, 0);
    if (take.length && size + s > BATCH) break;
    take.push(j); size += s;
  }
  const ops = take.flatMap(j => j.ops), files = take.flatMap(j => j.files);
  const adds = ops.filter(o => o.do === 'add' && o.in === 'blocks').length;
  try {
    const res = await store.commit(ops, files, adds ? `Add ${adds} block${adds > 1 ? 's' : ''}` : 'Update library');
    jobs.splice(0, take.length);
    adopt(res);
  } catch (e) { saveError = e.message; toast(e.message); }
  flushing = false; status();
  if (jobs.length && !saveError) schedule(50);
}

function adopt({ lib: fresh, oid }) {
  for (const j of jobs) applyOps(fresh, j.ops);
  const same = JSON.stringify(fresh) === JSON.stringify(lib);
  lib = fresh; headOid = oid;
  if (!same) render();
}

async function refresh() {
  if (!store || flushing || jobs.length) return;
  try {
    const oid = await store.head();
    if (oid === headOid || jobs.length || flushing) return;
    const got = await store.load(oid);
    if (!flushing) adopt(got);
  } catch { /* try again on next focus */ }
}

async function load() {
  loadError = '';
  try {
    if (store && moved) {
      cfg = { ...await store.connect(), token: store.token };
      write('cfg', cfg); localStorage.removeItem(OLD); moved = false;
    }
    if (store) { const r = await store.load(); lib = r.lib; headOid = r.oid; }
    else {
      const r = await fetch('data/library.json', { cache: 'no-cache' });
      if (!r.ok) throw new Error('data/library.json is missing.');
      lib = normalise(await r.json());
    }
  } catch (e) { loadError = e.message; }
  ready = true;
  render();
}

function status() {
  const s = $('#status'); if (!s) return;
  s.replaceChildren();
  if (!canEdit()) return;
  if (saveError) s.append(h('button', { class: 'bad', onclick: () => { saveError = ''; flush(); } }, 'Not saved. Retry'));
  else if (processing) s.append(`Preparing ${processing}…`);
  else if (jobs.length || flushing) s.append('Saving…');
  else s.append('Saved');
}
addEventListener('beforeunload', e => { if (jobs.length || flushing || processing) e.preventDefault(); });
addEventListener('focus', refresh);
addEventListener('online', () => { saveError = ''; flush(); });

let toastTimer;
function toast(msg) { $('#toast').textContent = msg; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').textContent = '', 6000); }

/* ---------- images ---------- */
// GitHub Pages takes a minute or more to publish a new image, so recent ones
// come straight from the repository and older ones from the site. Each falls back to the other.
function img(block, full) {
  const path = (full ? block.src : block.thumb || block.src) || block.thumb;
  if (!path) return null;
  const e = h('img', { alt: block.title || '', loading: full ? 'eager' : 'lazy', decoding: full ? 'sync' : 'async', draggable: 'false' });
  if (!path.startsWith('media/')) { e.src = safeUrl(path); return e; }
  if (local.has(path)) { e.src = local.get(path); return e; }
  const g = cfg || guess;
  const urls = [path];
  if (g) urls.push(`https://raw.githubusercontent.com/${g.owner}/${g.repo}/${g.branch}/${path}`);
  if (Date.now() - block.created < 15 * 60e3) urls.reverse();
  e.src = urls.shift();
  e.onerror = () => { const n = urls.shift(); if (n) e.src = n; else e.onerror = null; };
  return e;
}

// Every place a clip can be played from, best first.
function clipUrls(b) {
  const out = [], path = b.clip || '', g = cfg || guess;
  if (local.has(path)) out.push(local.get(path));
  else if (path.startsWith('media/')) {
    out.push(path);
    if (g) out.push(`https://raw.githubusercontent.com/${g.owner}/${g.repo}/${g.branch}/${path}`);
    if (Date.now() - b.created < 15 * 60e3) out.reverse();
  } else out.push(safeUrl(path));
  if (b.from) out.push(safeUrl(b.from));
  return [...new Set(out.filter(Boolean))];
}
function player(b, props) {
  const urls = clipUrls(b), v = h('video', { playsInline: true, loop: true, ...props });
  v.addEventListener('error', () => { const n = urls.shift(); if (n) v.src = n; });
  v.src = urls.shift() || '';
  return v;
}
// A still from the clip, for its cover.
async function coverOf(file) {
  const v = h('video', { muted: true, playsInline: true, preload: 'auto' }), url = URL.createObjectURL(file);
  try {
    await new Promise((ok, no) => {
      v.onloadeddata = () => { v.currentTime = Math.min(0.5, (v.duration || 1) / 4); };
      v.onseeked = ok; v.onerror = () => no(new Error('This browser can’t play this video. Save it as MP4 and try again.'));
      setTimeout(() => no(new Error('This video took too long to open.')), 20000);
      v.src = url;
    });
    const c = new OffscreenCanvas(v.videoWidth, v.videoHeight);
    c.getContext('2d').drawImage(v, 0, 0);
    return await c.convertToBlob({ type: 'image/png' });
  } finally { v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); }
}

/* ---------- queries ---------- */
function route() {
  const [path, qs] = location.hash.replace(/^#/, '').split('?');
  const p = path.split('/').filter(Boolean).map(s => { try { return decodeURIComponent(s); } catch { return s; } });
  return { page: p[0] || 'all', id: p[1], q: new URLSearchParams(qs || '').get('q') || '' };
}
const channelHref = id => `#/channel/${id}`;
const blocks = () => Object.entries(lib.blocks).map(([id, b]) => ({ ...b, id }));
const channels = () => Object.entries(lib.channels).map(([id, c]) => ({ ...c, id }));
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byName = (a, b) => collator.compare(a.title || '', b.title || '');
function sorted(a) {
  return a.sort(prefs.sort === 'name' ? byName : prefs.sort === 'old' ? (x, y) => x.created - y.created : (x, y) => y.created - x.created);
}
function trail(id) {
  const out = [], seen = new Set();
  while (id && lib.channels[id] && !seen.has(id)) { seen.add(id); out.unshift({ ...lib.channels[id], id }); id = lib.channels[id].parent; }
  return out;
}
const fullName = id => trail(id).map(c => c.title).join(' / ');
function allTags() {
  const m = new Map();
  for (const b of Object.values(lib.blocks)) for (const t of b.tags || []) m.set(t, (m.get(t) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0]));
}
function query(r) {
  let bs = blocks(), cs = channels();
  const live = id => id && lib.channels[id];
  if (r.page === 'channel') { bs = bs.filter(b => b.channels?.includes(r.id)); cs = cs.filter(c => c.parent === r.id); }
  else if (r.page === 'tag') { bs = bs.filter(b => b.tags?.includes(r.id)); cs = []; }
  else if (r.page === 'unsorted') { bs = bs.filter(b => !b.channels?.some(live)); cs = []; }
  else if (r.page === 'blocks') cs = [];
  else if (r.page === 'channels') bs = [];
  else if (!r.q) cs = cs.filter(c => !live(c.parent));
  if (r.q) {
    const words = r.q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = s => { s = s.toLowerCase(); return words.every(w => s.includes(w)); };
    bs = bs.filter(b => hit([b.title, b.note, b.text, b.source, ...(b.tags || []), ...(b.channels || []).map(c => lib.channels[c]?.title)].join(' ')));
    cs = cs.filter(c => hit([c.title, c.note].join(' ')));
  }
  return { bs: sorted(bs), cs: sorted(cs) };
}

/* ---------- page ---------- */
function topbar() {
  const r = route(), name = lib.profile.name || 'Keepsake';
  const sep = () => h('span', { class: 'sep' }, '/');
  const crumbs = [h('a', { href: '#/' }, name)];
  if (r.page === 'channel') for (const c of trail(r.id)) crumbs.push(sep(), h('a', { class: 'ch', href: channelHref(c.id) }, c.title));
  if (r.page === 'tag') crumbs.push(sep(), h('a', { href: '#/tags' }, 'Tags'), sep(), r.id);
  document.title = [...crumbs].map(c => c.textContent ?? c).join(' ').trim();
  const had = document.activeElement?.id === 'search', old = $('#search');
  const box = old || h('input', { id: 'search', type: 'search', placeholder: 'Search', 'aria-label': 'Search', oninput: search });
  if (!had) box.value = r.q;
  const bits = [h('div', { class: 'crumbs' }, crumbs), h('span', { id: 'status' }), box,
    canEdit() && h('button', { onclick: () => channelDialog() }, 'New channel'),
    h('button', { class: 'text', onclick: settings }, canEdit() ? 'Settings' : 'Sign in')].filter(Boolean);
  $('#top').replaceChildren(...bits);
  if (had) box.focus();
  status();
}
let searchTimer;
function search(e) {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    const r = route(), v = e.target.value.trim();
    const page = r.page === 'all' || r.page === 'tags' ? '#/' : `#/${r.page}${r.id ? '/' + encodeURIComponent(r.id) : ''}`;
    history.replaceState(null, '', page + (v ? '?q=' + encodeURIComponent(v) : ''));
    shown = PAGE; render();
  }, 120);
}

function bar(r) {
  const tab = (href, label, page) => h('a', { href, class: 'text', 'aria-current': r.page === page ? 'page' : null }, label);
  const inChannel = r.page === 'channel';
  const pref = (k, v) => { prefs[k] = v; write('prefs', prefs); shown = PAGE; render(); };
  const select = (k, label, opts) => h('select', { 'aria-label': label, onchange: e => pref(k, e.target.value) },
    opts.map(([v, t]) => h('option', { value: v, selected: prefs[k] === v }, t)));
  return h('nav', { class: 'bar' },
    inChannel ? [canEdit() && h('button', { class: 'text', onclick: () => channelDialog(null, r.id) }, 'New channel inside'),
      canEdit() && h('button', { class: 'text', onclick: () => channelDialog(r.id) }, 'Edit channel')]
      : [tab('#/', 'All', 'all'), tab('#/channels', 'Channels', 'channels'), tab('#/blocks', 'Blocks', 'blocks'), tab('#/unsorted', 'Unsorted', 'unsorted'), tab('#/tags', 'Tags', 'tags')],
    h('span', { class: 'gap' }),
    r.page !== 'tags' && [
      canEdit() && h('button', { class: 'text', 'aria-pressed': String(picking), onclick: () => { picking = !picking; picked.clear(); render(); } }, picking ? 'Stop selecting' : 'Select'),
      select('sort', 'Sort', [['new', 'Newest first'], ['old', 'Oldest first'], ['name', 'By name']]),
      select('view', 'View', [['grid', 'Grid'], ['table', 'Table']]),
      prefs.view === 'grid' && h('input', { type: 'range', min: 120, max: 420, step: 20, value: prefs.size, 'aria-label': 'Tile size',
        oninput: e => { prefs.size = +e.target.value; document.documentElement.style.setProperty('--size', prefs.size + 'px'); write('prefs', prefs); } })]);
}

let observer;
function render() {
  const r = route(), main = $('#main');
  document.documentElement.style.setProperty('--size', prefs.size + 'px');
  topbar(); bulkbar();
  if (!ready) return main.replaceChildren();
  if (loadError) return main.replaceChildren(h('div', { class: 'empty' }, h('p', {}, loadError), h('button', { class: 'btn', onclick: load }, 'Try again')));
  if (r.page === 'channel' && !lib.channels[r.id]) return main.replaceChildren(h('div', { class: 'empty' }, h('p', {}, 'This channel no longer exists.'), h('a', { class: 'btn', href: '#/' }, 'Go to all')));

  const about = r.page === 'channel' ? lib.channels[r.id].note : r.page === 'all' && !r.q ? lib.profile.about : '';
  const head = [about && h('p', { class: 'about' }, about), bar(r)].filter(Boolean);
  if (r.page === 'tags') {
    const t = allTags();
    return main.replaceChildren(...head, t.length ? h('div', { class: 'tags' }, t.map(([n, c]) => h('a', { class: 'tag', href: '#/tag/' + encodeURIComponent(n) }, n, h('small', {}, c))))
      : h('p', { class: 'empty' }, 'No tags yet. Open any block to add some.'));
  }
  const { bs, cs } = query(r);
  current = bs.map(b => b.id);
  const all = [...cs.map(c => ['c', c]), ...bs.map(b => ['b', b])];
  const table = prefs.view === 'table';
  const counts = {}; const covers = {};
  for (const b of sorted(blocks())) for (const c of b.channels || []) { counts[c] = (counts[c] || 0) + 1; if (b.thumb || b.src) (covers[c] ||= []).length < 4 && covers[c].push(b); }
  const make = ([k, x]) => k === 'c' ? (table ? channelRow(x, counts) : channelTile(x, counts, covers)) : (table ? blockRow(x) : blockTile(x));

  const showAdder = canEdit() && !r.q && !['channels', 'tag'].includes(r.page);
  let body, wrap;
  if (table) {
    body = h('tbody', {}, all.slice(0, shown).map(make));
    wrap = h('table', {}, h('thead', {}, h('tr', {}, ['', 'Name', 'Channels', 'Tags', 'Added'].map(t => h('th', {}, t)))), body);
  } else wrap = body = h('div', { class: 'grid' }, showAdder && adder(), all.slice(0, shown).map(make));

  const empty = !all.length && h('div', { class: 'empty' },
    r.q ? h('p', {}, `Nothing matches “${r.q}”.`)
    : !canEdit() && !Object.keys(lib.blocks).length ? [h('p', {}, 'This library is empty. If it’s yours, sign in to start saving.'), h('button', { class: 'btn main', onclick: settings }, 'Sign in')]
    : r.page === 'channels' ? h('p', {}, 'No channels yet. Create one to group blocks; channels can sit inside other channels.')
    : r.page === 'unsorted' ? h('p', {}, 'Everything is in a channel.')
    : canEdit() ? h('p', {}, 'Drop images anywhere, paste them, or save from any site with the browser extension.') : h('p', {}, 'Nothing here yet.'));
  const more = h('div', { class: 'more' });
  const y = scrollY;
  main.replaceChildren(...head, wrap, ...(empty ? [empty] : []), more);
  scrollTo(0, y);
  observer?.disconnect();
  observer = new IntersectionObserver(es => {
    if (!es[0].isIntersecting || shown >= all.length) return;
    body.append(...all.slice(shown, shown + PAGE).map(make));
    shown += PAGE;
    observer.unobserve(more); observer.observe(more);
  }, { rootMargin: '1200px' });
  observer.observe(more);
}

/* ---------- tiles ---------- */
const count = n => `${n || 0} block${n === 1 ? '' : 's'}`;
const holds = (id, counts) => {
  const n = Object.values(lib.channels).filter(c => c.parent === id).length, sub = `${n} channel${n === 1 ? '' : 's'}`;
  return n ? (counts[id] ? `${count(counts[id])}, ${sub}` : sub) : count(counts[id]);
};
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
const date = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

function dropTarget(id) {
  return canEdit() ? {
    ondragover: e => { if (e.dataTransfer.types.includes('text/x-block')) { e.preventDefault(); e.currentTarget.classList.add('over'); } },
    ondragleave: e => e.currentTarget.classList.remove('over'),
    ondrop: e => {
      const raw = e.dataTransfer.getData('text/x-block'); if (!raw) return;
      e.preventDefault(); e.stopPropagation(); e.currentTarget.classList.remove('over');
      const ids = JSON.parse(raw); connect(ids, id, true);
      toast(`${ids.length > 1 ? count(ids.length) : 'Block'} added to ${lib.channels[id].title}`); render();
    } } : {};
}
function connect(ids, channel, on) {
  change(ids.filter(i => lib.blocks[i]).map(i => {
    const s = new Set(lib.blocks[i].channels || []); on ? s.add(channel) : s.delete(channel);
    return { do: 'edit', in: 'blocks', id: i, patch: { channels: [...s] } };
  }));
}
function channelTile(c, counts, covers) {
  const cv = covers[c.id] || [];
  return h('div', { class: 'cell chan', ...dropTarget(c.id) }, h('a', { class: 'sq', href: channelHref(c.id) },
    h('span', { class: 'name' }, c.title, h('small', {}, holds(c.id, counts))),
    cv.length > 0 && h('span', { class: 'strip' }, cv.map(b => h('span', { style: 'overflow:hidden' }, img(b))))), h('span', { class: 'cap' }));
}
const channelRow = (c, counts) => h('tr', { ...dropTarget(c.id), onclick: () => location.hash = channelHref(c.id) },
  h('td'), h('td', {}, h('a', { href: channelHref(c.id), style: 'color:var(--link)' }, c.title)), h('td', {}, holds(c.id, counts)), h('td'), h('td', {}, date(c.created)));

function click(id, e) {
  if (!picking) return openBlock(id);
  e.preventDefault();
  if (e.shiftKey && lastPicked && current.includes(lastPicked)) {
    const [a, b] = [current.indexOf(lastPicked), current.indexOf(id)].sort((x, y) => x - y);
    current.slice(a, b + 1).forEach(i => picked.add(i));
  } else picked.has(id) ? picked.delete(id) : picked.add(id);
  lastPicked = id;
  document.querySelectorAll('[data-id]').forEach(el => el.classList.toggle('picked', picked.has(el.dataset.id)));
  bulkbar();
}
function face(b) {
  const im = img(b);
  if (b.type === 'text') return h('button', { class: 'sq words' }, (b.text || '').slice(0, 600));
  if (b.type === 'clip') {
    const sq = h('button', { class: 'sq' }, im, h('span', { class: 'play' }, 'Video'));
    let v;
    sq.addEventListener('pointerenter', e => {
      if (e.pointerType === 'touch' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      v = player(b, { muted: true, autoplay: true, class: 'preview' });
      v.addEventListener('playing', () => v?.classList.add('on'));
      sq.append(v);
    });
    sq.addEventListener('pointerleave', () => { if (v) { v.pause(); v.removeAttribute('src'); v.load(); v.remove(); v = null; } });
    return sq;
  }
  if (!im) return h('button', { class: 'sq link' }, b.title || b.source);
  return h('button', { class: 'sq' }, im, b.type === 'video' && h('span', { class: 'play' }, 'Play'), b.type === 'link' && h('span', { class: 'play' }, host(b.source)));
}
function blockTile(b) {
  const el = h('div', { class: 'cell' + (picked.has(b.id) ? ' picked' : ''), onclick: e => click(b.id, e) }, face(b), h('span', { class: 'cap', title: b.title || '' }, b.title || ''));
  el.firstChild.setAttribute('aria-label', b.title || 'Untitled');
  el.dataset.id = b.id;
  if (canEdit()) {
    el.draggable = true;
    el.addEventListener('dragstart', e => e.dataTransfer.setData('text/x-block', JSON.stringify(picked.has(b.id) ? [...picked] : [b.id])));
  }
  return el;
}
function blockRow(b) {
  const el = h('tr', { class: picked.has(b.id) ? 'picked' : '', onclick: e => click(b.id, e) }, h('td', {}, img(b)),
    h('td', {}, h('button', {}, b.title || (b.text || b.source || 'Untitled').slice(0, 80))),
    h('td', {}, (b.channels || []).map(c => lib.channels[c]?.title).filter(Boolean).join(', ')), h('td', {}, (b.tags || []).join(', ')), h('td', {}, date(b.created)));
  el.dataset.id = b.id;
  return el;
}

/* ---------- adding ---------- */
let adderNode;
function adder() {
  if (adderNode) return adderNode;
  const file = h('input', { type: 'file', accept: 'image/*,video/mp4,video/webm,video/quicktime', multiple: true, hidden: true, onchange: () => { addFiles([...file.files]); file.value = ''; } });
  const ta = h('textarea', { placeholder: 'Drop or paste images and videos, paste a link, or write something', 'aria-label': 'Add a block',
    onkeydown: e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit(); } });
  const submit = () => { const v = ta.value.trim(); if (v) { ta.value = ''; addText(v); } };
  return adderNode = h('div', { class: 'cell adder' }, h('div', { class: 'sq' }, ta,
    h('div', { class: 'row' }, h('button', { class: 'text', onclick: () => file.click() }, 'Choose files'), h('button', { onclick: submit }, 'Add'))), file, h('span', { class: 'cap' }));
}
const here = () => { const r = route(); return { channels: r.page === 'channel' && lib.channels[r.id] ? [r.id] : [], tags: r.page === 'tag' ? [r.id] : [] }; };
const block = (type, fields, at = here()) => ({ type, title: '', note: '', ...at, created: Date.now(), ...fields });
const addOp = (id, value) => ({ do: 'add', in: 'blocks', id, value });

async function addFiles(files) {
  files = files.filter(f => /^(image|video)\//.test(f.type) || clipExt(f.type, f.name));
  if (!files.length) return toast('Only images and videos can be added this way.');
  const at = here(), failed = [];
  processing += files.length; status();
  let painted = 0;
  for (const f of files) {
    const id = newId();
    try {
      const clip = !f.type.startsWith('image/');
      const { files: out, fields } = clip ? await prepareClip(f, id, { name: f.name, cover: f.size <= 25 * 1024 * 1024 ? await coverOf(f) : null }) : await prepareImage(f, id);
      change([addOp(id, block(clip ? 'clip' : 'image', { title: /^image\.\w+$/.test(f.name) ? '' : f.name.replace(/\.\w+$/, ''), ...fields }, at))], out);
      if (Date.now() - painted > 800) { render(); painted = Date.now(); }
    } catch (e) { failed.push(`${f.name}: ${e.message}`); }
    processing--; status();
  }
  render();
  if (failed.length) toast(failed.length === 1 ? failed[0] : `${failed.length} files couldn’t be added. ${failed[0]}`);
}
async function addText(v) {
  const url = /^https?:\/\/\S+$/.test(v) && safeUrl(v), id = newId(), at = here();
  if (!url) change([addOp(id, block('text', { text: v }, at))]);
  else {
    const vid = parseVideo(url);
    if (vid) change([addOp(id, block('video', { source: vid.url, title: `${vid.site} ${vid.short ? 'Short' : 'video'}`, thumb: vid.thumbs.at(-1) }, at))]);
    else {
      let done = false;
      try {
        const r = await fetch(url), b = await r.blob();
        if (r.ok && b.type.startsWith('image/')) { const p = await prepareImage(b, id); change([addOp(id, block('image', { source: url, ...p.fields }, at))], p.files); done = true; }
      } catch { /* most sites block this; the extension doesn't have that limit */ }
      if (!done) {
        change([addOp(id, block('link', { source: url, title: host(url) }, at))]);
        if (/\.(jpe?g|png|webp|gif|avif)(\?|$)/i.test(url)) toast('That site blocks copying the image, so the link was saved. Use the browser extension to save the image itself.');
      }
    }
  }
  render();
}
let depth = 0;
const hasFiles = e => canEdit() && e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; $('#drop').hidden = false; } });
addEventListener('dragleave', e => { if (hasFiles(e) && --depth <= 0) { depth = 0; $('#drop').hidden = true; } });
addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; $('#drop').hidden = true; addFiles([...e.dataTransfer.files]); });
addEventListener('paste', e => {
  if (!canEdit() || $('#dialog').open) return;
  const files = [...e.clipboardData.files];
  if (files.length) { e.preventDefault(); return addFiles(files); }
  if (/INPUT|TEXTAREA/.test(document.activeElement.tagName)) return;
  const t = e.clipboardData.getData('text').trim(); if (t) addText(t);
});

/* ---------- shared controls ---------- */
function confirmButton(label, sure, fn) {
  let armed = false;
  return h('button', { class: 'bad', onclick: e => {
    if (armed) return fn();
    armed = true; const b = e.currentTarget; b.textContent = sure;
    setTimeout(() => { armed = false; b.textContent = label; }, 4000);
  } }, label);
}
function channelPicker(isOn, toggle) {
  const input = h('input', { placeholder: 'Find or create a channel', 'aria-label': 'Find or create a channel' }), ul = h('ul');
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const list = channels().map(c => ({ ...c, title: fullName(c.id) })).filter(c => c.title.toLowerCase().includes(q)).sort((a, b) => isOn(b.id) - isOn(a.id) || byName(a, b));
    const exact = channels().some(c => c.title.toLowerCase() === q);
    ul.replaceChildren(...(q && !exact ? [h('li', {}, h('button', { onclick: make }, `Create “${input.value.trim()}”`))] : []),
      ...list.slice(0, 60).map(c => h('li', {}, h('button', { class: isOn(c.id) ? 'on' : '', 'aria-pressed': String(isOn(c.id)), onclick: () => { toggle(c.id, !isOn(c.id)); draw(); } }, c.title, isOn(c.id) ? h('span', {}, 'Added') : ''))));
  };
  const make = () => { const id = newId(); change([{ do: 'add', in: 'channels', id, value: { title: input.value.trim(), note: '', parent: null, created: Date.now() } }]); input.value = ''; toggle(id, true); draw(); };
  input.addEventListener('input', draw);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ul.querySelector('button')?.click(); } });
  draw();
  return h('div', { class: 'pick' }, input, ul);
}
const cleanTags = s => s.split(',').map(t => t.trim().replace(/^#/, '').toLowerCase()).filter(Boolean);
function tagInput(add) {
  return [h('input', { class: 'field', placeholder: 'Add a tag, then Enter', 'aria-label': 'Add tags', list: 'taglist',
    onkeydown: e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); const t = cleanTags(e.target.value); e.target.value = ''; if (t.length) add(t); } },
    onchange: e => { const t = cleanTags(e.target.value); e.target.value = ''; if (t.length) add(t); } }),
    h('datalist', { id: 'taglist' }, allTags().slice(0, 300).map(([t]) => h('option', { value: t })))];
}

/* ---------- one block ---------- */
function openBlock(id) { openId = id; panel(); }
function closeBlock() { document.activeElement?.blur(); openId = null; $('#panel').replaceChildren(); render(); }
function step(d) { const n = current[current.indexOf(openId) + d]; if (n) { document.activeElement?.blur(); openBlock(n); } }

// Swipe left or right on a phone. Leaves the video controls, text and pinch zoom alone.
function swipe() {
  let from = null;
  return {
    ontouchstart: e => { from = e.touches.length === 1 && !/VIDEO|TEXTAREA/.test(e.target.tagName) ? e.touches[0] : null; },
    ontouchmove: e => { if (e.touches.length > 1) from = null; },
    ontouchend: e => {
      if (!from || (visualViewport?.scale || 1) > 1.05) return;
      const t = e.changedTouches[0], dx = t.clientX - from.clientX, dy = t.clientY - from.clientY;
      if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { e.preventDefault(); step(dx < 0 ? 1 : -1); }
    },
  };
}

function panel() {
  const id = openId, b = lib.blocks[id]; if (!b) return closeBlock();
  const own = canEdit(), i = current.indexOf(id), src = safeUrl(b.source);
  const save = (k, v) => { if ((lib.blocks[id]?.[k] || '') !== v) edit('blocks', id, { [k]: v }); };
  const vid = b.type === 'video' && parseVideo(b.source);
  const big = b.type === 'image' && h('a', { target: '_blank', rel: 'noopener', style: 'color:var(--link)' }, 'Open full size');
  function fullImage() {
    const i = img(b, true);
    if (!i || !big) return i;
    i.addEventListener('load', () => big.href = i.currentSrc);
    i.addEventListener('click', () => big.click());
    i.style.cursor = 'zoom-in';
    return i;
  }
  const stage = vid ? h('iframe', { src: vid.embed, class: vid.short ? 'tall' : '', allow: 'fullscreen; encrypted-media; picture-in-picture', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin', title: b.title || 'Video' })
    : b.type === 'clip' ? player(b, { controls: true, autoplay: true, 'aria-label': b.title || 'Video' })
    : b.type === 'text' ? (own ? h('textarea', { value: b.text || '', 'aria-label': 'Text', onchange: e => save('text', e.target.value) }) : h('div', { class: 'read' }, b.text || ''))
    : fullImage() || h('a', { class: 'btn', href: src, target: '_blank', rel: 'noopener noreferrer' }, 'Open ' + host(src));

  const after = lib.blocks[current[i + 1]];
  if (i >= 0 && after?.type === 'image') img(after, true);

  const tagBox = h('div'), drawTags = () => tagBox.replaceChildren(h('div', { class: 'tags', style: own ? 'margin-bottom:8px' : '' }, (lib.blocks[id]?.tags || []).map(t =>
    h('span', { class: 'tag' }, h('a', { href: '#/tag/' + encodeURIComponent(t), onclick: () => closeBlock() }, t),
      own && h('button', { class: 'text', 'aria-label': `Remove tag ${t}`, onclick: () => { edit('blocks', id, { tags: lib.blocks[id].tags.filter(x => x !== t) }); drawTags(); } }, '×')))));
  drawTags();
  const isOn = c => !!lib.blocks[id]?.channels?.includes(c);
  const facts = [['Added', date(b.created)], b.w && ['Original size', `${b.w} × ${b.h}`], big && ['File', big], b.type === 'clip' && ['File', h('a', { href: b.clip.startsWith('media/') ? b.clip : safeUrl(b.clip), target: '_blank', rel: 'noopener', style: 'color:var(--link)' }, b.clip.startsWith('media/') ? 'Open video' : `Plays from ${host(b.clip)}`)],
    src && ['Source', h('a', { href: src, target: '_blank', rel: 'noopener noreferrer', style: 'color:var(--link)' }, host(src))]].filter(Boolean);
  const mine = (b.channels || []).filter(c => lib.channels[c]);

  $('#panel').replaceChildren(
    h('div', { class: 'stage', ...swipe() }, h('div', { class: 'nav' }, h('button', { onclick: closeBlock }, 'Close'), h('span', { style: 'flex:1' }),
      current.length > 1 && i >= 0 && h('span', { class: 'text' }, `${i + 1} of ${current.length}`)),
      i > 0 && h('button', { class: 'arrow prev', 'aria-label': 'Previous', title: 'Previous (←)', onclick: () => step(-1) }), stage,
      i >= 0 && i < current.length - 1 && h('button', { class: 'arrow next', 'aria-label': 'Next', title: 'Next (→)', onclick: () => step(1) })),
    h('aside', { class: 'side' },
      own ? h('input', { class: 'title', value: b.title || '', placeholder: 'Untitled', 'aria-label': 'Name', onchange: e => save('title', e.target.value.trim()), onkeydown: e => e.key === 'Enter' && e.target.blur() }) : h('h2', { style: 'font-size:19px;font-weight:normal' }, b.title || 'Untitled'),
      own ? h('textarea', { class: 'field', value: b.note || '', placeholder: 'Add a note', 'aria-label': 'Note', onchange: e => save('note', e.target.value.trim()) }) : b.note && h('div', { style: 'white-space:pre-wrap' }, b.note),
      (own || b.tags?.length > 0) && h('div', {}, h('h3', {}, 'Tags'), tagBox, own && tagInput(t => { edit('blocks', id, { tags: [...new Set([...(lib.blocks[id].tags || []), ...t])] }); drawTags(); })),
      (own || mine.length > 0) && h('div', {}, h('h3', {}, 'Channels'), own ? channelPicker(isOn, (c, on) => connect([id], c, on)) : mine.map(c => h('div', {}, h('a', { href: channelHref(c), onclick: () => closeBlock(), style: 'color:var(--link)' }, fullName(c))))),
      h('dl', { class: 'facts' }, facts.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      own && h('div', { class: 'acts' }, confirmButton('Delete block', 'Click again to delete', () => { const next = current[i + 1]; change([{ do: 'delete', in: 'blocks', id }]); closeBlock(); if (next && lib.blocks[next]) openBlock(next); }))));
}
addEventListener('keydown', e => {
  if ($('#dialog').open || e.metaKey || e.ctrlKey || e.altKey) return;
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (e.key === 'Escape') { if (openId) closeBlock(); else if (picking) { picking = false; picked.clear(); render(); } }
  else if (typing) return;
  else if (openId && e.key === 'ArrowRight') step(1);
  else if (openId && e.key === 'ArrowLeft') step(-1);
  else if (!openId && e.key === '/') { e.preventDefault(); $('#search').focus(); }
});

/* ---------- many blocks ---------- */
function bulkbar() {
  const el = $('#bulk');
  if (!picking) return el.replaceChildren();
  const ids = () => [...picked].filter(i => lib.blocks[i]), n = ids().length, r = route();
  const need = fn => () => ids().length && fn();
  el.replaceChildren(h('strong', {}, `${n} selected`),
    h('button', { class: 'text', onclick: () => { current.forEach(i => picked.add(i)); render(); } }, `Select all ${current.length}`),
    ...(n ? [h('button', { onclick: need(() => dialog('Add to channel', channelPicker(c => ids().every(i => lib.blocks[i].channels?.includes(c)), (c, on) => connect(ids(), c, on)), done())) }, 'Add to channel'),
      h('button', { onclick: need(() => dialog(`Tag ${count(n)}`, ...tagInput(t => { change(ids().map(i => ({ do: 'edit', in: 'blocks', id: i, patch: { tags: [...new Set([...(lib.blocks[i].tags || []), ...t])] } }))); toast(`Tagged ${count(ids().length)}: ${t.join(', ')}`); }), done())) }, 'Tag'),
      ...(r.page === 'channel' ? [h('button', { onclick: need(() => { connect(ids(), r.id, false); picked.clear(); render(); }) }, 'Remove from channel')] : []),
      confirmButton('Delete', `Delete ${n}?`, () => { change(ids().map(id => ({ do: 'delete', in: 'blocks', id }))); picked.clear(); render(); })] : []));
}

/* ---------- dialogs ---------- */
const dlg = $('#dialog');
function dialog(title, ...kids) { dlg.replaceChildren(h('h2', {}, title), h('div', { style: 'display:grid;gap:14px' }, kids)); dlg.showModal(); }
const done = () => h('div', { class: 'acts' }, h('button', { class: 'btn main', onclick: () => dlg.close() }, 'Done'));
dlg.addEventListener('close', () => { if (dlg.open) return; dlg.replaceChildren(); if (ready) render(); });

function channelDialog(id, parent = null) {
  const c = id ? lib.channels[id] : { title: '', note: '', parent };
  const title = h('input', { class: 'field', value: c.title, required: true }), note = h('textarea', { class: 'field', value: c.note || '', rows: 3 });
  const options = channels().filter(x => !id || !trail(x.id).some(t => t.id === id)).map(x => ({ id: x.id, title: fullName(x.id) })).sort(byName);
  const sel = h('select', { class: 'field' }, h('option', { value: '' }, 'Top level'), options.map(x => h('option', { value: x.id, selected: x.id === c.parent }, x.title)));
  dialog(id ? 'Edit channel' : 'New channel', h('form', { onsubmit: e => {
    e.preventDefault();
    const v = { title: title.value.trim(), note: note.value.trim(), parent: sel.value || null }; if (!v.title) return;
    if (id) edit('channels', id, v); else change([{ do: 'add', in: 'channels', id: newId(), value: { ...v, created: Date.now() } }]);
    dlg.close();
  } }, h('label', {}, 'Name', title), h('label', {}, 'Note', note), h('label', {}, 'Inside', sel),
    h('div', { class: 'acts' }, id && confirmButton('Delete channel', 'Click again. Blocks are kept', () => { const up = c.parent; change([{ do: 'delete', in: 'channels', id }]); dlg.close(); location.hash = up ? channelHref(up) : '#/'; }),
      h('span', { style: 'flex:1' }), h('button', { type: 'button', class: 'text', onclick: () => dlg.close() }, 'Cancel'), h('button', { class: 'btn main' }, id ? 'Save' : 'Create'))));
}

async function signIn() {
  let box = guess && await findBox(guess);
  if (!box) try { const r = await fetch(KEY_FILE, { cache: 'no-store' }); if (r.ok) box = await r.json(); } catch { }
  box?.data ? passwordDialog(box) : connectDialog();
}
async function connectWith(where, token) {
  const s = new Store({ ...where, token });
  cfg = { ...await s.connect(), token };
  store = s; write('cfg', cfg);
  dlg.close(); await load();
}
function passwordDialog(box) {
  const where = guess || { owner: 'rklokesh01', repo: 'keepsake' };
  const pw = h('input', { class: 'field', type: 'password', required: true, autocomplete: 'current-password' });
  const err = h('p', { class: 'bad', role: 'alert' }), go = h('button', { class: 'btn main' }, 'Sign in');
  dialog('Sign in', h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = ''; go.disabled = true; go.textContent = 'Signing in…';
    try { await connectWith(where, await unlock(box, pw.value)); } catch (x) { err.textContent = x.message; }
    go.disabled = false; go.textContent = 'Sign in';
  } }, h('input', { type: 'text', autocomplete: 'username', value: 'Keepsake', hidden: true }), h('label', {}, 'Password', pw), err,
    h('div', { class: 'acts' }, h('button', { type: 'button', class: 'text', onclick: () => { dlg.close(); connectDialog(); } }, 'Use a token'), h('span', { style: 'flex:1' }),
      h('button', { type: 'button', class: 'text', onclick: () => dlg.close() }, 'Cancel'), go)));
}
function setPasswordDialog() {
  const field = () => h('input', { class: 'field', type: 'password', required: true, minLength: MIN_LENGTH, autocomplete: 'new-password' });
  const a = field(), b = field(), err = h('p', { class: 'bad', role: 'alert' }), go = h('button', { class: 'btn main' }, 'Save password');
  dialog('Password for all browsers', h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    if (a.value !== b.value) return err.textContent = 'The two passwords don’t match.';
    if (jobs.length || flushing) return err.textContent = 'Wait for saving to finish first.';
    go.disabled = true; go.textContent = 'Saving…'; flushing = true;
    try {
      const box = await lock(store.token, a.value);
      adopt(await store.commit([], [{ path: KEY_FILE, blob: new Blob([box]) }], 'Update sign-in'));
      dlg.close(); toast('Password saved. Use it to sign in on any browser.');
    } catch (x) { err.textContent = x.message; }
    flushing = false; go.disabled = false; go.textContent = 'Save password'; status();
  } }, h('p', {}, `Type this once in each browser or Chrome profile instead of the token. Use at least ${MIN_LENGTH} characters that you don’t use anywhere else, such as four or five random words.`),
    h('input', { type: 'text', autocomplete: 'username', value: 'Keepsake', hidden: true }), h('label', {}, 'Password', a), h('label', {}, 'Repeat password', b), err,
    h('div', { class: 'acts' }, h('button', { type: 'button', class: 'text', onclick: () => dlg.close() }, 'Cancel'), go)));
}

function settings() {
  if (!canEdit()) return signIn();
  const name = h('input', { class: 'field', value: lib.profile.name, placeholder: 'Keepsake' }), about = h('textarea', { class: 'field', rows: 4, value: lib.profile.about });
  const bytes = Object.values(lib.blocks).reduce((n, b) => n + (b.bytes || 0), 0), n = Object.keys(lib.blocks).length;
  dialog('Settings', h('form', { onsubmit: e => { e.preventDefault(); change([{ do: 'profile', patch: { name: name.value.trim(), about: about.value.trim() } }]); dlg.close(); } },
    h('label', {}, 'Name', name), h('label', {}, 'About', about),
    h('button', { type: 'button', class: 'btn', onclick: () => { dlg.close(); setPasswordDialog(); } }, 'Set a password for all browsers'),
    h('p', { style: 'color:var(--mid)' }, `${count(n)}, using ${(bytes / 1e6).toFixed(bytes < 1e8 ? 1 : 0)} MB of the 1,000 MB GitHub Pages allows. Saving to ${cfg.owner}/${cfg.repo}.`),
    h('div', { class: 'acts' }, h('button', { type: 'button', class: 'bad', onclick: () => {
      if (jobs.length || flushing) return toast('Wait for saving to finish first.');
      cfg = store = null; moved = false; write('cfg', null); localStorage.removeItem(OLD); dlg.close(); load();
    } }, 'Sign out'), h('span', { style: 'flex:1' }), h('button', { type: 'button', class: 'text', onclick: () => dlg.close() }, 'Cancel'), h('button', { class: 'btn main' }, 'Save'))));
}
function connectDialog() {
  const repo = h('input', { class: 'field', required: true, placeholder: 'username/keepsake', value: guess ? `${guess.owner}/${guess.repo}` : '', autocapitalize: 'off', spellcheck: false });
  const token = h('input', { class: 'field', required: true, type: 'password', placeholder: 'github_pat_…', autocomplete: 'off' });
  const err = h('p', { class: 'bad', role: 'alert' }), go = h('button', { class: 'btn main' }, 'Connect');
  dialog('Connect to GitHub', h('form', { onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    const m = repo.value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$|\.git$/, '').match(/^([\w.-]+)\/([\w.-]+)$/);
    if (!m) return err.textContent = 'Write the repository as username/name.';
    go.disabled = true; go.textContent = 'Connecting…';
    try {
      await connectWith({ owner: m[1], repo: m[2] }, token.value.trim());
    } catch (x) { err.textContent = x.message; }
    go.disabled = false; go.textContent = 'Connect';
  } }, h('p', {}, 'Only the owner needs this. Visitors can look without connecting.'),
    h('ol', {}, h('li', {}, h('a', { href: 'https://github.com/settings/personal-access-tokens/new', target: '_blank', rel: 'noopener' }, 'Create a fine-grained token')),
      h('li', {}, 'Repository access: only this repository'), h('li', {}, 'Permissions: Contents, Read and write')),
    h('label', {}, 'Repository', repo), h('label', {}, 'Token', token), h('p', { style: 'color:var(--mid)' }, 'The token stays in this browser. Don’t connect on a shared computer.'), err,
    h('div', { class: 'acts' }, h('button', { type: 'button', class: 'text', onclick: () => dlg.close() }, 'Cancel'), go)));
}

addEventListener('hashchange', () => { shown = PAGE; picked.clear(); if (openId) { openId = null; $('#panel').replaceChildren(); } scrollTo(0, 0); render(); });
render();
load();
