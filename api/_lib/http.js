// Shared Vercel handler plumbing: POST-only JSON, bearer token, structured server logs, consistent errors.
import { randomUUID } from 'node:crypto';
import { ApiError } from './core.js';
import { createStore } from './store.js';
import { callGemini, DEFAULT_CHAT_MODELS, DEFAULT_JUDGE_MODELS } from './gemini.js';

const list = (value, fallback) => (value ? String(value).split(',').map(s => s.trim()).filter(Boolean) : fallback);

function safeLog(method, tag, payload) {
  try {
    console[method](`${tag} ${JSON.stringify(payload)}`);
  } catch {
    /* logging must never break a request */
  }
}

function summarizeMeta(body, result) {
  const out = {};
  if (Number.isInteger(Number(body?.roundId)) && Number(body?.roundId) > 0) out.roundId = Number(body.roundId);
  if (Number.isInteger(Number(body?.submissionId)) && Number(body?.submissionId) > 0) out.submissionId = Number(body.submissionId);
  if (typeof body?.message === 'string') out.messageChars = body.message.trim().length;
  if (result && typeof result === 'object') {
    for (const k of ['scored', 'remaining', 'total', 'flagged', 'model', 'engine', 'preview', 'ok']) {
      if (result[k] !== undefined && result[k] !== null) out[k] = result[k];
    }
  }
  return out;
}

export function jsonHandler(run, { route: explicitRoute } = {}) {
  return async function handler(req, res) {
    const started = Date.now();
    const route = explicitRoute || String(req?.url || '/api').split('?')[0];
    let requestId;
    try { requestId = randomUUID().slice(0, 8); } catch { requestId = Math.random().toString(36).slice(2, 10); }
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') {
      safeLog('warn', '[api]', { requestId, route, method: req.method, status: 405, ms: Date.now() - started });
      res.status(405).json({ error: 'Use POST.' });
      return;
    }
    let caller = null;
    let body = {};
    try {
      const env = process.env;
      const store = createStore(env);
      const token = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      caller = await store.getCaller(token);
      if (typeof req.body === 'string') {
        try { body = JSON.parse(req.body || '{}'); }
        catch { throw new ApiError(400, 'Invalid JSON request body.'); }
      } else if (req.body && typeof req.body === 'object') {
        body = req.body;
      }
      const gemini = opts => callGemini({ apiKey: env.GEMINI_API_KEY, ...opts });
      const result = await run({
        store, gemini, caller, body,
        judgeModels: list(env.GEMINI_JUDGE_MODELS || env.GEMINI_JUDGE_MODEL, DEFAULT_JUDGE_MODELS),
        chatModels: list(env.GEMINI_CHAT_MODELS || env.GEMINI_CHAT_MODEL, DEFAULT_CHAT_MODELS),
        chatEngine: env.CHATBOT_ENGINE === 'ai' ? 'ai' : 'rules'
      });
      safeLog('log', '[api]', {
        requestId,
        route,
        status: 200,
        ms: Date.now() - started,
        callerId: caller?.id || null,
        callerRole: caller?.role || 'anon',
        ...summarizeMeta(body, result)
      });
      res.status(200).json(result);
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 500;
      safeLog(status >= 500 ? 'error' : 'warn', '[api]', {
        requestId,
        route,
        status,
        ms: Date.now() - started,
        callerId: caller?.id || null,
        callerRole: caller?.role || 'anon',
        ...summarizeMeta(body, null),
        error: error?.message || String(error),
        ...(status >= 500 && error?.stack ? { stack: error.stack.split('\n').slice(0, 4).join(' | ') } : {})
      });
      res.status(status).json({ error: status === 500 ? `Server error: ${error.message}` : error.message });
    }
  };
}
