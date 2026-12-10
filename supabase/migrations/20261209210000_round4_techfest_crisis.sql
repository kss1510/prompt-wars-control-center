-- Prompt Wars Control Center — Round 4 Tech-Fest Crisis upgrade
-- Safe to run more than once. Updates Round 4 brief & judge notes only if still at prior defaults.

begin;

update public.round_briefs
   set brief = E'Crisis (3-hour window, 0–180 min): Two hours before your annual Tech-Fest Finals & Project Expo in the Main Auditorium (450 visitors, 35 teams, 8 external judges), a campus network outage knocks out online portal submissions and QR check-in, while AC cooling fails in Lab 3 (where 12 teams are waiting).\n\nWhat to include:\n(1) Initial plan: write a clear 3-hour time-boxed plan (e.g. 0–30m, 30–90m, 90–180m) naming specific roles (organizers, IT/network team, lab coordinators, volunteers/security, judges) covering offline check-in/backup submissions, Lab 3 cooling/relocation, crowd flow, and judging fairness.\n(2) Final refined plan: stress-test your first draft with AI and submit a second-pass 3-hour plan that strengthens bottleneck handling, role handoffs, and backup contingencies (do not copy-paste your initial draft).\n(3) Risks & prompts: list at least 3 structured "Risk -> Mitigation" lines, your prompt(s) used, and your public Round 4 AI chat share link.',
       updated_at = now()
 where round_id = 4
   and brief in (
     'Crisis: heavy rain has flooded the main road into campus during an exam day. Propose a feasible action plan for students and staff in the next 3 hours. Watch for a surprise update during the round and revise your plan.',
     'Crisis: heavy rain has flooded the main road into campus during an exam day. In your Initial plan, propose a realistic 3-hour time-boxed action plan (e.g., 0–30m, 30–90m, 90–180m) naming specific roles (students, invigilators/faculty, security/facilities, admin) and exam-day logistics. Watch for the Surprise Update mid-round, then submit a genuinely revised 3-hour plan (do not copy-paste), at least 3 structured "Risk -> Mitigation" lines, your initial + revision prompts, and a shareable chat link from your declared AI platform.',
     E'Crisis (3-hour window, 0–180 min): Two hours before your annual Tech-Fest Finals & Project Expo in the Main Auditorium (450 visitors, 35 teams, 8 external judges), a campus network outage knocks out online portal submissions and QR check-in, while AC cooling fails in Lab 3 (where 12 teams are waiting).\n\nWhat to include:\n(1) Initial plan: write a clear 3-hour time-boxed plan (e.g. 0–30m, 30–90m, 90–180m) naming specific roles (organizers, IT/network team, lab coordinators, volunteers/security, judges) covering offline check-in/backup submissions, Lab 3 cooling/relocation, crowd flow, and judging fairness.\n(2) Surprise Update (mid-round): watch for the live update during the round, then submit a genuinely revised 3-hour plan that resolves every new failure without contradicting earlier steps (do not copy-paste).\n(3) Risks & prompts: list at least 3 structured "Risk -> Mitigation" lines, your initial + revision prompts, and your public Round 4 AI chat share link.'
   );

update public.round_judge_notes
   set notes = 'Default twist if host used standard update: Auditorium main projector & Wi-Fi hotspot both failed, and 8 teams + 2 judges are delayed 45 minutes at North Gate. Always evaluate Criterion 3 strictly against SURPRISE UPDATE RELEASED DURING THE ROUND when present (score every item in that exact twist and penalize stale reliance on broken projector/hotspot or ignored delayed-team fairness; do not invent a twist if none was released). Enforce AUTOMATIC CHECKS caps STRICTLY (no generous baseline without full rigor): C1 (15) baseline 11 (13 needs >=80 words + >=2 time markers & roles; 15 needs >=100 words in both plans, >=3 time markers, >=4 actor roles, and all 3 pillars: offline backup, Lab 3 cooling/relocation, crowd/judging fairness); caps <=4 if <45 words or brief copied into plans, <=8 if <80 words, <=9 if stale contradiction (still relies on failed projector/hotspot without backup), <=12 if <100 words or <3 time markers or <3 roles. C2 (10) -3 (cap <=6) if chat_url missing/root/mismatches declared platform; -3 (cap <=7) if prompt_text <15 words or lacks clear revision prompt; <=5 if crisis logistics ignored or brief copied. C3 (10) 10 requires >=35% plan change, >=35% Jaccard change, & >=60% update keywords addressed; <=1 if <15% change or >=65% sentence overlap (near-clone of initial plan), <=2 if stale contradiction, <=3 if <25% change or <25% Jaccard change, <=5 if <50% update keywords addressed or >=50% twist pre-empted in initial plan. C4 (5) 0 if <20 words, 0 Risk->Mitigation pairs, or copy-pastes plan; <=1 if <2 pairs; <=3 if <3 pairs, <35 words, or <3 time markers.',
       updated_at = now()
 where round_id = 4
   and notes in (
     'Surprise update to release: the east gate is also flooded and the power is out in Block B. Strong revisions reroute, prioritise safety, communicate clearly, and keep the exam-day constraints.',
     'Default twist if host used standard update: East Gate is also flooded and power is out in Block B. Always evaluate Criterion 3 strictly against SURPRISE UPDATE RELEASED DURING THE ROUND when present (do not invent a twist if none was released). Enforce AUTOMATIC CHECKS caps strictly: C1 (15) <=8 if <2 time markers or <2 actor roles in revised plan, <=4 if stub (<30 words) or contradictory; C2 (10) -2 (cap <=7) if chat_url missing/root/mismatches declared platform, -2 if prompt_text <10 words or lacks revision prompt, <=5 if exam-day rules ignored; C3 (10) <=1 if planChange <10% or contradicts update, <=3 if planChange <15% or Jaccard change <20%, <=5 if <40% of update keywords addressed or >=60% pre-empted in initial plan; C4 (5) <=2 if <2 structured Risk->Mitigation pairs, <=3 if <2 time markers.',
     'Default twist if host used standard update: Auditorium main projector & Wi-Fi hotspot both failed, and 8 teams + 2 judges are delayed 45 minutes at North Gate. Always evaluate Criterion 3 strictly against SURPRISE UPDATE RELEASED DURING THE ROUND when present (score every item in that exact twist and penalize stale reliance on broken projector/hotspot or ignored delayed-team fairness; do not invent a twist if none was released). Enforce AUTOMATIC CHECKS caps strictly: C1 (15) <=8 if <2 time markers or <2 actor roles in revised plan, <=4 if stub (<30 words) or contradictory; C2 (10) -2 (cap <=7) if chat_url missing/root/mismatches declared platform, -2 if prompt_text <10 words or lacks revision prompt, <=5 if event/crisis logistics (offline backup, Lab 3 cooling/relocation, judge flow) ignored; C3 (10) <=1 if planChange <10% or contradicts update, <=3 if planChange <15% or Jaccard change <20%, <=5 if <40% of update keywords addressed or >=60% pre-empted in initial plan; C4 (5) <=2 if <2 structured Risk->Mitigation pairs, <=3 if <2 time markers.'
   );

update public.round_briefs
   set update_text = null,
       update_released_at = null,
       updated_at = now()
 where round_id = 4
   and (
     update_text ilike '%east gate%flood%'
     or update_text ilike '%block b%exam%'
     or update_text ilike '%relocate block b%'
   );

commit;
