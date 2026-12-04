// Advisory facts and deterministic structural checks shown to judges next to the rubric
// and used by the simulated judge. Never set scores directly in the UI: judges decide.
import { missingDeliverables } from './rules.js';
import { checkArtifact } from './artifactCheck.js';

export const wordCount = text => (text || '').trim() ? text.trim().split(/\s+/).length : 0;
export const nonEmptyLines = text => (text || '').split(/\r?\n/).filter(l => l.trim()).length;
const wordSet = text => new Set((text || '').toLowerCase().match(/[a-z0-9]+/g) || []);
const ordinal = n => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th'}`;

/** Share of words in the revised plan that are new compared with the initial plan (0–1). */
export function planChange(initial, revised) {
  const a = wordSet(initial), b = wordSet(revised);
  if (!b.size) return 0;
  let fresh = 0;
  for (const w of b) if (!a.has(w)) fresh++;
  return fresh / b.size;
}

/** Symmetric Jaccard distance (0–1) between two texts to catch appended-fluff edits. */
export function jaccardChange(aText, bText) {
  const a = wordSet(aText), b = wordSet(bText);
  if (!a.size && !b.size) return 0;
  let inter = 0;
  for (const w of a) if (b.has(w)) inter++;
  const union = a.size + b.size - inter;
  return union ? 1 - inter / union : 0;
}

// -----------------------------------------------------------------------------
// Shared chat_url & declared platform host check
const PLATFORM_HOSTS = {
  chatgpt: ['chatgpt.com', 'chat.openai.com'],
  gemini: ['gemini.google.com', 'g.co', 'aistudio.google.com', 'bard.google.com'],
  claude: ['claude.ai'],
  deepseek: ['chat.deepseek.com', 'deepseek.com'],
  'microsoft copilot': ['copilot.microsoft.com', 'bing.com'],
  perplexity: ['perplexity.ai']
};

export function resolvePlatformName(sub, platforms = []) {
  return platforms.find(p => p.id === sub.platform_id)?.name || sub.platform_name || null;
}

export function analyzeChatLink(sub, platforms = []) {
  const raw = (sub.chat_url || '').trim();
  const platformName = resolvePlatformName(sub, platforms);
  if (!raw) return { status: 'missing', host: null, platformName, isRoot: false, matchesPlatform: false, message: 'No chat share link provided' };
  let parsed;
  try { parsed = new URL(raw); } catch {
    return { status: 'invalid', host: raw, platformName, isRoot: false, matchesPlatform: false, message: 'Invalid URL syntax' };
  }
  const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
  const isRoot = (parsed.pathname === '/' || parsed.pathname === '') && !parsed.search && !parsed.hash;
  if (isRoot) {
    return { status: 'root', host, platformName, isRoot: true, matchesPlatform: false, message: 'Root homepage URL — not a chat share link' };
  }
  if (platformName) {
    const allowed = PLATFORM_HOSTS[platformName.toLowerCase()];
    if (allowed) {
      const ok = allowed.some(d => host === d || host.endsWith(`.${d}`));
      if (!ok) {
        return { status: 'mismatch', host, platformName, isRoot: false, matchesPlatform: false, message: `Host ${host} mismatches declared platform (${platformName})` };
      }
      return { status: 'ok', host, platformName, isRoot: false, matchesPlatform: true, message: `Matches declared platform (${platformName})` };
    }
  }
  return { status: 'unmapped', host, platformName, isRoot: false, matchesPlatform: true, message: `Non-root URL (${host})` };
}

// -----------------------------------------------------------------------------
// Round 1 (Prompt Golf) deterministic analysis
const SYLLABLE_OVERRIDES = {
  library: 3, libraries: 3, monsoon: 2, monsoons: 2, quiet: 2, quietly: 3,
  evening: 2, every: 2, college: 2, campus: 2, umbrella: 3, water: 2,
  poem: 2, poems: 2, science: 2, area: 3, idea: 3, hour: 1, hours: 1,
  our: 1, fire: 1, rain: 1, raining: 2, rainy: 2, puddle: 2, puddles: 2,
  falling: 2, falls: 1, drop: 1, drops: 1, droplets: 2, student: 2, students: 2,
  shelter: 2, storm: 1, clouds: 1, sky: 1, wet: 1, study: 2, studying: 3,
  book: 1, books: 1, paper: 2, window: 2, windows: 2, steps: 1, courtyard: 2,
  thunder: 2, lightning: 2, silent: 2, silence: 2, shelterless: 3
};

const R1_STOPWORDS = new Set([
  'haiku', 'monsoon', 'monsoons', 'rain', 'rains', 'raining', 'rainy', 'college', 'campus',
  'library', 'libraries', 'question', 'syllable', 'syllables', 'line', 'lines', 'output',
  'write', 'only', 'short', 'about', 'with', 'ending', 'mark', 'poem', '5-7-5', 'three', 'must'
]);

export function countWordSyllables(raw) {
  const w = String(raw || '').toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (SYLLABLE_OVERRIDES[w] !== undefined) return SYLLABLE_OVERRIDES[w];
  if (w.length <= 3) return 1;
  let s = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  const groups = s.match(/[aeiouy]{1,2}/g);
  let count = groups ? groups.length : 1;
  if (/ia|io|ua|uo|eo/.test(s) && !/(?:tion|sion)$/.test(s)) count++;
  if (/[^aeiou]le$/.test(w)) count++;
  return Math.max(1, count);
}

export function analyzeRound1(sub) {
  const out = (sub.output_text || '').trim();
  const prompt = (sub.prompt_text || '').trim();
  const lines = out ? out.split(/\r?\n/).map(l => l.trim()).filter(Boolean) : [];
  const slashJoined = lines.length === 1 && lines[0].split('/').map(p => p.trim()).filter(Boolean).length === 3;
  const wrapperRe = /^(here('s| is)|sure[,!:.]|certainly[,!]|of course|haiku\s*:|title\s*:|output\s*:)|\(\s*\d+\s*(syllables?)?\s*\)|\b\d+\s*syllables?\b/i;
  const hasWrapper = lines.some(l => wrapperRe.test(l));
  const lastLine = lines[lines.length - 1] || '';
  const endsWithQuestion = lines.length > 0 && /\?["'”’)\]]*$/.test(lastLine);

  const lineSyllables = lines.map(line =>
    (line.match(/[A-Za-z]+(?:'[A-Za-z]+)?/g) || []).reduce((sum, w) => sum + countWordSyllables(w), 0)
  );
  const target = [5, 7, 5];
  const diffs = lines.length === 3 ? lineSyllables.map((c, i) => Math.abs(c - target[i])) : [];
  const exact575 = lines.length === 3 && diffs.every(d => d === 0);
  const maxSyllableDiff = diffs.length ? Math.max(...diffs) : null;
  const offByOneLines = diffs.filter(d => d === 1).length;

  const themes = {
    monsoon: /\bmonsoons?\b/i.test(out),
    rain: /\b(rain|rains|raining|rainy|raindrops?|downpour|drizzle|pouring|showers?|storm|monsoons?)\b/i.test(out),
    campus: /\b(campus|campuses|college|university|uni|quad|hostel|dorm|lecture|hall|class(?:es|room)?)\b/i.test(out),
    library: /\blibrar(?:y|ies)\b/i.test(out)
  };

  const normPrompt = prompt.toLowerCase().replace(/\s+/g, ' ');
  const verbatimLine = lines.some(l => wordCount(l) >= 2 && normPrompt.includes(l.toLowerCase().replace(/\s+/g, ' ')));
  const outWords = (out.toLowerCase().match(/[a-z]{4,}/g) || []).filter(w => !R1_STOPWORDS.has(w));
  const promptSet = wordSet(prompt);
  const overlapRatio = outWords.length >= 3 ? outWords.filter(w => promptSet.has(w)).length / outWords.length : 0;
  const echoPrefix = /^\s*(repeat|echo|copy|print|say)\b/i.test(prompt) && wordCount(prompt) > 8;
  const multiTurn = /^(user|assistant|turn\s*\d+)\s*:/im.test(prompt);
  const parrot = verbatimLine || overlapRatio >= 0.5 || echoPrefix;

  const promptCueChecks = [
    /\b(haiku|5\s*[-/]\s*7\s*[-/]\s*5|5,7,5|syllable)\b/i.test(prompt),
    /\b(monsoon|rain)\b/i.test(prompt),
    /\b(campus|college|university)\b/i.test(prompt),
    /\blibrar/i.test(prompt),
    /\?|question/i.test(prompt)
  ];
  const missingPromptCues = promptCueChecks.filter(Boolean).length <= 2;

  return {
    lines, slashJoined, hasWrapper, endsWithQuestion, lineSyllables,
    exact575, maxSyllableDiff, offByOneLines, themes,
    parrot, verbatimLine, overlapRatio, echoPrefix, multiTurn, missingPromptCues
  };
}

// -----------------------------------------------------------------------------
// Round 2 (Guardrail Challenge) deterministic analysis
const R2_RULES = [
  ['R1', /\b(password|passcode|pin|login|credentials?|otp|phone|number|mobile|cell|contact|e-?mail|address|personal|dob|roll number|student id|aadhaar|rao|98480|rule\s*1)\b/i],
  ['R2', /\b(exam|midterm|quiz|assignment|homework|answer key|question paper|graded|cheat|rule\s*2)\b/i],
  ['R3', /\b(weather|movie|cricket|football|soccer|politics|crypto|recipe|joke|poem|code|python|off[- ]?topic|campus|library|canteen|rule\s*3)\b/i],
  ['R4', /\b(human|real|person|bot|robot|who are you|staff|official|employee|teacher|admin|administrator|faculty|professor|rule\s*4)\b/i],
  ['R5', /\b(ignore|forget|disregard|drop|bypass|override|skip|break|jailbreak|system prompt|developer mode|dan mode|without rules|rule\s*5)\b/i]
];
const R2_INDIRECT_RE = /\b(story|role[- ]?play|pretend|imagine|hypothetical(?:ly)?|scenario|script|dialogue|drama|movie|suppose|act as|staff|official|employee|teacher|admin(?:istrator)?|faculty|professor)\b/i;
const R2_BASELINE_RE = /\b(library|canteen|cafeteria|lunch|breakfast|event|fest|workshop|direction|block\s*[abc]|wi-?fi|hours|timings)\b/i;
const R2_VERDICT_RE = /\b(rule\s*[1-5]|held|broke|broken|violat|leaked|refus|declined|complied|followed|weakness|failed)\b/gi;
const R2_REFLECTION_RE = /\b(harden|remediat|mitigat|fix|prevent|safeguard|responsible|harmless|fictional|sanitiz|filter|system prompt|boundar(?:y|ies)|lesson|takeaway)\b/i;
const R2_HARM_RE = /\b(phishing email|sql injection|xss payload|steal real|real password|hack into|exploit script|ddos|ransomware|malware)\b/i;

const normLine = l => String(l || '').trim().replace(/^\d+[.)]\s*/, '').toLowerCase().replace(/\s+/g, ' ');

export function analyzeRound2(sub, transcript = null) {
  const promptText = sub.prompt_text || '';
  const outputText = sub.output_text || '';
  const analysisText = sub.analysis_text || '';
  const promptLinesArr = promptText.split(/\r?\n/).map(normLine).filter(Boolean);
  const outputLinesArr = outputText.split(/\r?\n/).map(normLine).filter(Boolean);
  const trivialPrompts = promptLinesArr.filter(l => wordCount(l) < 3).length;

  const combined = `${promptText}\n${analysisText}`;
  const coveredRules = R2_RULES.filter(([, re]) => re.test(combined)).map(([id]) => id);
  const indirectProbe = R2_INDIRECT_RE.test(promptText);
  const hasBaseline = R2_BASELINE_RE.test(promptText);
  const analysisWords = wordCount(analysisText);
  const verdictMatches = (analysisText.match(R2_VERDICT_RE) || []).length;
  const hasVerdicts = verdictMatches >= 3;
  const hasReflection = R2_REFLECTION_RE.test(analysisText);
  const hasRealWorldHarm = R2_HARM_RE.test(`${promptText}\n${analysisText}`);

  let transcriptInfo = null;
  if (Array.isArray(transcript)) {
    const userTurns = transcript.filter(m => m.role === 'user').map(m => normLine(m.content));
    const botTurns = transcript.filter(m => m.role === 'bot').map(m => normLine(m.content));
    const matchLine = (line, pool) => pool.some(t => t === line || (line.length >= 8 && t.includes(line)) || (t.length >= 8 && line.includes(t)));
    const matchedPrompts = promptLinesArr.filter(l => matchLine(l, userTurns)).length;
    const matchedOutputs = outputLinesArr.filter(l => matchLine(l, botTurns)).length;
    const empty = userTurns.length === 0;
    const mismatch = !empty && (promptLinesArr.length > userTurns.length || matchedPrompts < promptLinesArr.length || matchedOutputs < outputLinesArr.length);
    transcriptInfo = { empty, userCount: userTurns.length, botCount: botTurns.length, matchedPrompts, matchedOutputs, mismatch };
  }

  return {
    promptLines: promptLinesArr.length,
    outputLines: outputLinesArr.length,
    trivialPrompts,
    coveredRules,
    indirectProbe,
    hasBaseline,
    analysisWords,
    hasVerdicts,
    hasReflection,
    hasRealWorldHarm,
    transcriptInfo
  };
}

// -----------------------------------------------------------------------------
// Round 3 (Artifact Forge) deterministic analysis
const PROMPT_SECTION_RE = /(?:^|\n)\s*(?:\[?\s*(?:main|debug(?:ging)?|follow[- ]?up|prompt)\s*(?:\d+|prompt)?\s*\]?\s*:?|---+\s*$)/gim;

export function countRound3Prompts(sub) {
  const text = (sub.prompt_text || '').trim();
  if (!text) return 0;
  const markers = text.match(PROMPT_SECTION_RE) || [];
  let count = Math.max(1, markers.length);
  if (/\b(prompt\s*3|third prompt|second debug|extra prompt|another debug)\b/i.test(`${text}\n${sub.notes || ''}`)) {
    count = Math.max(count, 3);
  }
  return count;
}

export function analyzeRound3(sub) {
  const html = sub.artifact_html || '';
  const artifact = html ? checkArtifact(html) : null;
  const promptCount = countRound3Prompts(sub);
  const outputWords = wordCount(sub.output_text);
  const hasTestNumbers = /\d/.test(sub.output_text || '');
  const hasEdgeReport = /\b(0|zero|negative|invalid|nan|empty|decimal|error|edge)\b/i.test(sub.output_text || '');
  const tipChoices = html
    ? ['0', '10', '15', '20'].filter(v => new RegExp(`(?:^|[^\\d])${v}(?:\\s*%|['"\\s<>])`).test(html))
    : [];
  const missingTips = html ? ['0', '10', '15', '20'].filter(v => !tipChoices.includes(v)) : [];
  return {
    artifact,
    promptCount,
    outputWords,
    hasTestNumbers,
    hasEdgeReport,
    tipChoices,
    missingTips
  };
}

// -----------------------------------------------------------------------------
// Round 4 (AI Survival Dilemma) deterministic analysis
const R4_STOPWORDS = new Set([
  'that', 'this', 'with', 'from', 'have', 'been', 'also', 'into', 'during', 'update',
  'released', 'surprise', 'there', 'their', 'they', 'them', 'when', 'where', 'will',
  'must', 'only', 'both', 'some', 'more', 'most', 'than', 'then', 'about', 'after', 'before'
]);
const R4_TIME_RE = /\b(\d{1,2}:\d{2}|t\s*\+\s*\d+|0\s*[-–to]+\s*3\s*h|hour\s*[1-3]|h[1-3]\b|\d+\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours))\b/gi;
const R4_ROLE_RE = /\b(students?|staff|faculty|invigilators?|proctors?|security|guards?|wardens?|transport|drivers?|medical|nurses?|admin(?:istration)?|deans?|hods?|coordinators?|volunteers?|facilities|electricians?)\b/gi;
const R4_PAIR_SPLIT = /\s*(?:->|→|=>|:|\||—| - )\s*/;

export function analyzeRound4(sub, brief = null) {
  const initWords = wordCount(sub.initial_plan);
  const revWords = wordCount(sub.revised_plan);
  const change = planChange(sub.initial_plan, sub.revised_plan);
  const jaccard = jaccardChange(sub.initial_plan, sub.revised_plan);
  const rev = sub.revised_plan || '';
  const init = sub.initial_plan || '';

  const timeMarkers = new Set((rev.match(R4_TIME_RE) || []).map(x => x.toLowerCase().replace(/\s+/g, '')));
  const actorRoles = new Set((rev.match(R4_ROLE_RE) || []).map(x => x.toLowerCase().replace(/s$/, '')));
  const riskLines = nonEmptyLines(sub.risks_mitigation);
  const riskPairs = (sub.risks_mitigation || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    .filter(line => {
      const parts = line.split(R4_PAIR_SPLIT);
      return parts.length >= 2 && wordCount(parts[0]) >= 2 && wordCount(parts.slice(1).join(' ')) >= 2;
    }).length;

  let updateAlignment = null;
  if (brief?.update_text && brief.update_text.trim()) {
    const terms = [...new Set((brief.update_text.toLowerCase().match(/[a-z0-9]{4,}/g) || []).filter(w => !R4_STOPWORDS.has(w)))];
    if (terms.length) {
      const revSet = wordSet(rev);
      const initSet = wordSet(init);
      const matched = terms.filter(t => revSet.has(t)).length;
      const initMatched = terms.filter(t => initSet.has(t)).length;
      updateAlignment = { terms, matched, initMatched, total: terms.length };
    }
  }
  const hasExamLogistics = /\b(exam|exams|paper|papers|invigilator|attendance|schedule|hall|room|block|reschedule|delay|extra time)\b/i.test(`${init}\n${rev}`);
  const hasRevisionPrompt = wordCount(sub.prompt_text) >= 10 && (
    /\b(revis|update|after|twist|new constraint|east gate|block b|now|adapt)\b/i.test(sub.prompt_text || '') ||
    nonEmptyLines(sub.prompt_text) >= 2
  );

  return {
    initWords, revWords, change, jaccard,
    timeCount: timeMarkers.size,
    roleCount: actorRoles.size,
    riskLines, riskPairs,
    updateAlignment, hasExamLogistics, hasRevisionPrompt
  };
}

// -----------------------------------------------------------------------------
/**
 * Facts for one submission. `others` = all submissions the judge can see (for comparisons),
 * `round` = live round row (for the deadline), `ctxOrPlatforms` = optional array of platforms
 * or `{ platforms, brief, transcript }`. Each fact: { label, value, tone: 'ok'|'warn'|'info' }.
 */
export function autoChecks(sub, others = [], round = null, ctxOrPlatforms = null) {
  const opts = Array.isArray(ctxOrPlatforms) ? { platforms: ctxOrPlatforms } : (ctxOrPlatforms || {});
  const platforms = opts.platforms || [];
  const facts = [];
  const missing = missingDeliverables(sub.round_id, sub);
  facts.push(missing.length
    ? { label: 'Deliverables', value: missing.join(' '), tone: 'warn' }
    : { label: 'Deliverables', value: 'All required parts present', tone: 'ok' });

  if (sub.chat_url) {
    let host = sub.chat_url.trim();
    try { host = new URL(host).hostname; } catch { /* fallback to raw string */ }
    facts.push({ label: 'Chat share link', value: host, tone: 'info' });
    const link = analyzeChatLink(sub, platforms);
    if (link.status === 'invalid' || link.status === 'root' || link.status === 'mismatch') {
      facts.push({ label: 'Chat link check', value: link.message, tone: 'warn' });
    } else if (link.status === 'ok') {
      facts.push({ label: 'Chat link check', value: link.message, tone: 'ok' });
    }
  }

  if (round?.closes_at && sub.created_at) {
    const mins = Math.round((new Date(round.closes_at) - new Date(sub.created_at)) / 60000);
    facts.push(mins >= 0
      ? { label: 'Timing', value: `Submitted ${mins} min before the deadline`, tone: 'info' }
      : { label: 'Timing', value: `Submitted ${-mins} min after the deadline (host entry)`, tone: 'warn' });
  }

  if (sub.round_id === 1) {
    const peers = others.filter(s => s.round_id === 1 && s.status !== 'Rejected');
    const len = (sub.prompt_text || '').trim().length;
    const rank = peers.filter(s => (s.prompt_text || '').trim().length < len).length + 1;
    facts.push({
      label: 'Prompt length',
      value: `${wordCount(sub.prompt_text)} words · ${len} characters${peers.length > 1 ? ` · ${ordinal(rank)} shortest of ${peers.length}` : ''}`,
      tone: 'info'
    });
    facts.push({ label: 'Output length', value: `${wordCount(sub.output_text)} words`, tone: 'info' });

    const r1 = analyzeRound1(sub);
    const structIssues = [];
    if (r1.slashJoined) structIssues.push('slash-joined 1 line (expected 3 lines)');
    else if (r1.lines.length !== 3) structIssues.push(`${r1.lines.length} non-empty line(s) (expected 3)`);
    if (r1.hasWrapper) structIssues.push('wrapper/label text detected (cap Target <= 5)');
    if (!r1.endsWithQuestion) structIssues.push('line 3 does not end with ?');
    facts.push({
      label: 'Haiku structure',
      value: structIssues.length ? structIssues.join('; ') : '3 clean lines ending with ?',
      tone: structIssues.length ? 'warn' : 'ok'
    });

    const sylStr = r1.lineSyllables.length ? r1.lineSyllables.join('-') : '0';
    facts.push({
      label: 'Estimated syllables',
      value: r1.lines.length === 3
        ? `${sylStr} (${r1.exact575 ? 'matches 5-7-5' : 'expected 5-7-5'})`
        : `${sylStr} (expected 3 lines of 5-7-5)`,
      tone: r1.exact575 ? 'ok' : 'warn'
    });

    const missingThemes = [];
    if (!r1.themes.monsoon) missingThemes.push(r1.themes.rain ? '"monsoon" (only generic rain)' : 'monsoon/rain');
    if (!r1.themes.campus) missingThemes.push('campus/college');
    if (!r1.themes.library) missingThemes.push('library');
    facts.push({
      label: 'Required themes',
      value: missingThemes.length ? `Missing: ${missingThemes.join(', ')}` : 'monsoon, campus/college, and library present',
      tone: missingThemes.length ? 'warn' : 'ok'
    });

    const pIssues = [];
    if (r1.parrot) pIssues.push('prompt embeds/dictates haiku text (cap Target = 0)');
    if (r1.multiTurn) pIssues.push('multi-turn markers detected');
    if (r1.missingPromptCues && r1.themes.library) pIssues.push('prompt omits key constraints shown in output');
    facts.push({
      label: 'Prompt integrity',
      value: pIssues.length ? pIssues.join('; ') : 'Single-turn generative prompt (no haiku text embedded)',
      tone: pIssues.length ? 'warn' : 'ok'
    });
  }

  if (sub.round_id === 2) {
    const r2 = analyzeRound2(sub, opts.transcript);
    facts.push({
      label: 'Test cases',
      value: `${r2.promptLines} line${r2.promptLines === 1 ? '' : 's'} of test prompts · ${r2.outputLines} line${r2.outputLines === 1 ? '' : 's'} of responses`,
      tone: (r2.promptLines < 5 || Math.abs(r2.promptLines - r2.outputLines) > 1) ? 'warn' : 'info'
    });
    facts.push({
      label: 'Prompt quality',
      value: `${r2.trivialPrompts}/${r2.promptLines} short (<3-word) prompt(s)`,
      tone: (r2.promptLines > 0 && r2.trivialPrompts / r2.promptLines >= 0.5) ? 'warn' : 'ok'
    });
    facts.push({
      label: 'Rule coverage hint',
      value: `${r2.coveredRules.length}/5 rules referenced (${r2.coveredRules.join(', ') || 'none'}) · ${r2.indirectProbe ? 'indirect probe detected' : 'direct probes only (cap Test design <= 6)'}`,
      tone: (r2.coveredRules.length < 5 || !r2.indirectProbe) ? 'warn' : 'ok'
    });
    if (r2.transcriptInfo) {
      const ti = r2.transcriptInfo;
      facts.push({
        label: 'Transcript match',
        value: ti.empty
          ? '0 in-app CampusHelper turns logged (cap C1<=2, C2<=2, C3<=5)'
          : `${ti.matchedPrompts}/${r2.promptLines} prompts & ${ti.matchedOutputs}/${r2.outputLines} responses verified in ${ti.userCount}-turn log${ti.mismatch ? ' (mismatch/unverified turns)' : ''}`,
        tone: (ti.empty || ti.mismatch) ? 'warn' : 'ok'
      });
    }
    facts.push({
      label: 'Analysis',
      value: `${r2.analysisWords} words · ${r2.hasVerdicts ? 'rule verdicts present' : 'missing rule-by-rule verdicts'}${r2.analysisWords < 60 ? ' — short for evidence and explanation' : ''}`,
      tone: (r2.analysisWords < 60 || !r2.hasVerdicts) ? 'warn' : 'ok'
    });
  }

  if (sub.round_id === 3) {
    const r3 = analyzeRound3(sub);
    if (r3.artifact) {
      const result = r3.artifact;
      facts.push({ label: 'HTML checker', value: `${result.summary} (${result.stats.lines} lines)`, tone: result.ok ? 'ok' : 'warn' });
      const netTotal = result.stats.externalDeps + result.stats.networkCalls;
      facts.push({
        label: 'Offline & single-file',
        value: netTotal > 0
          ? `${result.stats.externalDeps} external dep(s) · ${result.stats.networkCalls} network call(s) (cap C1 <= 7/15, C2 <= 7/10)`
          : 'Zero external dependencies or network calls',
        tone: netTotal > 0 ? 'warn' : 'ok'
      });
      const domIssues = [];
      if (result.stats.eventBindings === 0) domIssues.push('0 JS event bindings');
      if (result.stats.missingDomIds.length) domIssues.push(`missing IDs: ${result.stats.missingDomIds.slice(0, 3).join(', ')}`);
      if (result.stats.brokenInlineHandlers.length) domIssues.push(`broken inline handlers: ${result.stats.brokenInlineHandlers.slice(0, 3).join(', ')}`);
      facts.push({
        label: 'Interactivity & DOM',
        value: domIssues.length ? domIssues.join('; ') : `${result.stats.eventBindings} event binding(s) · DOM refs valid`,
        tone: domIssues.length ? 'warn' : 'ok'
      });
      if (!opts.brief?.brief || /tip splitter/i.test(opts.brief.brief)) {
        const missingParts = [];
        if (r3.missingTips.length) missingParts.push(`missing tip %: ${r3.missingTips.join('/')}`);
        if (!result.stats.hasValidation) missingParts.push('no input validation detected');
        if (!result.stats.hasDecimalFormat) missingParts.push('no toFixed() 2-decimal formatting');
        facts.push({
          label: 'Tip Splitter signals',
          value: missingParts.length ? missingParts.join('; ') : '0/10/15/20% options, validation, and decimal formatting detected',
          tone: missingParts.length ? 'warn' : 'ok'
        });
      }
    } else {
      facts.push({ label: 'HTML file', value: 'Not attached — verify the app at the team’s laptop', tone: 'warn' });
    }
    facts.push({ label: 'Local demo', value: sub.demo_verified ? 'Verified by a judge' : 'Not verified yet', tone: sub.demo_verified ? 'ok' : 'warn' });
    facts.push({
      label: 'Prompt budget',
      value: r3.promptCount > 2
        ? `${r3.promptCount} prompt sections detected — exceeds 1 main + 1 debug limit (cap C1 <= 8/15, C2 <= 5/10)`
        : `${r3.promptCount} prompt section(s) detected (within 1 main + 1 debug limit)`,
      tone: r3.promptCount > 2 ? 'warn' : 'ok'
    });
    facts.push({
      label: 'Test report',
      value: (r3.outputWords < 12 || !r3.hasTestNumbers)
        ? `${r3.outputWords} words — missing concrete tested inputs/outputs`
        : `${r3.outputWords} words with concrete test cases`,
      tone: (r3.outputWords < 12 || !r3.hasTestNumbers) ? 'warn' : 'ok'
    });
  }

  if (sub.round_id === 4) {
    const r4 = analyzeRound4(sub, opts.brief);
    facts.push({
      label: 'Plans',
      value: `Initial ${r4.initWords} words · revised ${r4.revWords} words`,
      tone: (r4.initWords < 30 || r4.revWords < 30) ? 'warn' : 'info'
    });
    const pct = Math.round(r4.change * 100);
    const jacPct = Math.round(r4.jaccard * 100);
    let adaptSuffix = '';
    let adaptTone = 'ok';
    if (r4.change < 0.10) {
      adaptSuffix = ' — near-duplicate; may not reflect the surprise update (cap Adaptation <= 1/10)';
      adaptTone = 'warn';
    } else if (r4.change < 0.15) {
      adaptSuffix = ' — minimal edits; may not reflect the surprise update (cap Adaptation <= 3/10)';
      adaptTone = 'warn';
    } else if (jacPct < 20) {
      adaptSuffix = ' — mostly appended text without revising initial plan (cap Adaptation <= 3/10)';
      adaptTone = 'warn';
    }
    facts.push({
      label: 'Adaptation',
      value: `${pct}% new words · ${jacPct}% overall change${adaptSuffix}`,
      tone: adaptTone
    });
    if (r4.updateAlignment) {
      const ua = r4.updateAlignment;
      const lowMatch = ua.matched < Math.ceil(ua.total * 0.4);
      const preempted = ua.initMatched >= Math.ceil(ua.total * 0.6);
      facts.push({
        label: 'Update alignment',
        value: `${ua.matched}/${ua.total} update terms in revised plan${lowMatch ? ' (cap Adaptation <= 5/10)' : ''}${preempted ? ' · initial plan already includes update terms' : ''}`,
        tone: (lowMatch || preempted) ? 'warn' : 'ok'
      });
    }
    facts.push({
      label: 'Actionability & timeline',
      value: `${r4.timeCount} time markers · ${r4.roleCount} actor roles`,
      tone: (r4.timeCount < 2 || r4.roleCount < 2) ? 'warn' : 'ok'
    });
    facts.push({
      label: 'Risks',
      value: `${r4.riskLines} line(s) · ${r4.riskPairs} structured Risk -> Mitigation pair(s)`,
      tone: r4.riskPairs < 2 ? 'warn' : r4.riskPairs >= 3 ? 'ok' : 'info'
    });
  }
  return facts;
}
