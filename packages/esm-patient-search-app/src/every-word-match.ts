import { type SearchedPatient } from './types';

/**
 * Makes text comparable the way a user expects when typing a name: case, accents and Arabic
 * vowel marks are ignored, and the Arabic letters that are commonly typed for one another are
 * treated as the same letter.
 */
function normalize(text: string) {
  return text
    .normalize('NFKD')
    .replace(/[\p{M}\u0640]/gu, '')
    .replace(/\u0671/g, '\u0627') // alef wasla -> alef
    .replace(/\u0649/g, '\u064a') // alef maksura -> yeh
    .replace(/\u0629/g, '\u0647') // teh marbuta -> heh
    .toLowerCase();
}

export function getSearchWords(query: string) {
  return Array.from(new Set(normalize(query).split(/\s+/).filter(Boolean)));
}

/**
 * Whether every word is somewhere in the patient's name, identifiers or attributes (the server
 * searches all three, so a word found in any of them counts).
 */
export function matchesEveryWord(patient: SearchedPatient, words: Array<string>) {
  const searchableText = normalize(
    [
      patient.person?.personName?.display,
      ...(patient.identifiers ?? []).map(({ identifier }) => identifier),
      ...(patient.attributes ?? []).map(({ value }) => (typeof value === 'string' ? value : value?.display)),
    ]
      .filter(Boolean)
      .join('\n'),
  );
  return words.every((word) => searchableText.includes(word));
}
