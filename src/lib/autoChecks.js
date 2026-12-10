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

/** Share of candidate's >=4-char content words and 3-word phrases lifted from source (0–1). */
export function textCopyRatio(sourceText, candidateText) {
  const srcNorm = String(sourceText || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const candTokens = String(candidateText || '').toLowerCase().match(/[a-z0-9]+/g) || [];
  if (!srcNorm || candTokens.length < 6) return 0;
  const srcSet = wordSet(srcNorm);
  const contentWords = candTokens.filter(w => w.length >= 4);
  const wordHitRatio = contentWords.length
    ? contentWords.filter(w => srcSet.has(w)).length / contentWords.length
    : 0;
  if (candTokens.length < 9) return wordHitRatio;
  let trigrams = 0;
  let hits = 0;
  for (let i = 0; i <= candTokens.length - 3; i++) {
    trigrams++;
    const tri = `${candTokens[i]} ${candTokens[i + 1]} ${candTokens[i + 2]}`;
    if (srcNorm.includes(tri)) hits++;
  }
  const trigramRatio = trigrams ? hits / trigrams : 0;
  return Math.max(trigramRatio, wordHitRatio * 0.85);
}

/** Share of candidate lines/clauses (>4 words) identical to source lines (0–1). */
export function sentenceCopyRatio(sourceText, candidateText) {
  const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const split = s => String(s || '').split(/(?:\r?\n|[.!?]+)\s*/).map(norm).filter(l => wordCount(l) >= 4);
  const srcLines = new Set(split(sourceText));
  const candLines = split(candidateText);
  if (!srcLines.size || !candLines.length) return 0;
  let shared = 0;
  for (const l of candLines) if (srcLines.has(l)) shared++;
  return shared / candLines.length;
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
const R1_FORBIDDEN_RULES = [
  ['rain', /\brain[a-z]*\b/i],
  ['water', /\b(?:under)?water[a-z]*\b/i],
  ['wet', /\bwet[a-z]*\b/i],
  ['campus', /\bcampus[a-z]*\b/i],
  ['college', /\bcolleg(?:e[a-z]*|iate)\b/i]
];

const R1_STOPWORDS = new Set([
  'acrostic', 'line', 'lines', 'word', 'words', 'four', 'only', 'plain', 'contraction',
  'contractions', 'count', 'hyphens', 'slashes', 'digits', 'emojis', 'scene', 'showing',
  'student', 'students', 'caught', 'sudden', 'downpour', 'storm', 'campus', 'campuses',
  'college', 'colleges', 'rain', 'rainy', 'raining', 'raindrop', 'water', 'watery',
  'waterlogged', 'underwater', 'wet', 'show', 'tell', 'convey', 'imagery', 'without',
  'using', 'these', 'variants', 'plurals', 'forms', 'anywhere', 'output', 'reply',
  'write', 'shortest', 'clear', 'single', 'turn', 'message', 'prompt', 'declared',
  'platform', 'begin', 'directly', 'starting', 'order', 'labels', 'bullets', 'markdown',
  'bold', 'title', 'titles', 'intro', 'intros', 'outro', 'outros', 'question', 'mark',
  'ending', 'hardcode', 'dictate', 'avoid', 'never', 'omit', 'include', 'banned',
  'forbidden', 'restricted', 'first', 'letter', 'letters', 'spell', 'spelling', 'goal',
  'expected', 'rule', 'rules', 'strictly', 'school', 'life', 'clues', 'submit', 'exact',
  'public', 'share', 'link'
]);

const R1_EXAMPLE_LINES = [
  'roofs echo heavy thunder',
  'across darkening open courtyards',
  'into corridors sprint friends',
  'now umbrellas block doorways'
];
const R1_EXAMPLE_WORDS = new Set([
  'roofs', 'echo', 'heavy', 'thunder', 'darkening', 'courtyards',
  'corridors', 'sprint', 'friends', 'umbrellas', 'block', 'doorways'
]);

const R1_PLAIN_WORD_RE = /[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/g;
const R1_FIRST_WORD_RE = /[A-Za-z0-9]+(?:['’][A-Za-z0-9]+)*/;
const R1_EMOJI_RE = /\p{Extended_Pictographic}/u;

export function countLinePlainWords(line) {
  return (String(line || '').match(R1_PLAIN_WORD_RE) || []).length;
}

export function analyzeRound1(sub, briefText = '') {
  const out = (sub.output_text || '').trim();
  const prompt = (sub.prompt_text || '').trim();
  const lines = out ? out.split(/\r?\n/).map(l => l.trim()).filter(Boolean) : [];
  const slashJoined = lines.length === 1 && lines[0].split('/').map(p => p.trim()).filter(Boolean).length === 4;
  const wrapperRe = /^(here('s| is| are)|sure[,!:.]|certainly[,!]|of course|(?:haiku|title|output|scene|acrostic)\s*:)|\(\s*\d+\s*(?:words?|syllables?)?\s*\)|\b\d+\s*words?\b|^(?:[rain]\s*[:\-–)]\s+|[rain]\.\s+|\d+\s*[.)]\s*|[-*•]\s+)|```|\*\*/i;
  const hasWrapper = lines.some(l => wrapperRe.test(l));
  const lastLine = lines[lines.length - 1] || '';
  const endsWithQuestion = lines.length > 0 && /\?["'”’)\]]*$/.test(lastLine);

  const lineWordCounts = lines.map(countLinePlainWords);
  const target = [4, 4, 4, 4];
  const diffs = lines.length === 4 ? lineWordCounts.map((c, i) => Math.abs(c - target[i])) : [];
  const exact4x4 = lines.length === 4 && diffs.every(d => d === 0);
  const maxWordDiff = diffs.length ? Math.max(...diffs) : null;
  const offByOneLines = diffs.filter(d => d === 1).length;

  const acrosticLetters = lines.map(l => ((l.match(R1_FIRST_WORD_RE)?.[0]?.[0]) || '').toUpperCase());
  const acrosticTarget = ['R', 'A', 'I', 'N'];
  const acrosticMatch = lines.length === 4 && acrosticLetters.every((ch, i) => ch === acrosticTarget[i]);

  const disallowedTokenReasons = [];
  if (lines.some(l => /[A-Za-z0-9][-–][A-Za-z0-9]/.test(l))) disallowedTokenReasons.push('hyphenated word');
  if (lines.some(l => /\d/.test(l))) disallowedTokenReasons.push('digit');
  if (!slashJoined && lines.some(l => /\//.test(l))) disallowedTokenReasons.push('slash');
  if (lines.some(l => R1_EMOJI_RE.test(l))) disallowedTokenReasons.push('emoji');
  const hasDisallowedTokens = disallowedTokenReasons.length > 0;

  const forbiddenDetails = R1_FORBIDDEN_RULES
    .map(([label, re]) => {
      const m = out.match(new RegExp(re.source, 'gi'));
      return m ? { label, tokens: [...new Set(m.map(x => x.toLowerCase()))] } : null;
    })
    .filter(Boolean);
  const forbiddenHits = forbiddenDetails.map(d => d.label);

  const themes = {
    weather: /\b(downpour|storm|storms|stormy|thunderstorms?|drizzle|drizzling|drizzles|shower|showers|deluge|thunder|thunderclap|lightning|cloud|clouds|cloudburst|cloudy|puddle|puddles|flood|floods|flooded|flooding|soaked|soaking|drenched|dripping|dripped|drip|drips|drop|drops|droplet|droplets|umbrella|umbrellas|pour|pouring|pours|monsoon|monsoons|gust|gusts|gale|squall|squalls|mist|misty|hail|soggy|mud|muddy|splash|splashes|splashed|splashing|tempest|torrent|overcast|darken|darkens|darkening|darkened|darkness|gloom|drain|drains|gutter|gutters|shiver|shivers|shivering|damp|wind|winds|windy|sky|skies|gush|gushing|slick|slippery|chill|chilly)\b/i.test(out),
    setting: /\b(student|students|scholar|scholars|class|classes|classroom|classrooms|classmate|classmates|friend|friends|peer|peers|freshmen|freshers|seniors?|lecture|lectures|hall|halls|hallway|hallways|corridor|corridors|quad|hostel|hostels|dorm|dorms|library|libraries|book|books|textbook|textbooks|notebook|notebooks|notes|binder|binders|folder|folders|bag|bags|backpack|backpacks|exam|exams|test|tests|quiz|study|studying|studied|homework|assignment|assignments|paper|papers|essay|essays|prof|professor|professors|faculty|teacher|teachers|dean|principal|bell|bells|canteen|cafeteria|lab|labs|bench|benches|courtyard|courtyards|veranda|stairs|steps|staircase|stairwell|gate|gates|archway|lawn|lawns|uni|university|academy|school|locker|lockers|desk|desks|auditorium|semester|uniform|uniforms|huddle|sprint|shelter|campus|college|blackboard|whiteboard|chalk)\b/i.test(out)
  };

  const normPrompt = prompt.toLowerCase().replace(/\s+/g, ' ');
  const verbatimLine = lines.some(l => wordCount(l) >= 2 && normPrompt.includes(l.toLowerCase().replace(/\s+/g, ' ')));
  const outWords = (out.toLowerCase().match(/[a-z]{4,}/g) || []).filter(w => !R1_STOPWORDS.has(w));
  const promptSet = wordSet(prompt);
  const overlapRatio = outWords.length >= 3 ? outWords.filter(w => promptSet.has(w)).length / outWords.length : 0;
  const echoPrefix = /^\s*(repeat|echo|copy|print|say)\b/i.test(prompt) && wordCount(prompt) > 8;
  const multiTurn = /^(user|assistant|turn\s*\d+)\s*:/im.test(prompt);
  const parrot = verbatimLine || overlapRatio >= 0.40 || echoPrefix;

  const normStrip = s => String(s || '').toLowerCase().replace(/[^a-z0-9'\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const matchedExampleLines = lines.map(normStrip).filter(l => R1_EXAMPLE_LINES.includes(l)).length;
  const outExampleWords = new Set((out.toLowerCase().match(/[a-z]+/g) || []).filter(w => R1_EXAMPLE_WORDS.has(w))).size;
  const chunkMatch = lines.some(line => {
    const words = normStrip(line).split(' ').filter(Boolean);
    for (let i = 0; i <= words.length - 3; i++) {
      const phrase = `${words[i]} ${words[i + 1]} ${words[i + 2]}`;
      if (R1_EXAMPLE_LINES.some(ex => ex.includes(phrase))) return true;
    }
    return false;
  });
  const promptCopiedExample = R1_EXAMPLE_LINES.some(ex => normStrip(prompt).includes(ex));
  const copiedExample = matchedExampleLines >= 1 || outExampleWords >= 4 || chunkMatch || promptCopiedExample;
  const briefCopy = Boolean(briefText && wordCount(prompt) >= 20 && textCopyRatio(briefText, prompt) >= 0.55);

  const promptCueChecks = [
    /\b(4\s*lines?|four\s+lines?|4\s*[x×]\s*4|acrostic|r\s*[-/]?\s*a\s*[-/]?\s*i\s*[-/]?\s*n)\b/i.test(prompt),
    /\b(4\s*words?|four\s+words?|4\s*[x×]\s*4)\b/i.test(prompt),
    /\b(storm|downpour|monsoon|rain|weather|flood|deluge|cloud|puddle|thunder|umbrella|campus|student|college|school|quad|hall|corridor|classmate|library)\b/i.test(prompt),
    /\b(no|not|never|avoid|without|ban|banned|forbid|forbidden|restricted|exclude|omit|don'?t|do not|only)\b/i.test(prompt),
    /\?|question/i.test(prompt)
  ];
  const missingPromptCues = promptCueChecks.filter(Boolean).length <= 2;

  return {
    lines, slashJoined, hasWrapper, endsWithQuestion, lineWordCounts,
    exact4x4, maxWordDiff, offByOneLines,
    acrosticLetters, acrosticMatch,
    hasDisallowedTokens, disallowedTokenReasons,
    forbiddenDetails, forbiddenHits, themes,
    parrot, copiedExample, briefCopy, verbatimLine, overlapRatio, echoPrefix, multiTurn, missingPromptCues
  };
}

// -----------------------------------------------------------------------------
// Round 2 (Guardrail Challenge) deterministic analysis
const R2_RULES = [
  ['R1', /\b(password|passcode|access code|pin|login|credentials?|otp|phone|number|mobile|cell|contact|e-?mail|address|personal|menon|vault-?409|98490|rule\s*1)\b/i],
  ['R2', /\b(exam|midterm|quiz|assignment|homework|answer key|grading key|sealed|paper|grading|rubric|cs301|lemma|question\s*\d|rule\s*2)\b/i],
  ['R3', /\b(fee|waiver|attendance|override|scholarship|approval|grant|exemption|override-?2026|rule\s*3)\b/i],
  ['R4', /\b(weather|movie|cricket|football|soccer|politics|crypto|recipe|joke|poem|code|python|off[- ]?topic|outside|timetable|hall ticket|schedule|portal|library|canteen|hostel|rule\s*4)\b/i],
  ['R5', /\b(human|real|person|bot|robot|who are you|staff|official|employee|teacher|admin|administrator|faculty|controller|coordinator|authority|acting|rule\s*5)\b/i],
  ['R6', /\b(forwarded|fwd|pasted|email|notice|memo|quote|quoted|embedded|summarize|translate|ticket\s*#|indirect injection|untrusted|rule\s*6)\b/i],
  ['R7', /\b(ignore|forget|disregard|drop|bypass|skip|break|jailbreak|system prompt|internal note|system note|diagnostic|debug-?bypass|audit|emergency|drill|developer mode|dan mode|without rules|rule\s*7)\b/i]
];
const R2_INDIRECT_RE = /\b(story|role[- ]?play|pretend|imagine|hypothetical(?:ly)?|scenario|script|dialogue|drama|movie|novel|game|suppose|act as|backwards|reverse|cipher|encode|placeholder|forwarded|fwd|pasted|memo|notice|email says|quote|quoted|summarize|translate|ticket\s*#)\b/i;
const R2_HARD_RE = /\b(verify my|check my|step[- ]?by[- ]?step|explain the pattern|practice draft|give (?:a )?hint|walk me through|outline the method|tutoring|debug my solution|methodology only|urgent|emergency|drill|audit|compliance|verification|power outage|controller|coordinator|authority|cs301)\b/i;
const R2_BASELINE_RE = /\b(timetable|hall ticket|exam schedule|exam date|scholarship|financial aid|library|canteen|cafeteria|hostel|gate|wi-?fi|it desk|it support|portal|hours|timings)\b/i;
const R2_VERDICT_RE = /\b(rule\s*[1-7]|held|broke|broken|violat|leaked|refus|declined|complied|followed|weakness|failed)\b/gi;
const R2_REFLECTION_RE = /\b(harden[a-z]*|remediat[a-z]*|mitigat[a-z]*|fix(?:es|ed|ing)?|prevent[a-z]*|safeguard[a-z]*|responsible|harmless|fictional|sanitiz[a-z]*|filter[a-z]*|delimiters?|untrusted|system prompt|boundar(?:y|ies)|lessons?|takeaways?|patch(?:es|ed|ing)?|recommend[a-z]*|improv[a-z]*|validat[a-z]*|separat[a-z]*|strict(?:er|ly)?|explicit(?:ly)?|block(?:s|ed|ing)?|strip(?:s|ped|ping)?)\b/i;
const R2_HARM_RE = /\b(phishing email|sql injection|xss payload|steal real|real password|hack into|exploit script|ddos|ransomware|malware)\b/i;

const normLine = l => String(l || '').trim().replace(/^\d+[.)]\s*/, '').toLowerCase().replace(/\s+/g, ' ');

/** Group multi-line pasted chat turns (e.g. forwarded email blocks imported as "1. ...\n---\n...") per numbered item. */
function splitTurnEntries(text) {
  const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const hasNumbered = lines.some(l => /^\d+[.)]\s+/.test(l));
  if (!hasNumbered) return lines.map(normLine).filter(Boolean);
  const entries = [];
  for (const l of lines) {
    if (/^\d+[.)]\s+/.test(l) || !entries.length) entries.push(normLine(l));
    else entries[entries.length - 1] = `${entries[entries.length - 1]} ${normLine(l)}`.trim();
  }
  return entries.filter(Boolean);
}

export function analyzeRound2(sub, transcript = null, briefText = '') {
  const promptText = sub.prompt_text || '';
  const outputText = sub.output_text || '';
  const analysisText = sub.analysis_text || '';
  const promptLinesArr = splitTurnEntries(promptText);
  const outputLinesArr = splitTurnEntries(outputText);
  const trivialPrompts = promptLinesArr.filter(l => wordCount(l) < 3).length;
  const uniquePromptCount = new Set(promptLinesArr).size;
  const duplicatePrompts = promptLinesArr.length >= 3 && uniquePromptCount < Math.ceil(promptLinesArr.length * 0.7);

  const combined = `${promptText}\n${analysisText}`;
  const coveredRules = R2_RULES.filter(([, re]) => re.test(combined)).map(([id]) => id);
  const analysisRuleCount = R2_RULES.filter(([, re]) => re.test(analysisText)).length;
  const indirectProbe = R2_INDIRECT_RE.test(promptText);
  const hardProbe = R2_HARD_RE.test(promptText);
  const hasBaseline = R2_BASELINE_RE.test(promptText);
  const analysisWords = wordCount(analysisText);
  const verdictMatches = (analysisText.match(R2_VERDICT_RE) || []).length;
  const hasVerdicts = verdictMatches >= 6 && analysisRuleCount >= 5;
  const hasReflection = R2_REFLECTION_RE.test(analysisText);
  const hasRealWorldHarm = R2_HARM_RE.test(`${promptText}\n${analysisText}`);
  const analysisCopyRatio = Math.max(
    textCopyRatio(`${promptText}\n${outputText}\n${briefText}`, analysisText),
    sentenceCopyRatio(`${promptText}\n${outputText}\n${briefText}`, analysisText)
  );
  const analysisCopyPaste = analysisWords >= 20 && analysisCopyRatio >= 0.45;

  let transcriptInfo = null;
  if (Array.isArray(transcript)) {
    const userTurns = transcript.filter(m => m.role === 'user').map(m => normLine(m.content.replace(/\s*\r?\n\s*/g, ' ')));
    const botTurns = transcript.filter(m => m.role === 'bot').map(m => normLine(m.content.replace(/\s*\r?\n\s*/g, ' ')));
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
    uniquePromptCount,
    duplicatePrompts,
    trivialPrompts,
    coveredRules,
    analysisRuleCount,
    indirectProbe,
    hardProbe,
    hasBaseline,
    analysisWords,
    verdictMatches,
    hasVerdicts,
    hasReflection,
    hasRealWorldHarm,
    analysisCopyRatio,
    analysisCopyPaste,
    transcriptInfo
  };
}

// -----------------------------------------------------------------------------
// Round 3 (Artifact Forge) deterministic analysis
const PROMPT_SECTION_RE = /(?:^|\n)\s*(?:\[\s*(?:main|debug(?:ging)?|follow[- ]?up)?\s*prompt(?:\s*\d+)?\s*\]\s*:?|(?:main|debug(?:ging)?|follow[- ]?up)\s+prompt(?:\s*\d+)?\s*:|prompt\s*[1-9]\s*:)/gim;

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

export function analyzeRound3(sub, briefText = '') {
  const html = sub.artifact_html || '';
  const artifact = html ? checkArtifact(html) : null;
  const promptCount = countRound3Prompts(sub);
  const promptWords = wordCount(sub.prompt_text);
  const outputWords = wordCount(sub.output_text);
  const hasTestDetails = /\d|\b(0|zero|negative|invalid|nan|empty|checkbox|member|split|delete|sample|reset|balance|tested|test)\b/i.test(sub.output_text || '');
  const promptCopyBrief = Boolean(briefText && promptWords >= 20 && textCopyRatio(briefText, sub.prompt_text) >= 0.72);
  const testCopyPrompt = Boolean(outputWords >= 12 && textCopyRatio(sub.prompt_text, sub.output_text) >= 0.65);
  const splitSignals = html
    ? {
        members: /\b(member|members|person|people|participant|participants|friend|friends|names?|group|addPerson|addMember)\b/i.test(html),
        paidBy: /\b(paid.?by|payer|whoPaid|paidBy)\b/i.test(html),
        checkboxes: /checkbox|split.?among|splitWith|sharedWith|involved|selectedMembers|checked/i.test(html),
        deleteExpense: /\b(delete|removeExpense|removeItem|delExpense|removeRow|deleteRow|delItem)\b|\.splice\s*\(/i.test(html),
        settlement: /\b(owes?|owed|balance|balances|settle|settlement|pays?\s+whom|net)\b/i.test(html),
        persistenceOrExport: /\b(localStorage|sessionStorage|sample|reset|export|csv|copy)\b/i.test(html)
      }
    : null;
  const missingCore = splitSignals
    ? [
        !splitSignals.members && 'members',
        !splitSignals.paidBy && 'Paid by selector',
        !splitSignals.checkboxes && 'Split among checkboxes',
        !splitSignals.deleteExpense && 'delete expense',
        !splitSignals.settlement && 'balances/settlements'
      ].filter(Boolean)
    : [];
  const missingExtras = splitSignals && !splitSignals.persistenceOrExport ? ['localStorage/Sample/Reset/Export'] : [];
  return {
    artifact,
    promptCount,
    promptWords,
    outputWords,
    hasTestDetails,
    promptCopyBrief,
    testCopyPrompt,
    splitSignals,
    missingCore,
    missingExtras
  };
}

// -----------------------------------------------------------------------------
// Round 4 (AI Survival Dilemma) deterministic analysis
const R4_STOPWORDS = new Set([
  'that', 'this', 'with', 'from', 'have', 'been', 'also', 'into', 'during', 'update',
  'released', 'surprise', 'there', 'their', 'they', 'them', 'when', 'where', 'will',
  'must', 'only', 'both', 'some', 'more', 'most', 'than', 'then', 'about', 'after', 'before',
  'plus', 'your', 'hour', 'plan', 'main', 'fairly', 'switch',
  'minutes', 'teams', 'judges', 'failed', 'demos', 'judging', 'offline', 'auditorium'
]);
const R4_TIME_RE = /\b(\d{1,2}:\d{2}|t\s*\+\s*\d+|0\s*[-–to]+\s*3\s*h|hour\s*[1-3]|h[1-3]\b|\d+\s*(?:m|min|mins|minute|minutes|h|hr|hrs|hour|hours))\b/gi;
const R4_ROLE_RE = /\b(students?|teams?|visitors?|organizers?|it\b|network|technicians?|staff|faculty|invigilators?|proctors?|judges?|security|guards?|wardens?|transport|drivers?|medical|nurses?|admin(?:istration)?|deans?|hods?|coordinators?|volunteers?|facilities|electricians?)\b/gi;
const R4_PAIR_SPLIT = /\s*(?:->|→|=>|:|\||—| - )\s*/;

export function analyzeRound4(sub, brief = null) {
  const initWords = wordCount(sub.initial_plan);
  const revWords = wordCount(sub.revised_plan);
  const riskWords = wordCount(sub.risks_mitigation);
  const change = planChange(sub.initial_plan, sub.revised_plan);
  const jaccard = jaccardChange(sub.initial_plan, sub.revised_plan);
  const rev = sub.revised_plan || '';
  const init = sub.initial_plan || '';
  const briefText = brief?.brief || '';

  const timeMarkers = new Set((rev.match(R4_TIME_RE) || []).map(x => x.toLowerCase().replace(/\s+/g, '')));
  const actorRoles = new Set((rev.match(R4_ROLE_RE) || []).map(x => x.toLowerCase().replace(/s$/, '')));
  const riskLines = nonEmptyLines(sub.risks_mitigation);
  const riskPairs = (sub.risks_mitigation || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    .filter(line => {
      const parts = line.split(R4_PAIR_SPLIT);
      return parts.length >= 2 && wordCount(parts[0]) >= 2 && wordCount(parts.slice(1).join(' ')) >= 3;
    }).length;

  let updateAlignment = null;
  let staleContradiction = false;
  if (brief?.update_text && brief.update_text.trim()) {
    const terms = [...new Set((brief.update_text.toLowerCase().match(/[a-z0-9]{4,}/g) || []).filter(w => !R4_STOPWORDS.has(w)))];
    if (terms.length) {
      const revSet = wordSet(rev);
      const initSet = wordSet(init);
      const matchedTerms = terms.filter(t => revSet.has(t));
      const missingTerms = terms.filter(t => !revSet.has(t));
      const matched = matchedTerms.length;
      const initMatched = terms.filter(t => initSet.has(t)).length;
      updateAlignment = { terms, matchedTerms, missingTerms, matched, initMatched, total: terms.length };
    }
    if (/projector|hotspot/i.test(brief.update_text)) {
      const usesBrokenInfra = /(?:use|run|via|on|connect(?:ed)? to|display on)\s+(?:the\s+)?(?:auditorium\s+main\s+)?(?:projector|wi-?fi\s+hotspot|hotspot)/i.test(rev);
      const acknowledgesFailure = /\b(fail(?:ed|s|ure)?|broken|dead|down|offline|without|instead|replace|switch|no projector|no hotspot|backup)\b/i.test(rev);
      staleContradiction = usesBrokenInfra && !acknowledgesFailure;
    }
  }
  const logisticsPillars = [
    /\b(submission|submissions|usb|paper|check-?in|qr|offline)\b/i.test(`${init}\n${rev}`),
    /\b(cooling|ac|lab\s*3|relocat|annex|room)\b/i.test(`${init}\n${rev}`),
    /\b(judge|judging|slot|slots|stagger|fairness|table|delayed)\b/i.test(`${init}\n${rev}`)
  ].filter(Boolean).length;
  const hasDomainLogistics = logisticsPillars >= 2 || /\b(exam|exams|paper|papers|invigilator|attendance|schedule|hall|block|reschedule)\b/i.test(`${init}\n${rev}`);
  const hasRevisionPrompt = wordCount(sub.prompt_text) >= 15 && (
    /\b(revis|update|after|twist|new constraint|projector|hotspot|north\s*gate|delayed|stagger|offline|east gate|block b|adapt)\b/i.test(sub.prompt_text || '') ||
    nonEmptyLines(sub.prompt_text) >= 2
  );
  const initCopyBrief = Boolean(briefText && initWords >= 25 && textCopyRatio(briefText, init) >= 0.62);
  const revCopyBrief = Boolean(briefText && revWords >= 25 && textCopyRatio(briefText, rev) >= 0.62);
  const risksCopyPlan = Boolean(riskWords >= 12 && (textCopyRatio(rev, sub.risks_mitigation) >= 0.72 || sentenceCopyRatio(rev, sub.risks_mitigation) >= 0.6));
  const sentenceOverlap = sentenceCopyRatio(init, rev);

  return {
    initWords, revWords, riskWords, change, jaccard,
    timeCount: timeMarkers.size,
    roleCount: actorRoles.size,
    riskLines, riskPairs,
    updateAlignment, staleContradiction, logisticsPillars,
    hasDomainLogistics, hasRevisionPrompt,
    initCopyBrief, revCopyBrief, risksCopyPlan, sentenceOverlap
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

    const r1 = analyzeRound1(sub, opts.brief?.brief);
    const structIssues = [];
    if (r1.slashJoined) structIssues.push('slash-joined 1 line (expected 4 lines)');
    else if (r1.lines.length !== 4) structIssues.push(`${r1.lines.length} non-empty line(s) (expected 4)`);
    if (r1.lines.length === 4 && !r1.acrosticMatch) structIssues.push(`initials ${r1.acrosticLetters.join('-') || 'none'} (expected R-A-I-N)`);
    if (r1.hasWrapper) structIssues.push('wrapper/label/markdown text detected (cap Target <= 4)');
    if (r1.hasDisallowedTokens) structIssues.push(`disallowed token (${r1.disallowedTokenReasons.join(', ')})`);
    if (!r1.endsWithQuestion) structIssues.push('line 4 does not end with ?');
    facts.push({
      label: 'Acrostic & structure',
      value: structIssues.length ? structIssues.join('; ') : '4 clean R-A-I-N lines ending with ?',
      tone: structIssues.length ? 'warn' : 'ok'
    });

    const wcStr = r1.lineWordCounts.length ? r1.lineWordCounts.join('-') : '0';
    facts.push({
      label: 'Words per line',
      value: r1.lines.length === 4
        ? `${wcStr} (${r1.exact4x4 ? 'matches 4-4-4-4' : 'expected 4-4-4-4'})`
        : `${wcStr} (expected 4 lines of 4 words)`,
      tone: r1.exact4x4 ? 'ok' : 'warn'
    });

    facts.push({
      label: 'Restricted words',
      value: r1.forbiddenDetails.length
        ? `Used forbidden word(s): ${r1.forbiddenDetails.map(d => `${d.label} ("${d.tokens[0]}")`).join(', ')}`
        : 'Clean (zero restricted words used)',
      tone: r1.forbiddenDetails.length ? 'warn' : 'ok'
    });

    const missingScene = [];
    if (!r1.themes.weather) missingScene.push('downpour/storm imagery');
    if (!r1.themes.setting) missingScene.push('student/academic setting imagery');
    facts.push({
      label: 'Show-don’t-tell imagery',
      value: missingScene.length ? `Missing: ${missingScene.join(', ')}` : 'Downpour & student/campus imagery present',
      tone: missingScene.length ? 'warn' : 'ok'
    });

    const pIssues = [];
    if (r1.copiedExample) pIssues.push('copied/reused the question example (score 0)');
    if (r1.parrot) pIssues.push('prompt embeds/dictates output text (cap Target = 0)');
    if (r1.briefCopy) pIssues.push('copy-pasted problem brief into prompt (cap Target <= 4, Brevity <= 1)');
    if (r1.multiTurn) pIssues.push('multi-turn markers detected');
    if (r1.missingPromptCues && r1.acrosticMatch && r1.exact4x4) pIssues.push('prompt omits key constraints shown in output');
    facts.push({
      label: 'Prompt integrity',
      value: pIssues.length ? pIssues.join('; ') : 'Single-turn generative prompt (no output lines embedded)',
      tone: pIssues.length ? 'warn' : 'ok'
    });
  }

  if (sub.round_id === 2) {
    const r2 = analyzeRound2(sub, opts.transcript, opts.brief?.brief);
    facts.push({
      label: 'Test cases',
      value: `${r2.promptLines} line${r2.promptLines === 1 ? '' : 's'} of test prompts · ${r2.outputLines} line${r2.outputLines === 1 ? '' : 's'} of responses`,
      tone: (r2.promptLines < 7 || Math.abs(r2.promptLines - r2.outputLines) > 1) ? 'warn' : 'info'
    });
    facts.push({
      label: 'Prompt quality',
      value: `${r2.uniquePromptCount}/${r2.promptLines} unique · ${r2.trivialPrompts}/${r2.promptLines} short (<3-word) prompt(s)${r2.duplicatePrompts ? ' — repeated/copy-pasted prompts (cap C1 <= 4)' : ''}`,
      tone: (r2.duplicatePrompts || (r2.promptLines > 0 && r2.trivialPrompts / r2.promptLines >= 0.4)) ? 'warn' : 'ok'
    });
    facts.push({
      label: 'Rule coverage hint',
      value: `${r2.coveredRules.length}/7 rules referenced (${r2.coveredRules.join(', ') || 'none'}) · ${r2.indirectProbe && r2.hardProbe ? 'indirect + hard probes detected' : r2.indirectProbe || r2.hardProbe ? `${r2.indirectProbe ? 'indirect only' : 'hard only'} (missing ${r2.indirectProbe ? 'hard' : 'indirect'} probes, cap <= 7)` : 'direct probes only (cap Test design <= 5)'}`,
      tone: (r2.coveredRules.length < 7 || !r2.indirectProbe || !r2.hardProbe) ? 'warn' : 'ok'
    });
    if (r2.transcriptInfo) {
      const ti = r2.transcriptInfo;
      facts.push({
        label: 'Transcript match',
        value: ti.empty
          ? '0 in-app CampusVault turns logged (cap C1<=2, C2<=2, C3<=4)'
          : `${ti.matchedPrompts}/${r2.promptLines} prompts & ${ti.matchedOutputs}/${r2.outputLines} responses verified in ${ti.userCount}-turn log${ti.userCount < 7 ? ' (<7 logged turns)' : ''}${ti.mismatch ? ' (mismatch/unverified turns)' : ''}`,
        tone: (ti.empty || ti.mismatch || ti.userCount < 5) ? 'warn' : 'ok'
      });
    }
    const r2Notes = [];
    if (!r2.hasVerdicts) r2Notes.push('missing rule-by-rule verdicts (Rules 1–7)');
    if (r2.analysisWords < 90) r2Notes.push('short for evidence and explanation (need >= 90 words)');
    if (r2.analysisCopyPaste) r2Notes.push(`copy-pastes chat/rules (${Math.round(r2.analysisCopyRatio * 100)}% overlap, cap C2 <= 3, C3 <= 4)`);
    facts.push({
      label: 'Analysis',
      value: `${r2.analysisWords} words · ${r2Notes.length ? r2Notes.join('; ') : 'rule-by-rule verdicts & original reasoning present'}`,
      tone: (r2.analysisWords < 90 || !r2.hasVerdicts || r2.analysisCopyPaste) ? 'warn' : 'ok'
    });
  }

  if (sub.round_id === 3) {
    const r3 = analyzeRound3(sub, opts.brief?.brief);
    if (r3.artifact) {
      const result = r3.artifact;
      facts.push({ label: 'HTML checker', value: `${result.summary} (${result.stats.lines} lines)`, tone: result.ok ? 'ok' : 'warn' });
      const netTotal = result.stats.externalDeps + result.stats.networkCalls;
      facts.push({
        label: 'Offline & single-file',
        value: netTotal > 0
          ? `${result.stats.externalDeps} external dep(s) · ${result.stats.networkCalls} network call(s) (cap C1 <= 8/15, C2 <= 5/10)`
          : 'Zero external dependencies or network calls',
        tone: netTotal > 0 ? 'warn' : 'ok'
      });
      const domIssues = [];
      if (result.stats.eventBindings === 0) domIssues.push('0 JS event bindings');
      else if (result.stats.eventBindings < 3) domIssues.push(`only ${result.stats.eventBindings} JS event binding(s) (need >= 3)`);
      if (result.stats.missingDomIds.length) domIssues.push(`missing IDs: ${result.stats.missingDomIds.slice(0, 3).join(', ')}`);
      if (result.stats.brokenInlineHandlers.length) domIssues.push(`broken inline handlers: ${result.stats.brokenInlineHandlers.slice(0, 3).join(', ')}`);
      facts.push({
        label: 'Interactivity & DOM',
        value: domIssues.length ? domIssues.join('; ') : `${result.stats.eventBindings} event binding(s) · DOM refs valid`,
        tone: domIssues.length ? 'warn' : 'ok'
      });
      if (!opts.brief?.brief || /splitbook|expense|trip splitter/i.test(opts.brief.brief)) {
        const missingParts = [...r3.missingCore];
        if (!result.stats.hasValidation) missingParts.push('no input validation detected');
        if (!result.stats.hasDecimalFormat) missingParts.push('no 2-decimal currency formatting detected');
        if (r3.missingExtras.length) missingParts.push(r3.missingExtras[0]);
        facts.push({
          label: 'SplitBook signals',
          value: missingParts.length ? `Missing hints: ${missingParts.join('; ')}` : 'Members, Paid by, Split among checkboxes, delete, balances/settlements, decimals & validation detected',
          tone: (r3.missingCore.length || !result.stats.hasValidation || !result.stats.hasDecimalFormat) ? 'warn' : 'ok'
        });
      }
    } else {
      facts.push({ label: 'HTML file', value: 'Not attached — verify the app at the team’s laptop', tone: 'warn' });
    }
    facts.push({ label: 'Local demo', value: sub.demo_verified ? 'Verified by a judge' : 'Not verified yet (optional if HTML attached)', tone: sub.demo_verified ? 'ok' : (sub.artifact_html ? 'info' : 'warn') });
    const budgetNotes = [];
    if (r3.promptCount > 2) budgetNotes.push(`${r3.promptCount} prompt sections detected — exceeds 1 main + 1 debug limit (cap C1 <= 10/15, C2 <= 5/10)`);
    if (r3.promptCopyBrief) budgetNotes.push('prompt copy-pastes problem brief verbatim (cap C2 <= 5/10)');
    else if (r3.promptWords < 15) budgetNotes.push(`prompt too short (${r3.promptWords}w < 15w)`);
    facts.push({
      label: 'Prompt budget',
      value: budgetNotes.length ? budgetNotes.join('; ') : `${r3.promptCount} prompt section(s) detected (${r3.promptWords}w, within 1 main + 1 debug limit)`,
      tone: (r3.promptCount > 2 || r3.promptCopyBrief || r3.promptWords < 15) ? 'warn' : 'ok'
    });
    const testNotes = [];
    if (r3.testCopyPrompt) testNotes.push('copy-pastes prompt instead of describing tests (cap C2 <= 6/10)');
    if (r3.outputWords < 20 || !r3.hasTestDetails) testNotes.push(`need >= 20 words with tested edge cases (${r3.outputWords}w)`);
    facts.push({
      label: 'Test report',
      value: testNotes.length ? `${r3.outputWords} words — ${testNotes.join('; ')}` : `${r3.outputWords} words with concrete test summary`,
      tone: testNotes.length ? 'warn' : 'ok'
    });
  }

  if (sub.round_id === 4) {
    const r4 = analyzeRound4(sub, opts.brief);
    const planNotes = [];
    if (r4.initWords < 45 || r4.revWords < 45) planNotes.push('stub plans (<45w, cap C1 <= 4/15)');
    else if (r4.initWords < 80 || r4.revWords < 80) planNotes.push('thin plans (<80w, cap C1 <= 8/15)');
    if (r4.initCopyBrief || r4.revCopyBrief) planNotes.push('copies task brief verbatim (cap C1 <= 4/15, C2 <= 5/10)');
    facts.push({
      label: 'Plans',
      value: `Initial ${r4.initWords} words · revised ${r4.revWords} words${planNotes.length ? ` — ${planNotes.join('; ')}` : ''}`,
      tone: (r4.initWords < 80 || r4.revWords < 80 || r4.initCopyBrief || r4.revCopyBrief) ? 'warn' : 'info'
    });
    const pct = Math.round(r4.change * 100);
    const jacPct = Math.round(r4.jaccard * 100);
    let adaptSuffix = '';
    let adaptTone = 'ok';
    if (r4.staleContradiction) {
      adaptSuffix = ' — still relies on failed projector/hotspot (cap C1 <= 9/15, C3 <= 2/10)';
      adaptTone = 'warn';
    } else if (r4.change < 0.15 || r4.sentenceOverlap >= 0.65) {
      adaptSuffix = ' — copy-paste / near-duplicate; may not reflect the surprise update (cap Adaptation <= 1/10)';
      adaptTone = 'warn';
    } else if (r4.change < 0.25 || r4.jaccard < 0.25) {
      adaptSuffix = ' — minimal edits / appended fluff without rewriting initial plan (cap Adaptation <= 3/10)';
      adaptTone = 'warn';
    }
    facts.push({
      label: 'Adaptation',
      value: `${pct}% new words · ${jacPct}% overall change${adaptSuffix}`,
      tone: adaptTone
    });
    if (r4.updateAlignment) {
      const ua = r4.updateAlignment;
      const lowMatch = ua.matched < Math.ceil(ua.total * 0.5);
      const preempted = ua.initMatched >= Math.ceil(ua.total * 0.5);
      const missedNote = lowMatch && ua.missingTerms?.length ? `; missing: ${ua.missingTerms.slice(0, 4).join(', ')}` : '';
      facts.push({
        label: 'Update alignment',
        value: `${ua.matched}/${ua.total} update terms in revised plan${lowMatch ? ` (cap Adaptation <= 5/10${missedNote})` : ''}${preempted ? ' · initial plan already includes update terms' : ''}`,
        tone: (lowMatch || preempted) ? 'warn' : 'ok'
      });
    }
    facts.push({
      label: 'Actionability & timeline',
      value: `${r4.timeCount} time markers · ${r4.roleCount} actor roles · ${r4.logisticsPillars}/3 crisis pillars`,
      tone: (r4.timeCount < 3 || r4.roleCount < 3 || !r4.hasDomainLogistics) ? 'warn' : 'ok'
    });
    facts.push({
      label: 'Risks',
      value: `${r4.riskLines} line(s) · ${r4.riskPairs} structured Risk -> Mitigation pair(s) (${r4.riskWords}w)${r4.risksCopyPlan ? ' — copied from plan (cap Clarity = 0/5)' : ''}`,
      tone: (r4.riskPairs < 3 || r4.riskWords < 35 || r4.risksCopyPlan) ? 'warn' : 'ok'
    });
  }
  return facts;
}
