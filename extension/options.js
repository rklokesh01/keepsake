import { findBox, unlock } from './shared/unlock.js';
const $ = id => document.getElementById(id);
let useToken = false;
const say = (t, bad) => { $('msg').textContent = t; $('msg').className = bad ? 'bad' : ''; };
const { cfg } = await chrome.storage.local.get('cfg');
if (cfg) { $('repo').value = `${cfg.owner}/${cfg.repo}`; say('You’re signed in.'); }
$('swap').onclick = () => {
  useToken = !useToken;
  $('pl').hidden = useToken; $('tl').hidden = !useToken; $('swap').textContent = useToken ? 'Use a password' : 'Use a token';
  $('hint').textContent = useToken ? 'The token needs Contents: Read and write on this one repository.' : 'The same password as your Keepsake site. Set it there under Settings.';
};
$('f').onsubmit = async e => {
  e.preventDefault();
  const m = $('repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$|\.git$/, '').match(/^([\w.-]+)\/([\w.-]+)$/);
  if (!m) return say('Write the repository as username/name.', true);
  const where = { owner: m[1], repo: m[2], ...(cfg?.api ? { api: cfg.api } : {}) };
  $('go').disabled = true; say('Signing in…');
  try {
    let token = $('token').value.trim();
    if (!useToken) {
      const box = await findBox(where);
      if (!box) throw new Error('No password is set up yet. On your Keepsake site, open Settings and set one, or use a token.');
      token = await unlock(box, $('password').value);
    }
    const r = await chrome.runtime.sendMessage({ type: 'connect', cfg: { ...where, token } });
    if (!r.ok) throw new Error(r.error);
    $('token').value = $('password').value = '';
    say('You’re signed in. Point at any image and click Save. Tabs that were already open need a reload first.');
  } catch (x) { say(x.message, true); }
  $('go').disabled = false;
};
