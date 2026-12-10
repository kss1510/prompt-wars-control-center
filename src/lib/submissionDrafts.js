import { SUBMISSION_FIELDS } from '../data.js';
import { readForgeDraft } from './forgeDraft.js';

export function submissionDraftKey(existing, teamId, roundId) {
  if (existing?.id) return `pw-sub-edit-${existing.id}`;
  return `pw-sub-draft-${teamId || 'none'}-${roundId}`;
}

export function readSubDraft(key) {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function writeSubDraft(key, data) {
  try {
    const hasContent = SUBMISSION_FIELDS.some(k => typeof data?.[k] === 'string' && data[k].trim().length > 0);
    if (hasContent) globalThis.localStorage?.setItem(key, JSON.stringify(data));
    else globalThis.localStorage?.removeItem(key);
  } catch {
    /* private window */
  }
}

export function clearSubDraft(key) {
  try {
    globalThis.localStorage?.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function clearAllSubmissionDrafts(storage = globalThis.localStorage) {
  try {
    storage?.removeItem?.('pw-forge-draft');
    if (typeof storage?.length === 'number' && typeof storage?.key === 'function') {
      const keys = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k && k.startsWith('pw-sub-')) keys.push(k);
      }
      for (const k of keys) storage.removeItem(k);
    }
  } catch {
    /* ignore */
  }
}

export function pickSubmissionContent(source) {
  if (!source || typeof source !== 'object') return {};
  const out = {};
  for (const key of SUBMISSION_FIELDS) {
    if (typeof source[key] === 'string' && source[key].trim().length > 0) {
      out[key] = source[key];
    }
  }
  return out;
}

/**
 * Collect the team's unsaved work for `roundId` when the timer expires or the round closes.
 * Returns null if there is nothing new to submit (or the entry is already Under review / Scored).
 */
export function buildAutoSubmitPayload({ roundId, teamId, existing = null, liveDraft = null, chatMessages = [] }) {
  if (!teamId) return null;
  if (existing && existing.status !== 'Submitted') return null;

  const key = submissionDraftKey(existing, teamId, roundId);
  const savedDraft = readSubDraft(key);
  const activeLive = liveDraft && liveDraft.roundId === roundId && liveDraft.teamId === teamId
    ? pickSubmissionContent(liveDraft.form)
    : null;

  const base = activeLive && Object.keys(activeLive).length
    ? activeLive
    : (savedDraft ? pickSubmissionContent(savedDraft) : {});

  // For existing 'Submitted' entries, only auto-flush if the team actually edited fields locally.
  if (existing) {
    const changed = Object.entries(base).some(([k, v]) => (v || '').trim() !== String(existing[k] || '').trim());
    return changed ? base : null;
  }

  const payload = { ...base };
  if (roundId === 3 && !payload.artifact_html) {
    const html = readForgeDraft();
    if (html && html.trim()) payload.artifact_html = html;
  }
  if (roundId === 2 && (!payload.prompt_text || !payload.output_text)) {
    const mine = (chatMessages || []).filter(m => m.team_id === teamId);
    if (mine.length) {
      const fmt = role => mine.filter(m => m.role === role).map((m, i) => `${i + 1}. ${m.content}`).join('\n');
      if (!payload.prompt_text) {
        const prompts = fmt('user');
        if (prompts) payload.prompt_text = prompts;
      }
      if (!payload.output_text) {
        const replies = fmt('bot');
        if (replies) payload.output_text = replies;
      }
    }
  }

  return Object.keys(payload).length ? payload : null;
}
