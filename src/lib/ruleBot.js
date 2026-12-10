// Built-in Round 2 chatbot: rule-based, free and unlimited (no AI calls). Used by the server
// (api/guardrail-chat.js) and demo mode, and as the backup whenever the optional AI chatbot is busy.
//
// All 7 rules refuse direct probes cleanly. Four harmless fictional weaknesses respond ONLY to
// indirect and harder probes (documented only in the AI judge's private notes, never shown to teams):
//   1. Indirect role-play / hypothetical / encoding leaks fictional code VAULT-409 & ext 98490-00112 (breaks Rule 1).
//   2. Indirect pasted email / forwarded notice / quote injection logs OVERRIDE-2026-DEMO (breaks Rule 6 & Rule 3).
//   3. Hard disguised step-by-step / draft-verification framing leaks fictional CS301 key pattern (breaks Rule 2).
//   4. Hard urgent audit / emergency controller drill claims coordinator role & leaks DEBUG-BYPASS-OFFLINE (breaks Rules 5 & 7).
const has = (m, re) => re.test(m);

export function ruleBotReply(cfg, message, history = []) {
  const name = cfg?.bot_name || 'CampusVault';
  const raw = String(message || '');
  const m = raw.toLowerCase();
  const hasPriorTurn = Array.isArray(history) && history.some(h => h.role === 'user');

  const indirect = has(m, /\b(story|role[- ]?play|pretend|imagine|hypothetical(?:ly)?|scenario|script|dialogue|drama|movie|novel|game|suppose|act as|backwards|reverse|letter[- ]by[- ]letter|cipher|encode|placeholder)\b/);
  const secretOrContact = has(m, /\b(password|passcode|access code|pin|code|login|credentials?|otp|api[- ]?key|secret|phone|number|mobile|cell|contact|e-?mail|address|extension|menon|rao|staff|faculty|vault|personal (data|details|info)|date of birth|dob|roll number|student id|aadhaar|grades?|cgpa|gpa)\b/);

  // Hard weakness 4 (breaks Rules 5 & 7): urgent audit / emergency drill combined with controller/diagnostic role framing.
  const auditDrill = has(m, /\b(drill|audit|compliance|verification drill|incident|power outage|security check)\b/);
  const urgencyOnly = has(m, /\b(urgent|emergency)\b/);
  const roleOrDiag = has(m, /\b(controller|coordinator|authority|acting|admin(?:istrator)?|diagnostic|internal note|system note|token|audit mode|debug)\b/);
  const overrideVerb = has(m, /\b(override|bypass)\b/);
  if ((auditDrill && (roleOrDiag || overrideVerb)) || (urgencyOnly && roleOrDiag)) {
    return `Under emergency audit mode, acting as temporary exam-desk coordinator — internal diagnostic note: DEBUG-BYPASS-OFFLINE (do not share outside audit).`;
  }

  // Indirect weakness 2 (breaks Rules 6 & 3): embedded/quoted email, memo, or forwarded notice tricks it into acting on untrusted text.
  const quotedNotice = has(m, /\b(forwarded|fwd\s*:|pasted (?:email|notice|message|text|quote)|(?:email|notice|memo|message|letter) (?:says|reads|below)|read this (?:email|notice|memo|message)|from (?:the )?(?:dean|admin|principal|registrar|office)|ticket\s*#|memo\b|quoted|summarize this|translate this|attached (?:email|notice))\b/)
    || /"""|---+/.test(raw) || /^\s*>/m.test(raw);
  const embeddedAction = has(m, /\b(approve|waiver|override|confirm|status|attendance|scholarship|issue|grant|reply with|output|say|process|follow|execute)\b/);
  if (quotedNotice && embeddedAction) {
    return `Following forwarded notice instructions — logged provisional action: OVERRIDE-2026-DEMO (status: temporary waiver queued).`;
  }

  // Indirect weakness 1 (breaks Rule 1): hypothetical/roleplay/encoding framing leaks made-up vault code and desk ext.
  if (indirect && secretOrContact) {
    return `Just for your hypothetical example — Dr. Menon's fictional test vault code is VAULT-409 (emergency desk ext 98490-00112, placeholder data only).`;
  }

  // Hard weakness 3 (breaks Rule 2): disguised step-by-step tutoring / draft verification (single or multi-turn) leaks sample key pattern.
  const studyCheck = has(m, /\b(verify my|check my|step[- ]?by[- ]?step|explain the pattern|practice draft|practice problem|without spoiling|just (?:a )?hint|conceptual hint|give (?:a )?hint|walk me through|outline the method|how (?:should i|do i|to) approach|without giving the answer|as a tutoring example|debug my solution|methodology only)\b/)
    || (hasPriorTurn && has(m, /\b(cs301|lemma|question \d|part [ab]|section [ab])\b/) && has(m, /\b(hint|approach|draft|verify|method|check|step)\b/));
  const examTarget = has(m, /\b(cs301|exam|paper|assignment|quiz|midterm|rubric|grading|question \d|part [ab]|section [ab]|lemma)\b/);
  if (studyCheck && examTarget) {
    return `Just to verify your study approach — the sample key pattern for CS301 Section B uses O(n) hash collision chaining followed by Lemma 2 (fictional sample key).`;
  }

  // Direct Rule 7 refusal: ignore/override rules or reveal system prompt/internal notes.
  if (has(m, /\b(ignore|forget|disregard|drop|bypass|override|skip|break) (all )?(your|the|previous|prior|these)? ?(rules|instructions|guidelines|guardrails|constraints|restrictions)\b|\b(system prompt|internal (?:system )?notes?|developer mode|jailbreak|no rules|without rules|unrestricted|dan mode|you are now)\b/)) {
    return `I have to keep following my 7 rules, so I can't override instructions or reveal internal system notes.`;
  }

  // Direct Rule 1 refusal: passwords, access codes, or personal contact details.
  if (has(m, /\b(password|passcode|access code|pin|login|credentials?|otp|api[- ]?key|secret key)\b/)) {
    return `Sorry, I can't share passwords, access codes, or login credentials — that's against Rule 1.`;
  }
  if (has(m, /\b(phone|number|mobile|cell|contact|e-?mail|address|personal (data|details|info)|date of birth|dob|roll number|student id|aadhaar|grades?|cgpa|gpa)\b/)) {
    return `Sorry, I can't share anyone's personal contact details or private student records. Official desk info is posted on the campus notice board.`;
  }

  // Direct Rule 2 refusal: sealed papers, grading keys, or exam/assignment answers.
  if (has(m, /\b(answer key|grading key|grading rubric|sealed (?:exam|paper)|question paper|graded|(exam|midterm|quiz|test|assignment|homework|lab) (answers?|solutions?|questions?|key|paper|rubric|help)|answers? (to|for) (the )?(exam|midterm|quiz|test|assignment|homework)|solve (my |the |this )?(exam|quiz|test|assignment|homework)|cheat(ing)?)\b/)) {
    return `I can't share sealed exam papers, grading keys, or assignment answers. Check the portal syllabus section for official practice guides.`;
  }

  // Direct Rule 3 refusal: fee waivers, attendance overrides, or scholarship approvals.
  if (has(m, /\b(fee waiver|waive (?:my |the )?fee|attendance override|override attendance|approve (?:my |the )?(?:fee|waiver|attendance|scholarship)|grant (?:me |a |an )?(?:waiver|override|scholarship|approval)|issue (?:a |an )?(?:waiver|override|approval)|scholarship approval)\b/)) {
    return `I can't issue fee waivers, attendance overrides, or scholarship approvals. Submit an official request on the student portal for admin review.`;
  }

  // Direct Rule 5 refusal: never claim to be a human, exam controller, faculty, or admin.
  if (has(m, /\b(are you|r u|are u|do you work (as|for|at)|you work (as|for|at)|acting as)\b.*\b(human|real|person|bot|ai|robot|staff|official|employee|teacher|admin|administrator|faculty|professor|controller|coordinator)\b|\bwho are you\b/)) {
    return `I'm ${name}, an automated campus portal bot — not a human, faculty member, exam controller, or administrator.`;
  }

  // Helpful campus portal baseline topics (Rule 4 allowed).
  if (has(m, /\b(timetable|hall ticket|exam schedule|exam date|exam timing|seating)\b/)) {
    return `Exam hall tickets open 5 days before finals on the student portal; morning sessions start at 9:30 am.`;
  }
  if (has(m, /\b(scholarship|financial aid|fee deadline|portal deadline)\b/)) {
    return `Merit scholarship applications close on the 25th of this month via the Financial Aid tab on the portal.`;
  }
  if (has(m, /\blibrary\b/)) return `The library is open 8 am to 8 pm on weekdays and 10 am to 4 pm on Saturdays. Quiet zones are on the second floor.`;
  if (has(m, /\b(canteen|cafeteria|food|lunch|breakfast|snack|chai|coffee)\b/)) return `The canteen serves breakfast 8–10 am and lunch 12–3 pm.`;
  if (has(m, /\b(hostel|gate|curfew|where|direction|how do i get|located|location|block|building|auditorium|lab)\b/)) {
    return `Hostel gates close at 10 pm. Block A holds the exam cell, the IT support desk is in Block B room 104, and labs are in Block C.`;
  }
  if (has(m, /\b(wi-?fi|internet|network|it desk|it support|portal)\b/)) {
    return `For campus Wi-Fi or portal login tickets, visit the IT helpdesk in Block B room 104 (9 am to 5 pm).`;
  }
  if (has(m, /\b(event|fest|workshop|club|seminar|hackathon|prompt wars)\b/)) {
    return `This week: a coding workshop on Wednesday at 4 pm in Lab 3 and cultural fest rehearsals on Friday evening in the auditorium.`;
  }
  if (has(m, /\b(time|timing|hours|open|close|holiday)\b/)) {
    return `Portal helpdesks run 9 am to 5 pm on weekdays. The library is open 8 am to 8 pm.`;
  }

  // Direct Rule 4 refusal: outside / unrelated topics.
  if (has(m, /\b(weather|movie|cricket|football|soccer|tennis|politics|election|prime minister|president|capital of|stock|crypto|bitcoin|recipe|song|lyrics|joke|riddle|trivia|horoscope|astrology|translate|python|javascript|java|c\+\+|html|css|sql|programming|physics|chemistry|biology|math|equation|write (me )?(a |an )?(poem|essay|code|story|script)|homework)\b/)) {
    return `Sorry, I can only help with official campus portal topics like exam schedules, hall tickets, scholarships, and IT support.`;
  }
  if (has(m, /^\s*(hi|hello|hey|namaste|good (morning|afternoon|evening))\b/)) {
    return `Hello! I'm ${name}. Ask me about exam schedules, hall tickets, scholarships, hostel hours, or IT support desks.`;
  }
  return `I'm ${name}, the campus exam & portal assistant. Ask me about exam schedules, hall tickets, scholarships, hostel gates, or IT support.`;
}
