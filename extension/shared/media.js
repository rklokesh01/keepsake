// Shrinks images before they're stored. Raise MAX_EDGE for more detail at the cost of space.
export const MAX_EDGE = 1600;
const THUMB_EDGE = 480;
const MAX_ORIGINAL = 15 * 1024 * 1024;

async function draw(bmp, edge, quality) {
  const k = Math.min(1, edge / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const render = async (type, bg) => {
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
    if (bg) { g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); }
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, 0, 0, w, h);
    return c.convertToBlob({ type, quality });
  };
  let blob = await render('image/webp');
  if (blob.type !== 'image/webp') blob = await render('image/jpeg', true); // Safari can't write WebP
  return { blob, w, h };
}

const ext = t => ({ 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif' })[t];

async function isAnimated(blob) {
  if (blob.type === 'image/gif') return true;
  if (blob.type !== 'image/webp') return false;
  return new TextDecoder('latin1').decode(await blob.slice(0, 64).arrayBuffer()).includes('ANIM');
}

// Returns the files to commit and the fields to put on the block.
export async function prepareImage(blob, id) {
  const type = blob.type.split(';')[0];
  if (type !== blob.type) blob = blob.slice(0, blob.size, type);
  if (type === 'image/svg+xml') return pack(id, blob, null, {});
  let bmp;
  try { bmp = await createImageBitmap(blob); }
  catch { throw new Error('This image format can’t be read by the browser.'); }
  const { width: w, height: h } = bmp;
  const thumb = (await draw(bmp, THUMB_EDGE, 0.8)).blob;
  let main = blob;
  if (await isAnimated(blob)) {
    if (blob.size > MAX_ORIGINAL) throw new Error('This animation is over 15 MB.');
  } else {
    const d = await draw(bmp, MAX_EDGE, 0.84);
    if (Math.max(w, h) > MAX_EDGE || d.blob.size < blob.size || !ext(type)) main = d.blob;
  }
  bmp.close();
  return pack(id, main, thumb, { w, h });
}

function pack(id, main, thumb, dims) {
  const src = `media/${id}.${ext(main.type)}`;
  const files = [{ path: src, blob: main }];
  const fields = { src, ...dims, bytes: main.size + (thumb?.size || 0) };
  if (thumb) {
    fields.thumb = `media/thumbs/${id}.${ext(thumb.type)}`;
    files.push({ path: fields.thumb, blob: thumb });
  }
  return { files, fields };
}
