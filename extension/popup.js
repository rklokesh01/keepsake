import { siteUrl } from './shared/store.js';
const $ = id => document.getElementById(id), L = chrome.storage.local;
const s = { hover: true, off: [], channel: '', channels: {}, ...(await L.get()) };
if (!s.cfg) { chrome.runtime.openOptionsPage(); window.close(); }
else {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = /^https?:/.test(tab.url || '') ? new URL(tab.url) : null;
  const recheck = () => chrome.tabs.sendMessage(tab.id, { type: 'recheck' }).catch(() => { });
  const list = () => {
    $('channel').replaceChildren(new Option('Unsorted', ''), ...Object.entries(s.channels).map(([i, c]) => new Option(c.title, i)).sort((a, b) => a.text.localeCompare(b.text)));
    $('channel').value = s.channels[s.channel] ? s.channel : '';
  };
  list();
  $('open').href = siteUrl(s.cfg);
  $('hover').checked = s.hover; $('site').disabled = !url || !s.hover; $('site').checked = url && !s.off.includes(url.hostname);
  if (url) $('sitename').textContent = `On ${url.hostname.replace(/^www\./, '')}`;
  $('save').disabled = !url;
  $('channel').onchange = e => L.set({ channel: e.target.value });
  $('hover').onchange = async e => { await L.set({ hover: e.target.checked }); $('site').disabled = !url || !e.target.checked; recheck(); };
  $('site').onchange = async e => { const o = new Set(s.off); e.target.checked ? o.delete(url.hostname) : o.add(url.hostname); s.off = [...o]; await L.set({ off: s.off }); recheck(); };
  $('opts').onclick = () => chrome.runtime.openOptionsPage();
  $('save').onclick = async () => {
    $('save').disabled = true; $('save').textContent = 'Saving…';
    const r = await chrome.runtime.sendMessage({ type: 'page', tabId: tab.id });
    $('save').textContent = r.ok ? 'Saved' : 'Save this page'; $('save').disabled = r.ok;
    $('msg').hidden = r.ok; $('msg').className = 'bad'; $('msg').textContent = r.error || '';
  };
  const r = await chrome.runtime.sendMessage({ type: 'sync' });
  if (r.ok) { s.channels = (await L.get('channels')).channels; s.channel = $('channel').value; list(); }
  else { $('msg').hidden = false; $('msg').className = 'bad'; $('msg').textContent = r.error; }
}
