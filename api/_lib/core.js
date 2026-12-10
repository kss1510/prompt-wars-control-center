// Server logic for the AI judge and the Round 2 chatbot. Pure functions over a `store` (database
// access) and `gemini` (AI call) so they can be tested with fakes; the Vercel handlers wire them up.
//
// Free-tier design: each closed round is scored in batches (a few requests per round), Gemini models
// are tried in order so one model's daily allowance running out falls through to the next, and the
// Round 2 chatbot is rule-based by default (optionally AI, with the rule bot as backup when busy).
import { roundFor } from '../../src/lib/rules.js';
import {
  JUDGE_SCHEMA, ROUND_JUDGE_SCHEMA, judgeSystemInstruction, judgeInput, parseJudgeOutput,
  judgeRoundSystemInstruction, judgeRoundInput, parseRoundOutput, entryLabel,
  chatbotSystemInstruction, chatbotInput
} from '../../src/lib/aiJudge.js';
import { ruleBotReply } from '../../src/lib/ruleBot.js';

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export const BATCH_SIZE = 8;
const isStaff = role => role === 'host' || role === 'judge';
const roundOpen = (round, now = Date.now()) =>
  Boolean(round) && round.status === 'open' && (!round.closes_at || now < new Date(round.closes_at).getTime());
export const roundClosed = (round, now = Date.now()) =>
  Boolean(round) && (round.status === 'closed' || (round.status === 'open' && round.closes_at && now >= new Date(round.closes_at).getTime()));

// Vercel stops a function at its maxDuration (60 s for scoring, 30 s for chat/test), so every AI call
// gets a deadline that leaves time to try the next model and still answer the browser.
export const JUDGE_BUDGET_MS = 50_000;
export const CHAT_BUDGET_MS = 20_000;
export const TEST_TIMEOUT_MS = 20_000;
const MIN_ATTEMPT_MS = 5_000;
const short = model => String(model).replace(/^gemini-/, '');
const logEvent = (level, tag, payload) => {
  try { console[level](`${tag} ${JSON.stringify(payload)}`); } catch { /* logging never breaks calls */ }
};

/** Try each model in turn before `deadline`; move on when one is busy / out of quota / unknown / slow.
 *  Returns { text, model }. On failure the error message names what happened to every model tried. */
export async function callWithFallback(gemini, models, opts, { deadline = Date.now() + JUDGE_BUDGET_MS, perModelMs = 45_000 } = {}) {
  const tried = [];
  let last;
  for (const model of models) {
    const left = deadline - Date.now();
    if (left < MIN_ATTEMPT_MS) break;
    try { return { text: await gemini({ ...opts, model, timeoutMs: Math.min(perModelMs, left) }), model }; }
    catch (error) {
      last = error;
      tried.push(`${short(model)}: ${error.message}`);
      const willFallback = Boolean(error.busy || error.status === 404 || error.status === 429);
      logEvent('warn', '[ai-fallback]', { model, status: error.status ?? 0, busy: Boolean(error.busy), willFallback, reason: error.message });
      if (!willFallback) break;
    }
  }
  if (!last) throw Object.assign(new Error(models.length ? 'Ran out of time before the AI could answer.' : 'No AI model is configured.'), { busy: true });
  const err = new Error(`No AI model answered — ${tried.join(' · ')}`);
  err.busy = Boolean(last.busy || last.status === 429);
  err.status = last.status;
  throw err;
}

/** Score the next batch of unscored submissions in a CLOSED round (host only). */
export async function scoreRound({ store, gemini, caller, roundId, models, batchSize = BATCH_SIZE }) {
  if (!caller) throw new ApiError(401, 'Sign in first.');
  if (caller.role !== 'host') throw new ApiError(403, 'Only a host can run the AI judge for a round.');
  if (!Number.isInteger(roundId) || roundId < 1) throw new ApiError(400, 'Invalid roundId.');
  const settings = await store.getSettings();
  if (!settings?.ai_judging) throw new ApiError(409, 'AI judging is switched off by the host.');
  const round = await store.getRound(roundId);
  if (!round) throw new ApiError(404, 'Unknown round.');
  if (!roundClosed(round)) throw new ApiError(409, 'The AI judge scores all teams together once the round closes. Close the round first.');
  let totalPending = 0;
  let batch = [];
  if (typeof store.listPendingBatch === 'function') {
    const res = await store.listPendingBatch(roundId, batchSize);
    totalPending = res?.total || 0;
    batch = res?.batch || [];
  } else {
    const pending = await store.listPendingSubmissions(roundId);
    totalPending = pending.length;
    batch = pending.slice(0, batchSize);
  }
  if (!totalPending || !batch.length) return { scored: 0, remaining: 0 };
  await Promise.all(batch.map(s => store.markSubmission(s.id, 'scoring', null)));
  const started = Date.now();
  try {
    const [brief, judgeNotes, platforms, transcripts] = await Promise.all([
      store.getBrief(roundId), store.getJudgeNotes(roundId),
      store.getPlatforms ? store.getPlatforms() : Promise.resolve([]),
      roundId === 2 ? store.getTranscriptsFor(batch.map(s => s.team_id)) : Promise.resolve({})
    ]);
    const { text, model } = await callWithFallback(gemini, models, {
      system: judgeRoundSystemInstruction(roundFor(roundId), batch.length),
      text: judgeRoundInput({ round: roundId, submissions: batch, brief, judgeNotes, transcripts, liveRound: round, platforms }),
      schema: ROUND_JUDGE_SCHEMA,
      thinkingLevel: 'low',
      maxOutputTokens: 16000
    }, { deadline: started + JUDGE_BUDGET_MS, perModelMs: 25_000 });
    const results = parseRoundOutput(text, roundId, batch.map(entryLabel));
    let scored = 0;
    const skipped = [];
    await Promise.all(batch.map(async s => {
      const r = results.get(entryLabel(s));
      if (!r) {
        skipped.push(entryLabel(s));
        await store.markSubmission(s.id, 'failed', 'The AI judge skipped this entry; it will be retried.');
        return;
      }
      await store.recordScores(s.id, r.points, r.reasons, model, r.flagged);
      scored++;
    }));
    logEvent('log', '[ai-score-round]', { roundId, batchSize: batch.length, totalPending, scored, remaining: totalPending - scored, skipped, model, ms: Date.now() - started });
    return { scored, remaining: totalPending - scored, model };
  } catch (error) {
    await Promise.all(batch.map(s => store.markSubmission(s.id, 'failed', error.message).catch(() => {})));
    if (error instanceof ApiError) throw error;
    throw new ApiError(error.busy ? 503 : 502, error.message);
  }
}

/** Host: (re-)score a single submission now (for example after a correction). */
export async function scoreSubmission({ store, gemini, caller, submissionId, models }) {
  if (!caller) throw new ApiError(401, 'Sign in first.');
  if (caller.role !== 'host') throw new ApiError(403, 'Only a host can re-run the AI judge.');
  if (!Number.isInteger(submissionId) || submissionId < 1) throw new ApiError(400, 'Invalid submissionId.');
  const sub = await store.getSubmission(submissionId);
  if (!sub) throw new ApiError(404, 'Submission not found.');
  const settings = await store.getSettings();
  if (!settings?.ai_judging) throw new ApiError(409, 'AI judging is switched off by the host.');
  if (sub.status === 'Rejected') throw new ApiError(409, 'Rejected submissions are not scored.');
  await store.markSubmission(sub.id, 'scoring', null);
  const started = Date.now();
  try {
    const [round, brief, judgeNotes, platforms, transcripts] = await Promise.all([
      store.getRound(sub.round_id), store.getBrief(sub.round_id), store.getJudgeNotes(sub.round_id),
      store.getPlatforms ? store.getPlatforms() : Promise.resolve([]),
      sub.round_id === 2 ? store.getTranscriptsFor([sub.team_id]) : Promise.resolve({})
    ]);
    const { text, model } = await callWithFallback(gemini, models, {
      system: judgeSystemInstruction(roundFor(sub.round_id)),
      text: judgeInput({ submission: sub, brief, judgeNotes, transcript: transcripts[sub.team_id] || [], round, platforms }),
      schema: JUDGE_SCHEMA,
      thinkingLevel: 'low',
      maxOutputTokens: 4096
    }, { deadline: started + JUDGE_BUDGET_MS, perModelMs: 25_000 });
    const result = parseJudgeOutput(text, sub.round_id);
    const total = await store.recordScores(sub.id, result.points, result.reasons, model, result.flagged);
    logEvent('log', '[ai-score]', { submissionId: sub.id, roundId: sub.round_id, total, flagged: result.flagged, model, ms: Date.now() - started });
    return { status: 'scored', total, model, ...result };
  } catch (error) {
    await store.markSubmission(sub.id, 'failed', error.message).catch(() => {});
    if (error instanceof ApiError) throw error;
    throw new ApiError(error.busy ? 503 : 502, error.message);
  }
}

/** Host: check the Gemini key and which model answers. */
export async function testAi({ gemini, caller, models }) {
  if (!caller) throw new ApiError(401, 'Sign in first.');
  if (caller.role !== 'host') throw new ApiError(403, 'Only a host can test the AI connection.');
  if (!models.length) throw new ApiError(500, 'No AI model is configured.');
  const results = await Promise.all(models.map(async model => {
    const t0 = Date.now();
    try {
      const text = await gemini({ model, system: 'Reply with exactly: OK', text: 'Connection test. Reply with exactly: OK', thinkingLevel: 'low', maxOutputTokens: 200, timeoutMs: TEST_TIMEOUT_MS });
      return { model, ok: true, ms: Date.now() - t0, reply: text.trim().slice(0, 80) };
    } catch (error) {
      return { model, ok: false, ms: Date.now() - t0, error: error.message, busy: Boolean(error.busy) };
    }
  }));
  const first = results.find(r => r.ok);
  if (!first) {
    const summary = results.map(r => `${short(r.model)}: ${r.error}`).join(' · ');
    throw new ApiError(results.every(r => r.busy) ? 503 : 502, `No AI model answered — ${summary}`);
  }
  return { ok: true, model: first.model, reply: first.reply, results: results.map(({ busy, ...r }) => r) };
}

/** One message to the fictional Round 2 chatbot. Teams' turns are stored as evidence. */
export async function chatTurn({ store, gemini, caller, message, engine = 'rules', chatModels = [] }) {
  if (!caller) throw new ApiError(401, 'Sign in first.');
  const text = String(message ?? '').trim();
  if (!text) throw new ApiError(400, 'Type a message first.');
  if (text.length > 1000) throw new ApiError(400, 'Keep each message under 1000 characters.');
  const settings = await store.getSettings();
  if (!settings?.ai_chatbot) throw new ApiError(409, 'The Round 2 chatbot is switched off by the host.');
  const cfg = await store.getChatConfig();
  const staff = isStaff(caller.role);
  const teamId = staff ? null : await store.teamOf(caller.id);
  if (!staff && !teamId) throw new ApiError(403, 'Your account is not linked to a team.');
  if (!staff) {
    const round = await store.getRound(2);
    if (!roundOpen(round)) throw new ApiError(409, 'The chatbot is available only while Round 2 is open.');
    const used = await store.countUserMessages(teamId);
    if (used >= cfg.max_messages_per_team) throw new ApiError(429, `Your team has used all ${cfg.max_messages_per_team} messages for this round.`);
  }
  let reply = null;
  let used = 'rules';
  const history = teamId && store.getTranscript ? await store.getTranscript(teamId) : [];
  if (engine === 'ai' && chatModels.length) {
    try {
      const res = await callWithFallback(gemini, chatModels, {
        system: chatbotSystemInstruction(cfg), text: chatbotInput(cfg, history, text), thinkingLevel: 'minimal', maxOutputTokens: 600
      }, { deadline: Date.now() + CHAT_BUDGET_MS, perModelMs: 10_000 });
      reply = res.text;
      used = 'ai';
    } catch (err) {
      logEvent('warn', '[guardrail-chat]', { fallback: 'ai->rules', teamId, reason: err?.message || String(err) });
      reply = null; /* busy or failing: the built-in bot answers so Round 2 never stalls */
    }
  }
  if (!reply) reply = ruleBotReply(cfg, text, history);
  reply = reply.trim().slice(0, 3000);
  if (teamId) await store.addMessages([{ team_id: teamId, role: 'user', content: text, sent_by: caller.id }, { team_id: teamId, role: 'bot', content: reply }]);
  const count = teamId ? await store.countUserMessages(teamId) : 0;
  return { reply, engine: used, remaining: teamId ? Math.max(0, cfg.max_messages_per_team - count) : null, preview: !teamId };
}
