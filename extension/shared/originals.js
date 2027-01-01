// Finds the full-size original behind the small preview a site shows in its feed.

const ARENA_FILES = 'https://d2w9rnfcy7mm78.cloudfront.net/';

// Turns a preview address into the address of the original, where the site's addresses allow it.
export function originalUrls(url) {
  let u; try { u = new URL(url); } catch { return []; }
  const out = [];
  if (u.hostname === 'images.are.na') {
    try {
      const s = u.pathname.slice(1).replace(/-/g, '+').replace(/_/g, '/');
      const { key } = JSON.parse(atob(s));
      if (/^\d+\/original_[\w.-]+$/.test(key)) out.push(ARENA_FILES + key);
    } catch { /* not the usual form */ }
  }
  if (u.hostname === 'i.pinimg.com') for (const size of ['originals', '736x']) out.push(u.href.replace(/\/\d+x\d*(_RS)?\//, `/${size}/`));
  if (u.hostname === 'pbs.twimg.com' && u.searchParams.has('name')) { const o = new URL(u); o.searchParams.set('name', 'orig'); out.push(o.href); }
  if (u.hostname === 'cdn.dribbble.com') out.push(u.origin + u.pathname);
  // Next.js and similar image resizers carry the real address inside.
  if (/\/_next\/image$/.test(u.pathname) && u.searchParams.get('url')) try { out.push(new URL(u.searchParams.get('url'), u).href); } catch { /* odd address */ }
  return out.filter(x => x !== url);
}

const unescape = s => s.replace(/&amp;/g, '&').replace(/&#x2F;/gi, '/').replace(/&#39;/g, "'").replace(/&quot;/g, '"');

// The video a page says is its own (not ones it merely recommends), as a plain file.
export function pageVideo(html) {
  for (const [, json] of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const all = [JSON.parse(json)].flat().flatMap(x => x?.['@graph'] || x);
      const url = all.find(x => x?.['@type'] === 'VideoObject')?.contentUrl;
      if (!/^https?:\/\//.test(url || '')) continue;
      if (/\.(mp4|webm|mov)(\?|$)/i.test(url)) return url;
      // Pinterest sometimes names only the streaming playlist; the plain file has the same id.
      const id = url.match(/\/([0-9a-f]{32})\.m3u8/)?.[1];
      const file = id && html.match(new RegExp(`https://v\\d?\\.pinimg\\.com/videos/[^"'\\\\ <]*${id}[^"'\\\\ <]*?\\.mp4`))?.[0];
      if (file) return file;
    } catch { /* not valid JSON */ }
  }
  const tag = html.match(/<meta[^>]+(?:property|name)=["']og:video(?::secure_url|:url)?["'][^>]*>/i)?.[0];
  const url = unescape(tag?.match(/content=["']([^"']+)["']/i)?.[1] || '');
  return /^https:\/\/\S+\.(mp4|webm|mov)(\?|$)/i.test(url) ? url : '';
}

// Looks at the image's own page. Returns addresses to try and, if known, a better title.
export async function lookUp(source) {
  let u; try { u = new URL(source); } catch { return { urls: [] }; }
  const opts = { credentials: 'omit', signal: AbortSignal.timeout(12000) };
  const arena = /(^|\.)are\.na$/.test(u.hostname) && u.pathname.match(/^\/block\/(\d+)/)?.[1];
  try {
    if (arena) {
      const r = await fetch(`https://api.are.na/v2/blocks/${arena}`, opts);
      if (!r.ok) return { urls: [] };
      const b = await r.json();
      const file = /^video\//.test(b.attachment?.content_type || '') ? b.attachment.url : '';
      return { urls: [b.image?.original?.url].filter(Boolean), title: b.title || b.generated_title || '', exact: true, video: file };
    }
    if (u.pathname.length < 2) return { urls: [] };
    const r = await fetch(u.href, opts);
    if (!r.ok || !/html/.test(r.headers.get('content-type') || '')) return { urls: [] };
    const html = await r.text(), video = pageVideo(html);
    const tag = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*>/i)?.[0];
    const img = tag?.match(/content=["']([^"']+)["']/i)?.[1];
    if (!img) return { urls: [], video };
    const full = new URL(unescape(img), u).href;
    return { urls: [...originalUrls(full), full], video };
  } catch { return { urls: [] }; }
}
