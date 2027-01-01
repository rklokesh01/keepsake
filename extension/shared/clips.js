// Video clips: the file is stored as it is, next to a still image used as its cover.
import { prepareImage } from './media.js';

export const MAX_CLIP = 25 * 1024 * 1024;
const EXT = { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'video/x-m4v': 'mp4' };
export const clipExt = (type, name = '') => EXT[type.split(';')[0]] || name.split(/[?#]/)[0].match(/\.(mp4|webm|mov)$/i)?.[1].toLowerCase();

// cover: an image Blob, or null. Returns the files to commit and the fields to put on the block.
export async function prepareClip(blob, id, { name = '', cover = null } = {}) {
  const ext = clipExt(blob.type, name);
  if (!ext) throw new Error('This video format isn’t supported. Use MP4, WebM or MOV.');
  if (blob.size > MAX_CLIP) throw new Error('This video is over 25 MB.');
  const clip = `media/${id}.${ext}`;
  const p = cover ? await prepareImage(cover, id).catch(() => null) : null;
  const thumb = p?.files.find(f => f.path === p.fields.thumb);
  return {
    files: [{ path: clip, blob }, ...(thumb ? [thumb] : [])],
    fields: { clip, ...(p ? { thumb: p.fields.thumb, w: p.fields.w, h: p.fields.h } : {}), bytes: blob.size + (thumb?.blob.size || 0) },
  };
}
