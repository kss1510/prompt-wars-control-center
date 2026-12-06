export const FORGE_DRAFT_KEY = 'pw-forge-draft';

export function readForgeDraft() {
  try {
    return localStorage.getItem(FORGE_DRAFT_KEY) || '';
  } catch {
    return '';
  }
}

export function clearForgeDraft() {
  try {
    localStorage.removeItem(FORGE_DRAFT_KEY);
  } catch {
    /* ignore */
  }
}
