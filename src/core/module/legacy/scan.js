// Temporary Zotero 10 detectors from 37919f50c. Keep their character data
// private to this scan. The reader combines candidates with live PDF links.
import { getContentRects } from './content-rect.js';
import { getMatchedOverlays } from './link/matched-overlays.js';
import { getPageLabels } from './page-label.js';
import { getCitationAndReferenceOverlays } from './reference/reference.js';
import { intersectRects } from './util.js';

const MAX_REFERENCE_PAGES = 100;
const MAX_LINK_PAGES = 50;

export async function scanLegacyDocument(pdfDocument, extract, task) {
  const { numPages } = pdfDocument.catalog;
  const cache = new Map();
  function getChars(index) {
    task.ensureNotTerminated();
    if (!cache.has(index)) {
      cache.set(index, extract(index));
    }
    return cache.get(index);
  }

  const pages = {};
  function record(index) {
    return (pages[index] ??= { overlays: [] });
  }
  const references = new Map();
  function compact(reference) {
    if (!references.has(reference)) {
      const { index, text, position, chars } = reference;
      references.set(reference, {
        index, text, position,
        chars: chars.filter(ch => !ch.ignorable).map(
          ({ c, bold, italic, url, spaceAfter, lineBreakAfter }) =>
            ({ c, bold, italic, url, spaceAfter, lineBreakAfter })
        ),
      });
    }
    return references.get(reference);
  }

  // Above the reference limit Z10 used the full page view. Avoid fetching
  // the entire book just to compute it. Matching needs at most 50 + 5 pages.
  if (numPages <= MAX_REFERENCE_PAGES) {
    // Exclude running text while matching references. The reader still owns
    // the displayed page labels, selection flow and document metadata.
    let labels;
    try {
      labels = await getPageLabels(pdfDocument, getChars);
    } catch (error) {
      task.ensureNotTerminated();
      console.warn("Failed to infer PDF page labels", error);
    }
    task.ensureNotTerminated();
    const rects = await getContentRects(pdfDocument, getChars,
      labels ?? Array.from({ length: numPages }, (_, i) => String(i + 1)), task);
    for (let i = 0; i < numPages; i++) {
      for (const char of await getChars(i)) {
        if (!intersectRects(rects[i], char.rect)) {
          char.isolated = true;
        }
      }
    }
    // Let the worker service foreground rendering and termination messages.
    await new Promise(resolve => setTimeout(resolve));
    const overlays = await getCitationAndReferenceOverlays(pdfDocument, getChars, task);
    for (const { type, position, sortIndex, references: refs } of overlays) {
      record(position.pageIndex).overlays.push({
        type, position, sortIndex, references: refs.map(compact),
      });
    }
  }

  const candidates = new Map();
  for (let i = 0; i < Math.min(numPages, MAX_LINK_PAGES); i++) {
    // Cached characters may make the entire matching pass synchronous.
    if (i % 5 === 0) {
      await new Promise(resolve => setTimeout(resolve));
    }
    const matches = await getMatchedOverlays(pdfDocument, getChars, i, candidates);
    if (matches.length) {
      record(i).overlays.push(...matches);
    }
  }

  for (const [index, page] of Object.entries(pages)) {
    page.charCount = (await getChars(Number(index))).length;
  }
  task.ensureNotTerminated();
  return pages;
}
