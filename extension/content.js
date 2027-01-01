// Shows a Save button when you point at an image or video.
(() => {
  const MIN = 120;
  const host = document.createElement('div');
  host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `<style>
    *{box-sizing:border-box;font:14px/1.35 Arial,Helvetica,sans-serif}
    button,input,select,textarea{border-radius:0;color:#1d1d1d}
    [hidden]{display:none!important}
    #b{position:fixed;pointer-events:auto;cursor:pointer;background:#fff;border:1px solid #1d1d1d;padding:6px 12px}
    #b:hover{background:#1d1d1d;color:#fff}
    #t{position:fixed;right:16px;bottom:16px;width:290px;pointer-events:auto;background:#fff;color:#1d1d1d;border:1px solid #1d1d1d;padding:14px;display:grid;gap:8px}
    #h{display:flex;justify-content:space-between;gap:10px;overflow-wrap:anywhere}#h button{border:0;background:none;cursor:pointer;padding:0;color:#6b6b6b}
    #f{display:grid;gap:8px}#f input,#f select,#f textarea{width:100%;border:1px solid #ccc;background:#fff;padding:7px 8px;margin:0}
    #f textarea{resize:vertical;min-height:52px}#s{background:#1d1d1d;color:#fff;border:0;padding:8px;cursor:pointer}
    :focus-visible{outline:2px solid #2438c9;outline-offset:1px}
  </style><button id="b" hidden>Save</button>
  <div id="t" role="status" hidden><div id="h"><span id="m"></span><button id="x">Close</button></div>
  <div id="f"><select id="c" aria-label="Channel"></select><input id="n" placeholder="Name" aria-label="Name"><input id="g" placeholder="Tags, separated by commas" aria-label="Tags"><textarea id="o" placeholder="Note" aria-label="Note"></textarea><button id="s">Save details</button></div></div>`;
  const $ = id => root.getElementById(id);
  const btn = $('b'), toast = $('t');
  let on = false, target = null, saved = null, hide = 0, busy = 0;
  document.documentElement.append(host);

  const send = m => new Promise(r => {
    try { chrome.runtime.sendMessage(m, x => r(chrome.runtime.lastError || !x ? { ok: false, error: 'The extension was updated. Reload this page and try again.' } : x)); }
    catch { r({ ok: false, error: 'The extension was updated. Reload this page and try again.' }); }
  });
  const check = () => send({ type: 'hover' }).then(r => { on = !!r.on; if (!on) btn.hidden = true; });
  check();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });

  const big = e => { const r = e.getBoundingClientRect(); return r.width >= MIN && r.height >= MIN && r; };
  const bg = e => { const m = getComputedStyle(e).backgroundImage.match(/url\("?(https?:[^")]+)"?\)/); return m && m[1]; };
  // Many sites lay transparent links over their images, so look through the whole stack.
  function find(x, y) {
    const stack = document.elementsFromPoint(x, y).filter(e => e !== host);
    const link = stack.map(e => e.closest('a[href]')).find(Boolean);
    for (const el of stack) {
      if (el === document.body || el === document.documentElement) break;
      const kind = el.tagName === 'IMG' ? 'image' : el.tagName === 'VIDEO' ? 'video' : bg(el) ? 'bg' : null;
      const rect = kind && big(el);
      if (rect && !(kind === 'bg' && rect.width > innerWidth * .9 && rect.height > innerHeight * .9)) return { el, kind, rect, link: link?.href };
    }
  }
  function place() {
    if (!target?.el.isConnected) { btn.hidden = true; target = null; return; }
    const r = target.el.getBoundingClientRect();
    btn.style.left = Math.max(8, Math.min(innerWidth - 70, r.left + 10)) + 'px';
    btn.style.top = Math.max(8, Math.min(innerHeight - 40, r.top + 10)) + 'px';
  }
  let last = 0;
  document.addEventListener('mousemove', e => {
    if (!on || e.timeStamp - last < 70) return; last = e.timeStamp;
    if (e.composedPath().includes(host)) return;
    const f = find(e.clientX, e.clientY);
    target = f || null; btn.hidden = !f; if (f) place();
  }, { passive: true, capture: true });
  addEventListener('scroll', () => { btn.hidden = true; target = null; }, { passive: true, capture: true });
  document.documentElement.addEventListener('mouseleave', () => btn.hidden = true);

  // Best quality first, with the version on the page as a fallback.
  function urls({ el, kind }) {
    if (kind === 'video') return [el.poster].filter(Boolean);
    const shown = kind === 'bg' ? bg(el) : el.currentSrc || el.src;
    const sets = [el.srcset, ...(el.closest('picture') ? [...el.closest('picture').querySelectorAll('source')].map(s => s.srcset) : [])].filter(Boolean);
    const list = sets.flatMap(s => s.split(/,\s+/)).map(s => s.trim().split(/\s+/)).map(([u, d]) => ({ u, n: parseFloat(d) || 1 })).sort((a, b) => b.n - a.n);
    const best = [];
    try {
      const u = new URL(shown, location.href);
      if (u.hostname === 'i.pinimg.com') best.push(u.href.replace(/\/\d+x\d*(_RS)?\//, '/originals/'), u.href.replace(/\/\d+x\d*(_RS)?\//, '/736x/'));
      if (u.hostname === 'pbs.twimg.com' && u.searchParams.has('name')) { const o = new URL(u); o.searchParams.set('name', 'orig'); best.push(o.href); }
      if (u.hostname === 'cdn.dribbble.com') best.push(u.origin + u.pathname);
    } catch { /* not a normal address */ }
    return [...new Set([...best, list[0]?.u, shown].filter(Boolean).map(u => { try { return new URL(u, location.href).href; } catch { return ''; } }))];
  }
  const frame = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

  btn.addEventListener('click', async e => {
    if (!e.isTrusted || !target) return;
    e.preventDefault(); e.stopPropagation();
    const t = target, r = t.el.getBoundingClientRect();
    let link = '';
    try { const u = new URL(t.link); if (u.hostname === location.hostname && u.pathname.length > 1) link = u.href; } catch { /* no link */ }
    const item = { kind: t.kind === 'video' ? 'video' : 'image', urls: urls(t), source: t.kind === 'video' && !/^\/?$/.test(location.pathname) ? location.href : link || location.href,
      title: t.el.alt || t.el.getAttribute('aria-label') || document.title, rect: { x: r.left, y: r.top, w: r.width, h: r.height }, dpr: devicePixelRatio };
    // A thumbnail that links to a YouTube video is saved as that video.
    if (/(^|\.)youtube\.com$/.test(location.hostname) && /\/(shorts\/|watch\?)/.test(link)) { item.kind = 'video'; item.source = link; }
    btn.hidden = true; toast.hidden = true; target = null;
    await frame();                       // keep our button out of the screenshot
    const n = ++busy, p = send({ type: 'save', item });
    setTimeout(() => { if (n === busy && !saved?.fresh) saving(); }, 250);
    saved = null;
    result(await p);
  });
  ['mousedown', 'pointerdown', 'mouseup', 'pointerup', 'keydown', 'keyup', 'keypress'].forEach(k => host.addEventListener(k, e => e.stopPropagation()));

  const show = (msg, form, ms) => { $('m').textContent = msg; $('f').hidden = !form; toast.hidden = false; clearTimeout(hide); if (ms) hide = setTimeout(() => toast.hidden = true, ms); };
  const saving = () => show('Saving…', false);
  function result(r) {
    if (!r.ok) { saved = { fresh: true }; return show(r.error, false, 9000); }
    saved = { id: r.id, fresh: true };
    $('n').value = r.title || ''; $('g').value = ''; $('o').value = '';
    $('c').replaceChildren(new Option('Unsorted', ''), ...r.channels.map(c => new Option(c.title, c.id)));
    $('c').value = r.channel;
    show('Saved', true, 5000);
  }
  toast.addEventListener('focusin', () => clearTimeout(hide));
  toast.addEventListener('mouseenter', () => clearTimeout(hide));
  toast.addEventListener('mouseleave', () => { if (!root.activeElement) hide = setTimeout(() => toast.hidden = true, 3000); });
  $('x').addEventListener('click', () => toast.hidden = true);
  $('s').addEventListener('click', async e => {
    if (!e.isTrusted || !saved?.id) return;
    const m = { type: 'edit', id: saved.id, title: $('n').value.trim(), note: $('o').value.trim(), channel: $('c').value, tags: [...new Set($('g').value.split(',').map(t => t.trim().replace(/^#/, '').toLowerCase()).filter(Boolean))] };
    saving();
    const r = await send(m);
    show(r.ok ? 'Details saved' : r.error, !r.ok, r.ok ? 2000 : 0);
  });
  chrome.runtime.onMessage.addListener(m => {
    if (window !== top) return;
    if (m.type === 'saving') { saved = null; saving(); }
    if (m.type === 'result') result(m.r);
    if (m.type === 'recheck') check();
  });
})();
