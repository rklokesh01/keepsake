import { Store, newId, parseVideo, safeUrl, siteUrl } from './shared/store.js';
import { prepareImage } from './shared/media.js';
import { prepareClip, clipExt, MAX_CLIP } from './shared/clips.js';
import { originalUrls, lookUp } from './shared/originals.js';

// Keep the token away from web pages.
chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
const get = async () => ({ hover: true, off: [], channel: '', channels: {}, ...(await chrome.storage.local.get(['cfg', 'hover', 'off', 'channel', 'channels'])) });

chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await chrome.contextMenus.removeAll();
  chrome.contextMenus.create({ id: 'image', title: 'Save image to Keepsake', contexts: ['image'] });
  chrome.contextMenus.create({ id: 'text', title: 'Save text to Keepsake', contexts: ['selection'] });
  chrome.contextMenus.create({ id: 'page', title: 'Save page to Keepsake', contexts: ['page'] });
  if (reason === 'install') return chrome.runtime.openOptionsPage();
  // Pick up the repository's current name if it was renamed.
  const { cfg } = await get();
  if (!cfg) return;
  await chrome.storage.local.set({ cfg: { ...cfg, ...await new Store(cfg).connect() } });
  await upgradeSaved();
});

// Saves run one at a time so that fast clicking never collides with itself.
let chain = Promise.resolve();
const queue = fn => { const p = chain.then(fn); chain = p.catch(() => { }); return p; };

async function commit(ops, files, message) {
  const s = await get();
  if (!s.cfg) { chrome.runtime.openOptionsPage(); throw new Error('Connect the extension to GitHub first.'); }
  const { lib } = await new Store(s.cfg).commit(ops, files, message);
  await chrome.storage.local.set({ channels: lib.channels });
  return lib;
}

async function fetchImage(urls) {
  for (const u of urls || []) {
    if (!/^(https?|data):/.test(u)) continue;
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(20000) });
      const b = await r.blob();
      if (r.ok && b.type.startsWith('image/') && b.size > 100) return b;
    } catch { /* try the next one */ }
  }
  return null;
}

async function sizeOf(blob) {
  try { const b = await createImageBitmap(blob), s = { w: b.width, h: b.height }; b.close(); return s; } catch { return null; }
}
const sameShape = (a, b) => Math.abs(a.w / a.h / (b.w / b.h) - 1) < 0.02;

// The best copy available: the original behind the preview, or a larger one from the image's own page.
async function bestImage(urls, source, pageUrl) {
  const blob = await fetchImage([...(urls || []).flatMap(originalUrls), ...(urls || [])]);
  if (!source || source === pageUrl) return { blob };
  const more = await lookUp(source);
  const other = await fetchImage(more.urls);
  if (!other) return { blob, title: more.title };
  const [a, b] = [blob && await sizeOf(blob), await sizeOf(other)];
  // Pages sometimes advertise a different picture, so it must be the same shape and bigger.
  return { blob: !a || (b && b.w > a.w && sameShape(a, b)) ? (a || more.exact ? other : blob) : blob, title: more.title };
}

async function fetchClip(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(90000) });
    if (!r.ok || +r.headers.get('content-length') > MAX_CLIP) { r.body?.cancel(); return null; }
    const b = await r.blob();
    return b.size > 1000 && b.size <= MAX_CLIP && clipExt(b.type, url) ? b : null;
  } catch { return null; }
}
// Copies the clip if it fits; a bigger one plays from the site it came from.
async function clipParts(url, id, cover) {
  const blob = await fetchClip(url);
  if (blob) { const p = await prepareClip(blob, id, { name: url, cover }); return { files: p.files, fields: { type: 'clip', from: url, ...p.fields } }; }
  const p = cover ? await prepareImage(cover, id).catch(() => null) : null, thumb = p?.files.find(f => f.path === p.fields.thumb);
  return { files: thumb ? [thumb] : [], fields: { type: 'clip', from: url, clip: url, ...(thumb ? { thumb: p.fields.thumb, w: p.fields.w, h: p.fields.h, bytes: thumb.blob.size } : {}) } };
}
const hasOwnClips = u => { try { return /(^|\.)(pinterest\.[a-z.]+|are\.na)$/.test(new URL(u).hostname); } catch { return false; } };

// Replaces images that earlier versions saved as small copies, and stills that should have been clips.
async function upgradeSaved() {
  const { lib } = await new Store((await get()).cfg).load();
  let ops = [], files = [], size = 0;
  const flush = async () => { if (ops.length) { const o = ops, f = files; ops = []; files = []; size = 0; await queue(() => commit(o, f, 'Replace previews with originals')); } };
  for (const [id, b] of Object.entries(lib.blocks)) {
    if (b.type === 'link' && hasOwnClips(b.source) && b.thumb) {
      const more = await lookUp(b.source);
      if (!more.video) continue;
      const cover = await fetchImage(more.urls);
      const p = await clipParts(more.video, newId(), cover).catch(() => null);
      if (!p) continue;
      await flush();
      await queue(() => commit([{ do: 'edit', in: 'blocks', id, patch: { ...p.fields, full: true } }], p.files, 'Replace a still with its clip')).catch(() => { });
      continue;
    }
    if (b.type !== 'image' || b.full || !b.source || !b.w || !/^media\//.test(b.src || '')) continue;
    try {
      const more = await lookUp(b.source), blob = await fetchImage(more.urls), s = blob && await sizeOf(blob);
      const stored = b.w * Math.min(1, 1600 / Math.max(b.w, b.h));
      if (!s || s.w <= stored || !sameShape(s, b)) continue;
      const p = await prepareImage(blob, newId());
      const patch = { ...p.fields, full: true };
      if (more.title && / \| Are\.na$/.test(b.title)) patch.title = more.title;
      ops.push({ do: 'edit', in: 'blocks', id, patch }); files.push(...p.files); size += p.fields.bytes;
      if (size > 8e6) await flush();
    } catch { /* leave this one as it is */ }
  }
  await flush();
}

async function screenshot(tab, rect, dpr) {
  const shot = await (await fetch(await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' }))).blob();
  if (!rect) return shot;
  const bmp = await createImageBitmap(shot);
  const x = Math.max(0, rect.x * dpr), y = Math.max(0, rect.y * dpr);
  const w = Math.min(bmp.width - x, rect.w * dpr), h = Math.min(bmp.height - y, rect.h * dpr);
  if (w < 20 || h < 20) return shot;
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d').drawImage(bmp, x, y, w, h, 0, 0, w, h);
  return c.convertToBlob({ type: 'image/png' });
}

async function save(item, tab) {
  const s = await get();
  const id = newId(), video = item.kind !== 'text' && item.kind !== 'image' && parseVideo(item.source || tab.url);
  const value = { type: item.kind === 'page' ? 'link' : item.kind, title: (item.title || tab.title || '').trim().slice(0, 200), note: '', tags: [],
    channels: s.channels[s.channel] ? [s.channel] : [], created: Date.now(), source: safeUrl(item.source || tab.url) };
  let files = [];
  if (item.kind === 'text') { value.text = item.text; value.title = ''; }
  else {
    if (video) { value.type = 'video'; value.source = video.url; value.title = value.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, ''); }
    else if (item.kind === 'video') value.type = 'link'; // not embeddable: keep a still and a link back
    // The screenshot has to happen now, while the thing is still on screen.
    const needShot = item.kind === 'page' ? !video : true;
    const shot = needShot ? await screenshot(tab, item.rect, item.dpr || 1).catch(() => null) : null;
    // A clip, if this is one: from the site's own page, or a plain file in the player.
    const own = !video && item.kind !== 'page' && hasOwnClips(value.source) ? await lookUp(value.source) : null;
    const clipUrl = !video && item.kind !== 'page' && (own?.video || item.clip);
    if (clipUrl) {
      const cover = await fetchImage([...(own?.urls || []), ...(item.urls || []).flatMap(originalUrls), ...(item.urls || [])]) || shot;
      const p = await clipParts(clipUrl, id, cover);
      Object.assign(value, p.fields, { full: true }); files = p.files;
      if (own?.title && !item.named) value.title = own.title.slice(0, 200);
    }
    const best = clipUrl ? {} : item.kind === 'image' ? await bestImage(item.urls, value.source, tab.url) : { blob: await fetchImage(video ? video.thumbs : item.urls) };
    if (best.title && !item.named) value.title = best.title.slice(0, 200);
    if (best.blob && item.kind === 'image') value.full = true;
    const blob = best.blob || (item.rect || item.kind === 'page' ? shot : null);
    if (clipUrl) { /* ready */ }
    else if (blob) { const p = await prepareImage(blob, id); files = p.files; Object.assign(value, p.fields); }
    else if (item.kind === 'image') throw new Error('This site didn’t let the image be copied.');
  }
  const lib = await queue(() => commit([{ do: 'add', in: 'blocks', id, value }], files, 'Add 1 block'));
  const names = Object.entries(lib.channels).map(([i, c]) => ({ id: i, title: c.title })).sort((a, b) => a.title.localeCompare(b.title));
  return { ok: true, id, title: value.title, channel: value.channels[0] || '', channels: names };
}

async function badge(tab, text, color) {
  await chrome.action.setBadgeBackgroundColor({ color, tabId: tab.id });
  await chrome.action.setBadgeText({ text, tabId: tab.id });
  setTimeout(() => chrome.action.setBadgeText({ text: '', tabId: tab.id }).catch(() => { }), 3000);
}
// For saves that start outside the page (menu, shortcut, popup): show the result inside the page too.
async function saveFromOutside(item, tab) {
  const tell = m => chrome.tabs.sendMessage(tab.id, m, { frameId: 0 }).catch(() => { });
  const p = save(item, tab);
  badge(tab, '…', '#666').catch(() => { });
  setTimeout(() => tell({ type: 'saving' }), 250); // after the screenshot
  const r = await p.catch(e => ({ ok: false, error: e.message }));
  setTimeout(() => tell({ type: 'result', r }), 300);
  badge(tab, r.ok ? 'OK' : '!', r.ok ? '#2438c9' : '#b3261e').catch(() => { });
  return r;
}
chrome.contextMenus.onClicked.addListener((i, tab) => saveFromOutside(
  i.menuItemId === 'image' ? { kind: 'image', urls: [i.srcUrl], source: i.linkUrl || i.pageUrl }
  : i.menuItemId === 'text' ? { kind: 'text', text: i.selectionText, source: i.pageUrl } : { kind: 'page' }, tab));
chrome.commands.onCommand.addListener((c, tab) => { if (c === 'save-page' && tab) saveFromOutside({ kind: 'page' }, tab); });

const handlers = {
  save: (m, tab) => save(m.item, tab),
  async edit(m) {
    const patch = {};
    if (m.title != null) patch.title = m.title;
    if (m.note != null) patch.note = m.note;
    if (m.tags) patch.tags = m.tags;
    if (m.channel != null) { patch.channels = m.channel ? [m.channel] : []; await chrome.storage.local.set({ channel: m.channel }); }
    await queue(() => commit([{ do: 'edit', in: 'blocks', id: m.id, patch }], [], 'Update library'));
    return { ok: true };
  },
  async hover(m, tab) { const s = await get(); return { ok: true, on: !!s.cfg && s.hover && !s.off.includes(new URL(tab.url).hostname) && !tab.url.startsWith(siteUrl(s.cfg)) }; },
  // Only the extension's own pages may send these.
  async page(m, tab, own) { if (!own) throw new Error('Not allowed'); return saveFromOutside({ kind: 'page' }, await chrome.tabs.get(m.tabId)); },
  async connect(m, tab, own) {
    if (!own) throw new Error('Not allowed');
    const store = new Store(m.cfg), where = await store.connect(), { lib } = await store.load();
    await chrome.storage.local.set({ cfg: { ...m.cfg, ...where }, channels: lib.channels });
    return { ok: true, ...where };
  },
  async sync(m, tab, own) {
    if (!own) throw new Error('Not allowed');
    const { lib } = await new Store((await get()).cfg).load();
    await chrome.storage.local.set({ channels: lib.channels });
    return { ok: true };
  },
};
chrome.runtime.onMessage.addListener((m, sender, reply) => {
  const own = !!sender.url?.startsWith(chrome.runtime.getURL(''));
  if (!Object.hasOwn(handlers, m?.type)) return;
  handlers[m.type](m, sender.tab, own).then(reply, e => reply({ ok: false, error: e.message }));
  return true;
});
