import type { BlogDoc } from './doc';

/** The ids of the photos the document shows, in reading order, each once. */
export function collectPhotoIds(doc: BlogDoc): string[] {
  const seen = new Set<string>();
  for (const day of doc.content) {
    for (const block of day.content) {
      if (block.type === 'photo') seen.add(block.attrs.photoId);
      else if (block.type === 'photoGrid') for (const id of block.attrs.photoIds) seen.add(id);
    }
  }
  return [...seen];
}

/** The ids of the notes the document quotes, each once. */
export function collectNoteIds(doc: BlogDoc): string[] {
  const seen = new Set<string>();
  for (const day of doc.content) {
    for (const block of day.content) {
      if (block.type === 'noteQuote' && block.attrs.noteId) seen.add(block.attrs.noteId);
    }
  }
  return [...seen];
}

/** Plain text of the document for a list excerpt or a page description: paragraphs, quotes, captions. */
export function plainTextExcerpt(doc: BlogDoc, maxChars: number): string {
  const parts: string[] = [];
  let length = 0;
  const push = (text: string) => {
    const t = text.replace(/\s+/g, ' ').trim();
    if (t === '') return;
    parts.push(t);
    length += t.length + 1;
  };
  outer: for (const day of doc.content) {
    for (const block of day.content) {
      if (block.type === 'paragraph' || block.type === 'heading') {
        push((block.content ?? []).map((n) => (n.type === 'text' ? n.text : ' ')).join(''));
      } else if (block.type === 'noteQuote') push(block.attrs.text);
      if (length >= maxChars) break outer;
    }
  }
  const text = parts.join(' ');
  if (text.length <= maxChars) return text;
  // Do not cut a surrogate pair in half.
  let end = maxChars;
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return `${text.slice(0, end).trimEnd()}…`;
}
