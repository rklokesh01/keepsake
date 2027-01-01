const $ = id => document.getElementById(id);
const { cfg } = await chrome.storage.local.get('cfg');
if (cfg) { $('repo').value = `${cfg.owner}/${cfg.repo}`; $('msg').textContent = 'Connected.'; }
$('f').onsubmit = async e => {
  e.preventDefault();
  const m = $('repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$|\.git$/, '').match(/^([\w.-]+)\/([\w.-]+)$/);
  const say = (t, bad) => { $('msg').textContent = t; $('msg').className = bad ? 'bad' : ''; };
  if (!m) return say('Write the repository as username/name.', true);
  $('go').disabled = true; say('Connecting…');
  const r = await chrome.runtime.sendMessage({ type: 'connect', cfg: { owner: m[1], repo: m[2], token: $('token').value.trim() } });
  $('go').disabled = false;
  if (r.ok) $('token').value = '';
  say(r.ok ? 'Connected. Point at any image and click Save. Tabs that were already open need a reload first.' : r.error, !r.ok);
};
