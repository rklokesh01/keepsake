import { Store, newId, parseVideo, safeUrl, siteUrl } from './shared/store.js';
import { prepareImage } from './shared/media.js';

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
  if (cfg) await chrome.storage.local.set({ cfg: { ...cfg, ...await new Store(cfg).connect() } });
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
    const blob = await fetchImage(video ? video.thumbs : item.urls) || (item.rect || item.kind === 'page' ? shot : null);
    if (blob) { const p = await prepareImage(blob, id); files = p.files; Object.assign(value, p.fields); }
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
