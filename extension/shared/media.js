// Images keep their full original size. The original file is stored untouched, apart from
// removing camera and location data from photos. Files over KEEP_BYTES, and formats websites
// can't show, are re-saved at the same dimensions in high quality.
const KEEP_BYTES = 5 * 1024 * 1024;
const FULL_EDGE = 16000; // the most WebP can hold
const THUMB_EDGE = 900;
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

// Removes the Exif block (GPS position, camera serial) from a JPEG without touching the picture.
// Returns null if the photo relies on Exif to be the right way up, so it must be re-saved instead.
async function cleanJpeg(blob) {
  const b = new Uint8Array(await blob.arrayBuffer()), v = new DataView(b.buffer), parts = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff && b[i + 1] !== 0xda) {
    const end = i + 2 + v.getUint16(i + 2), tag = String.fromCharCode(...b.subarray(i + 4, i + 8));
    if (end > b.length) return blob;
    if (b[i + 1] === 0xe1) {
      if (tag === 'Exif') {
        const t = i + 10, le = v.getUint16(t) === 0x4949, dir = t + v.getUint32(t + 4, le);
        if (dir + 2 <= end) for (let n = v.getUint16(dir, le), e = dir + 2; n-- && e + 12 <= end; e += 12)
          if (v.getUint16(e, le) === 0x0112 && v.getUint16(e + 8, le) > 1) return null;
      }
    } else parts.push(b.subarray(i, end));
    i = end;
  }
  parts.push(b.subarray(i));
  return new Blob(parts, { type: 'image/jpeg' });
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
  const thumb = (await draw(bmp, THUMB_EDGE, 0.86)).blob;
  let main = blob;
  if (await isAnimated(blob)) {
    if (blob.size > MAX_ORIGINAL) throw new Error('This animation is over 15 MB.');
  } else {
    if (type === 'image/jpeg') main = await cleanJpeg(blob).catch(() => null);
    if (!main || !ext(type) || main.size > KEEP_BYTES) {
      const d = await draw(bmp, FULL_EDGE, 0.95);
      if (!main || !ext(type) || d.blob.size < main.size) main = d.blob;
    }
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
