import { getSortIndex } from '../../util.js';
import { matchByNumber } from './number.js';
import { matchByNameAndYear } from './name-year.js';

/*
  - Number must be in a proper line, there should be enough characters (to exclude equations and formulas)
  - [] must have \p, \n, ' ' at the left, and ' ', \n, \p a at the right
  - If number has internal link and it points to the same then only use this method to determine if numbe is in-text citation
  - Detect special word before number i.e Eq., Equation, Ref. Reference, etc.
*/

export async function getOverlays(pdfDocument, combinedChars, references, task) {
  let citationOverlays;
  if (references[0].index) {
    citationOverlays = await matchByNumber(pdfDocument, combinedChars, references, task);
  } else {
    citationOverlays = matchByNameAndYear(combinedChars, references);
  }

  const cited = new Set(citationOverlays.flatMap(overlay => overlay.references));
  const referenceOverlays = [];
  for (const reference of cited) {
    const { pageIndex, offset } = reference.chars[0];
    referenceOverlays.push({
      type: 'reference',
      position: reference.position,
      sortIndex: getSortIndex(pageIndex, offset, 0),
      references: [reference],
    });
  }

  return { citationOverlays, referenceOverlays };
}
