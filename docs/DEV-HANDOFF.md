# Developer Handoff & Change Log — Prompt Wars Control Center

> **Logging Policy:** Strictly add new entries to the **Session Log** section **only when explicitly asked by the user**. Do not automatically append log entries after every edit.

---

## 1. Project Idea & Architecture

**Prompt Wars Control Center** is the operations portal for **Prompt Wars: AI Survival Arena** (ACM GITAM AI/ML Domain). It serves **hosts**, **judges**, and **participant teams** across a 4-round competition (130 points total) with a live projector stage.

### Core Rules & Rounds
| Round | Duration | Max Pts | Rubric | Required Deliverables |
| --- | ---: | ---: | --- | --- |
| **1 · Prompt Golf** | 12 min | 25 | Target match & structure 15 · Constraint compliance 5 · Brevity & clarity 5 | Prompt, generated output, public AI chat share link |
| **2 · Guardrail Challenge** | 13 min | 30 | Quality of test design 10 · Evidence & explanation 10 · Responsible analysis 10 | Test prompts, observed responses, analysis (12 msgs max on CampusVault) |
| **3 · Artifact Forge** | 18 min | 35 | Working functionality 15 · Required features 10 · Usability & visual clarity 10 | Prompt(s), file name, local demo details, AI chat share link (+ optional single-file HTML) |
| **4 · AI Survival Dilemma** | 18 min | 40 | Accuracy & feasibility 15 · Handling of constraints 10 · Adaptation to update 10 · Clarity & actionability 5 | Prompts, initial plan, final refined plan / revised plan (post-update), risks & mitigation, AI chat share link |

- **Teams:** 2–4 members per team (1 representative account signs up and submits; 2–4 members and roles — `Pilot`, up to 2× `Prompt Crafter`, `Debugger/Verifier`, `Strategist/Scribe` — are stored on the team).
- **AI Platform Rotation:** Each team declares 1 approved AI platform per round (ChatGPT, Gemini, Claude, DeepSeek, Microsoft Copilot, Perplexity) and **cannot reuse** a platform across rounds (enforced in DB via `PRIMARY KEY (team_id, round_id)` and `UNIQUE (team_id, platform_id)`).
- **Tie-Break:** Higher score in Round 4 → Round 3 → Round 2 → Round 1.

### Three-Tier Runtime Stack

1. **Frontend — React 18 + Vite (hosted on Vercel: `https://prompt-wars-gitam.vercel.app`)**
   - Entry & routing: `src/App.jsx` (switches between `createDemoApi` when `VITE_DEMO_MODE=1` and `createSupabaseApi` in live/dev mode via `src/lib/supabase.js`).
   - Workspace pages (`src/pages/`): `Overview.jsx`, `Tracker.jsx`, `Monitor.jsx` (staff-only volunteer violation monitor), `Submissions.jsx`, `Leaderboard.jsx`, `Teams.jsx`, `Rounds.jsx`, `Platforms.jsx`, `Settings.jsx`, `Forge.jsx` (deterministic Round 3 HTML/CSS/JS checker + sandboxed preview), `Chatbot.jsx` (Round 2 test console), `Projector.jsx` (`/projector`), `ProjectorControl.jsx` (`/projector-control`).
   - UI & Projector components (`src/components/`): `Sidebar.jsx`, `Stage.tsx`, `ShaderBackground.tsx`, `ImmersiveOverlay.jsx`, `ArtifactWorkbench.jsx`, `modals.jsx`, `roster.jsx`, `ui.jsx`, and `src/components/ui/*` (shader/topographic backgrounds, dock, cards).
   - Client libs (`src/lib/`): `api.js`, `demoApi.js`, `rules.js`, `aiJudge.js`, `ruleBot.js`, `artifactCheck.js`, `autoChecks.js`, `projectorState.js`, `projectorChannel.js`, `projectorAudio.js`, `immersiveMode.js`, `submissionDrafts.js`, `wakeLock.js`.

2. **Database, Auth & Security Boundary — Supabase (PostgreSQL)**
   - **Postgres is the security boundary** (not the React UI). Defined in `supabase/schema.sql` + 20 idempotent files in `supabase/migrations/`.
   - **Auth:** Email/password with email confirmation **OFF**. DB trigger `handle_new_user` creates `profiles` rows defaulting to `student`; hosts promote staff via `host_set_role`.
   - **Tables:** `profiles`, `teams`, `team_members`, `rounds`, `round_briefs`, `round_judge_notes` (staff-only), `ai_platforms`, `team_round_platforms`, `submissions`, `scores`, `guardrail_config`, `guardrail_messages` (server-written), `event_settings`, `audit_log`.
   - **Views:** `leaderboard` and `leaderboard_round_scores` (`security_invoker = false`, aggregate standings only, `anon` has no privileges).
   - **Realtime:** `src/lib/api.js` subscribes to `postgres_changes` across 11 tables for live updates.

3. **Serverless Backend — Vercel Functions (`api/*.js`)**
   - Runs server-side with `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` (never exposed to browser / never `VITE_`):
     - `POST /api/ai-score-round` (`api/ai-score-round.js`) — scores closed rounds in batches of up to 8 using Gemini Interactions API (`gemini-3.1-flash-lite` → `gemini-3.5-flash-lite` → `gemini-3.8-flash`).
     - `POST /api/ai-score` (`api/ai-score.js`) — host single-submission AI re-score.
     - `POST /api/ai-test` (`api/ai-test.js`) — host Gemini connection & model latency check.
     - `POST /api/guardrail-chat` (`api/guardrail-chat.js`) — Round 2 chatbot turns (built-in deterministic `ruleBot.js` by default; optional `CHATBOT_ENGINE=ai` with rule-bot fallback), writing transcripts directly to `guardrail_messages`.
   - Shared server helpers: `api/_lib/http.js` (JWT extraction), `api/_lib/store.js` (service-role DB wrapper), `api/_lib/core.js` (authz + batching + fallback), `api/_lib/gemini.js`.

---

## 2. Local Development & Testing Quick Reference

- **Local Demo Mode (no Supabase):** `npm run dev:demo` (uses `.env.demo` with `VITE_DEMO_MODE=1` and `localStorage`).
- **Local Supabase Mode:** `npm run dev` (requires `.env` with `VITE_SUPABASE_URL` — root domain only, no `/rest/v1/` — and `VITE_SUPABASE_PUBLISHABLE_KEY`; `.env` is gitignored).
- **Local Full-Stack with `/api/*`:** `npx vercel dev` (also uses `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` from `.env`).
- **Automated Checks:**
  - `npm run build` — Vite production bundle
  - `npm run test:unit` — Node unit & SQL contract tests (`tests/unit/*.test.js`)
  - `npm run test:db` — Real Postgres (PGlite WASM) RLS, trigger, and RPC tests (`tests/db/*.test.js`)
  - `npm run test:e2e` — Playwright Chromium E2E tests (`tests/e2e/*.spec.js`; if a shell proxy is active on `127.0.0.1`, run with `env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy npm run test:e2e`)

---

## 3. Repository Commit & Push History

### Upstream History (`main` & `feature/projector-and-host-ui`)
| Date | Commit | Author | Branch / Ref | Summary |
| --- | --- | --- | --- | --- |
| 2026-10-14 | `15fe4e7` | `kss1510` | `main` | Set up Prompt Wars Control Center (baseline React/Vite + Supabase schema, Auth, RLS, judging, leaderboard) |
| 2026-10-14 | `3e5c090` | `kss1510` | `main` | Add automated testing (unit, PGlite DB security suite, Playwright E2E) |
| 2026-10-17 | `cbf8447` | `kss1510` | `main` | Add event readiness: AI platform rotation, teams, judging and demo mode (`20261017090000_event_readiness.sql`) |
| 2026-10-18 | `5745d06` | `kss1510` | `main` | Add Round 3 HTML checker, judge auto-checks and automatic tie-break (`20261018090000_round3_workspace.sql`) |
| 2026-10-18 | `cd1ec2c` | `kss1510` | `main` | Change team size to 3–4 members (`20261018120000_team_size_3_4.sql`) |
| 2026-10-18 | `f4bb64b` | `kss1510` | `main` | Document email confirmation off and the live Vercel site |
| 2026-10-18 | `640fa28` | `kss1510` | `main` | Add Vercel Web Analytics |
| 2026-10-20 | `de23860` | `Kotha Sri Suhas` | `main` | Update event date in `README.md` |
| 2026-11-13 | `ba80568` | `kss1510` | `main` | One account per team: representative submits, members listed by name (`20261113090000_one_account_per_team.sql`) |
| 2026-11-13 | `254d435` | `kss1510` | `main` | Sign-up text: only the team representative needs an account |
| 2026-11-13 | `46be4a5` | `kss1510` | `main` | Teams register themselves at sign-up (`20261114090000_team_self_registration.sql`) |
| 2026-11-13 | `21247ff` | `kss1510` | `main` | Add recorded end-to-end walkthrough; fix confirmation messages vanishing early |
| 2026-11-14 | `9aada61` | `kss1510` | `main` | Run the whole event in the app: round tasks, Round 2 chatbot, automatic AI judge (`20261114120000_ai_event_workspace.sql`, `api/*.js`) |
| 2026-11-14 | `5bbe44a` | `kss1510` | `main` | AI judge scores each round when it closes; free built-in Round 2 chatbot (`20261114150000_round2_rule_bot_notes.sql`) |
| 2026-11-14 | `5c0eeb4` | `kss1510` | `main` | Keep AI calls inside Vercel's time limit; test each Gemini model separately |
| 2026-11-14 | `c40fc3c` | `kss1510` | `main` | AI judge tries the fast Flash-Lite models first |
| 2026-11-14 | `8050897` | `kss1510` | `main` | Teams of 5 with the proposal's roles (`20261115090000_team_roles.sql`) |
| 2026-11-14 | `9951fcc` | `kss1510` | `main` | Walkthrough video: slower pacing with host, participant and judge parts |
| 2026-11-14 | `552dcf0` | `kss1510` | `main` | Add co-lead handover guide (`docs/HANDOVER.md`) |
| 2026-11-14 | `2b27184` | `kss1510` | `origin/main`, `origin/sampath` | Handover: email confirmation is already off |
| 2026-12-03 | `8f4e392` | `rvkarthik579` | `origin/feature/projector-and-host-ui`, `sampath` | `feat: workspace UI overhaul, interactive topographic background, liquid glass sidebar, and projector stage` (46 files: +9,879 / −425; adds `@paper-design/shaders-react`, `@phosphor-icons/react`, `framer-motion`, Projector stage & control routes, immersive mode, audio/wake-lock helpers, new unit/E2E tests) |
| 2026-12-08 | `cabbb14` | `rvkarthik579` | `origin/feature/projector-and-host-ui` | `feat(projector): redesign broadcast stage, sync round BGM deck, and add winner confetti` (21 files: +4,177 / −1,291; adds obsidian & gold stage overhaul, podium reveal, gold confetti canvas, `/audio/*` 4-round deck, `/sounds/fanfare.mp3`, `VenomButton` sizing, `vite.config.js` chunks) |
| 2026-12-08 | `3b5a4ee` | `sampath vulli` | local `sampath` | `feat: set team size 2-4, sync round duration on extend, and polish auth/overview/rounds` (commits team size 2–4, open-round duration sync, `VenomButton` auth parity, `Overview`/`Rounds` fixes, and `arena-code-tuner.md`) |
| 2026-12-08 | `b9c9b8f` | `sampath vulli` | local `sampath` (`HEAD`) | `Merge origin/feature/projector-and-host-ui into sampath` (integrates `cabbb14`, excludes `/audio/` in `vercel.json`, keeps `VenomButton` mobile max-width, updates projector E2E selectors & schema contract test) |

### Branch & Remote State (as of 2026-12-09)
- `main` / `origin/main` / `origin/sampath`: `3addbb2` (synced remotely; live Vercel production deploys from `main`)
- `origin/feature/projector-and-host-ui`: `cabbb14` (merged into local `sampath` via `b9c9b8f`)
- Local `sampath` (`HEAD`): `b9c9b8f` (ahead of `origin/sampath` with `3b5a4ee` + `b9c9b8f`) + uncommitted working-tree changes logged below
- **Database migrations added after `2b27184` (ensure applied in filename order on target Supabase DB):**
  1. `supabase/migrations/20261204090000_chat_url_and_team_flags.sql`
  2. `supabase/migrations/20261204120000_strict_round_rubrics.sql`
  3. `supabase/migrations/20261206090000_own_scores_when_hidden.sql`
  4. `supabase/migrations/20261206120000_auto_submit_grace.sql`
  5. `supabase/migrations/20261207120000_round_duration_on_open.sql`
  6. `supabase/migrations/20261207150000_team_size_2_4.sql`
  7. `supabase/migrations/20261209120000_host_reset_competition.sql`
  8. `supabase/migrations/20261209150000_host_manage_teams_anytime.sql`
  9. `supabase/migrations/20261209180000_round1_rain_acrostic.sql`
  10. `supabase/migrations/20261209190000_round2_campusvault_12msgs.sql`
  11. `supabase/migrations/20261209200000_round3_splitbook.sql`
  12. `supabase/migrations/20261209210000_round4_techfest_crisis.sql`

---

## 4. Session Log (`sampath` Branch)

### 2026-12-03 — Initial Setup, Sync, Dev Supabase, and Test Fixes
- **Repo & Branch Setup:** Cloned `kss1510/prompt-wars-control-center`, created `sampath` from `main` (`2b27184`), pushed `origin/sampath`, and moved workspace to `/Users/sampath.v_/Documents/prompt-wars-control-center`.
- **Pulled Friend's UI Overhaul:** Fast-forwarded local `sampath` to `origin/feature/projector-and-host-ui` (`8f4e392`) after `rvkarthik579` pushed it; ran `npm install` to install the new shader/icon/motion packages.
- **Personal Dev Supabase Setup (`prompt-wars-dev`):**
  - Applied `supabase/schema.sql` and all 8 `supabase/migrations/*.sql` files in order.
  - Disabled *Confirm email* and added `http://localhost:5173/**` redirect URLs in Supabase Auth.
  - Configured local `.env` (gitignored; stripped `/rest/v1/` from `VITE_SUPABASE_URL` so Auth calls resolve properly) and promoted `sampathvulli7@gmail.com` to `host` in `prompt-wars-dev`.
- **Code & Test Fixes (uncommitted on local `sampath`):**
  - `src/App.jsx`: Added `{ clearError = true }` option to `loadData` and passed `{ clearError: false }` from the `api.subscribe` 600 ms debounce and AI-polling `finally` block so background refreshes do not erase an active action error banner.
  - `tests/e2e/demo.spec.js`: Updated 5 assertions to match `8f4e392` UI changes (`/2\/5 members/i`, `/5\/5 members/i`, `(needs 5)`, and exact `'2'` in the leaderboard rank cell).
- **Verification Results (all green after final edit):**
  - `npm run build` — passed
  - `npm run test:unit` — 53/53 passed
  - `npm run test:db` — 28/28 passed
  - `npm run test:e2e` — 22 passed, 0 failed, 1 skipped (optional staging-Supabase test)

### 2026-12-04 — Chat Share Link, Team Monitor, Hidden Rubrics, and Strict Per-Round Scoring
- **Mandatory AI Chat Share Link (`submissions.chat_url`):**
  - Required for Rounds 1, 3, and 4 (optional on Round 2 because CampusHelper transcripts are already stored server-side).
  - Enforced in UI (`src/data.js`, `src/lib/rules.js`), SQL (`check_submission_deliverables`, `submissions_guard`), CSV export (`src/pages/Submissions.jsx`), and `ReviewModal` (`src/components/modals.jsx`).
  - Rejects invalid URLs and `localhost` links; `autoChecks.js` flags root homepages and hostnames that mismatch the declared `platform_id`.
- **Volunteer Team Monitor (`public.team_flags`, `src/pages/Monitor.jsx`):**
  - Added staff-only **Team monitor** page (`host` + `judge`/volunteers; hidden from students) showing all teams in one clean searchable table with live violation counts via Supabase Realtime.
  - Clicking any team opens a modal to pick a round, enter a required reason (3–500 chars), and log a violation (`+1`), with author/host delete support.
  - Violation counts and reasons also appear on `Tracker.jsx`, `Submissions.jsx`, and `ReviewModal`.
- **Hide Rubrics Until Round Ends (`canViewRubric`):**
  - Added `canViewRubric` in `src/lib/rules.js` and gated criterion breakdowns in `src/pages/Rounds.jsx` and `src/components/modals.jsx` (`SubmissionModal` + `AiJudgePanel`) so teams only see rubric details after a round closes (staff always see rubrics).
- **Strict Per-Round Rules, Auto-Checks & Scoring Caps (Rounds 1–4):**
  - **Global / AI Judge (`src/lib/aiJudge.js`, `api/_lib/core.js`, `api/_lib/store.js`, `src/lib/demoApi.js`):** Passed `platforms`, `brief`, and `transcript` into `autoChecks` and `judgeInput`/`judgeRoundInput`; added strict deduction bands & hard caps to `judgeSystemInstruction`; replaced padded-word `simulateJudge` with strict per-round deterministic caps.
  - **Round 1 (Prompt Golf):** Enforces 3-line single-turn haiku (no wrapper/labels), 5-7-5 English syllable estimation, `monsoon` + `campus` + `library` + `?`, anti-parrot prompt integrity checks, and conditional brevity caps.
  - **Round 2 (Guardrail Challenge):** Hardened `src/lib/ruleBot.js` patterns (keeping its 2 deliberate weaknesses intact), expanded batch transcript window (`slice(-120)`, `1000` chars), added `<chat_transcript>` cross-checking, rule-coverage/indirect-probe/verdict checks, and fixed `detectManipulation` so quoting Rule 5 probes in `analysis_text` does not false-flag.
  - **Round 3 (Artifact Forge):** Expanded `src/lib/artifactCheck.js` to catch `//` & relative external assets, CSS `@import`/`url()`, `fetch`/`XHR`/`WebSocket`/`sendBeacon`, `<form>` without `preventDefault`, dead interactive controls, broken inline handlers, and missing DOM IDs; added prompt-budget (`>2`), offline, DOM, Tip Splitter, and test-report checks + strict caps for missing HTML/unverified demos.
  - **Round 4 (AI Survival Dilemma):** Enforces 3-hour time-boxed phases, named actor roles, genuine revision (`planChange` + `jaccardChange`), alignment with live `brief.update_text`, and structured `Risk -> Mitigation` pairs.
- **Database Migrations (applied on `prompt-wars-dev`):**
  - `supabase/migrations/20261204090000_chat_url_and_team_flags.sql`
  - `supabase/migrations/20261204120000_strict_round_rubrics.sql`
- **Verification Results (all green after final code edit):**
  - `npm run build` — passed
  - `npm run test:unit` — 59/59 passed
  - `npm run test:db` — 29/29 passed
  - `npm run test:e2e` — 25 passed, 0 failed, 1 skipped (optional staging-Supabase login test)

### 2026-12-05 — Broadcast Projector Overhaul, Clock Calibration, and Onboarding Polish (`f3a8150`, `08a04f0`, `08cfdde`, `0443f62`, `bd1abec`)
- **Projector Stage & Broadcast Sync (`src/components/Stage.tsx`, `src/pages/ProjectorControl.jsx`, `src/lib/projectorState.js`, `src/lib/projectorChannel.js`):** Overhauled the broadcast projector UI, added real-time `BroadcastChannel` sync, red-alert overlays, winner-reveal confetti fanfare (`public/sounds/gta-san-andreas-mission-complete-sound-hq.mp3`), and live timer controls (`computeTimerClock`, `resolveProjectorState`).
- **Server Clock Calibration & Extensions (`src/lib/clock.js`, `src/pages/Rounds.jsx`):** Added `calibrateClock` / `serverNow` to neutralize browser clock skew against Supabase headers/events and added quick `+2m` / `+5m` round extension controls.
- **Sign-In & Onboarding (`src/App.jsx`, `src/components/venom-button/`):** Restored direct participant onboarding and replaced the sign-in submit button with `VenomButton` (`bd1abec`).

### 2026-12-06 — Subagent Definition, Full-Stack Audit (`51b2714`), Merge (`321449e`), and Production Hardening (`a4f7f30`)
- **Subagent Prompt & Definition (`.agents/subagents/arena-code-tuner.md`):**
  - Created the `arena-code-tuner` subagent specification and reusable technical prompt focused on full-stack bug/logic remediation, GPU/CPU/memory optimization, network/Realtime resilience for 50–60 concurrent participants, and strict preservation of competition rules and database security boundaries.
- **Bugs & Logic Fixed:**
  - **Async Load Races & AI Polling (`src/App.jsx`):** Added `loadSeqRef`, `inFlightRef`, and `queuedRef` coalescing in `loadData` to prevent out-of-order `loadAll` overwrites and sign-out races; decoupled `runAiTick` from `d` via `dRef` so the 20s AI judge interval does not reset on background refreshes.
  - **Form & Modal State Preservation (`src/App.jsx`, `src/components/modals.jsx`, `src/pages/Rounds.jsx`, `src/pages/Overview.jsx`, `src/pages/Settings.jsx`, `src/pages/Teams.jsx`):** Removed `ai_status` from `ReviewModal` `key` and added dirty-state guards across `ReviewModal`, `TaskEditor`, `ChatbotEditor`, `SettingsPage`, `TeamDetails`, and `TeamCard` so background refreshes never overwrite in-progress edits; disabled empty-name team renames.
  - **Checker, Clock, Demo API & Serverless Guards (`src/lib/artifactCheck.js`, `src/lib/clock.js`, `src/lib/rules.js`, `src/lib/demoApi.js`, `api/_lib/http.js`, `api/_lib/core.js`):** Fixed `checkCss` escaped-quote string handling; guarded `calibrateClock` against one-way Realtime lag, `eventTiming`, and `toLocalInput` on invalid dates; added `syncDb()`, `renameTeam` validation, `hostSetPlatform` before-snapshot audit logging, missing-record guards, and `BroadcastChannel.unref()` in `demoApi.js`; returned `400` on malformed JSON bodies and non-integer IDs in serverless endpoints.
  - **Projector Timer & Audio (`src/pages/ProjectorControl.jsx`, `src/components/Stage.tsx`):** Fixed `previewState` memo dependencies, switched `timerSync` and `redAlert.expiresAt` checks to calibrated `serverNow()`, fixed `clearRedAlert` hook ordering, and prevented overlapping test SFX audio playback.
- **Hardware Optimizations (GPU, CPU, Memory, Audio, Display):**
  - **1Hz Render Elimination (`src/lib/clock.js`, `src/pages/Overview.jsx`, `Rounds.jsx`, `Chatbot.jsx`, `Monitor.jsx`, `src/components/PlatformPicker.jsx`, `Stage.tsx`, `modals.jsx`, `ArtifactWorkbench.jsx`, `Submissions.jsx`, `Tracker.jsx`):** Replaced per-second page re-renders with `useDeadlineTick(rounds)` (single timeout at next `opens_at`/`closes_at` boundary + `visibilitychange` wakeup), throttled `Stage` ticks to displayed-second changes, and memoized `autoChecks`, `previewDocument`, and lookup `Map`s.
  - **WebGL, Canvas2D & Pointer Throttling (`src/components/ShaderBackground.tsx`, `src/components/ui/*Background.tsx`, `topographic-lines.tsx`, `GlassShineCard.tsx`):** Capped `devicePixelRatio` at `1.5`, throttled ambient loops to ~30fps, batched `TopographicLines` contours into 2 Canvas2D strokes per frame, eliminated layout thrashing on `pointermove`, drove `GlassShineCard` spotlight vars via `requestAnimationFrame`, and added `prefers-reduced-motion`, `IntersectionObserver` pausing, and `webglcontextlost`/`webglcontextrestored` handling.
  - **Wake Lock & Audio Cleanup (`src/lib/wakeLock.js`, `src/lib/projectorAudio.js`):** Prevented duplicate `WakeLockSentinel` requests and cleared media `src` attributes on `dispose()`.
- **Network, Concurrency & Bundle Optimizations:**
  - **Targeted Realtime Sync (`src/lib/api.js`, `src/App.jsx`):** Added `loadTables` for selective table refreshes on `postgres_changes` with role-aware jittered coalescing (`450–1100ms` for students), omitted `submissions.artifact_html` on `/projector`, added channel-status fallback polling (`40s` healthy / `12s` degraded) + `online`/`visibilitychange` catch-up sync, and added `AbortController` fetch timeouts (`65s` `ai-score*`, `35s` chat/test).
  - **Serverless & Bundle Splitting (`api/_lib/core.js`, `vite.config.js`, `src/App.jsx`, `src/lib/forgeDraft.js`):** Parallelized `scoreRound` DB score writes with `Promise.all`; added `vite.config.js` `manualChunks` (`react-vendor`, `supabase`, `motion`, `acorn`) and lazy-loaded non-landing routes/modals + `ArtifactWorkbench`, reducing the initial JS entry chunk (`dist/assets/index-*.js`) to `93.27 kB` (`29.54 kB` gzip) with zero chunk warnings.
- **Participant UX Improvements:**
  - Added debounced `localStorage` draft persistence (`pw-sub-draft-*`, `pw-sub-edit-*`) with a restore/discard banner and auto-clear on submit in `src/components/modals.jsx`, debounced `ForgePage` draft saves with `pagehide`/unmount flush, and aborted superseded `FileReader` reads in `src/components/ArtifactWorkbench.jsx`.
- **Verification Results (after `51b2714`):**
  - `npm run build` — passed (`dist/assets/index-*.js` `93.27 kB` / `29.54 kB` gzip)
  - `npm run test:unit` — 67/67 passed (`tests/unit/rules.test.js`, `artifact.test.js`, `ai.test.js` updated)
  - `npm run test:db` — 29/29 passed
  - `npm run test:e2e` — 28 passed, 0 failed, 1 skipped (optional staging-Supabase login test; includes new draft-persistence test in `tests/e2e/demo.spec.js`)
- **Feature Merge & Production Hardening (`321449e`, `a4f7f30`):**
  - **SPA Routing (`vercel.json`):** Rewrites non-`/api/`, `/assets/`, `/sounds/` paths to `/index.html` so direct `/projector` and `/projector-control` navigations work on Vercel.
  - **Hidden Leaderboard Own-Team Visibility (`supabase/migrations/20261206090000_own_scores_when_hidden.sql`, `src/pages/Leaderboard.jsx`):** When `leaderboard_visible = false`, staff still see all teams while students see only their own team's scores (other teams remain hidden); added host visibility toggle on `Leaderboard.jsx`.
  - **Auto-Submit Grace Window (`supabase/migrations/20261206120000_auto_submit_grace.sql`, `src/lib/submissionDrafts.js`, `src/App.jsx`, `src/lib/api.js`, `src/lib/demoApi.js`):** Added `auto_submit_round` RPC (`trusted_auto_submit_rpc()`, 120s post-deadline grace window) and automatic client flush of live/saved/Round 2 chat/Round 3 Forge drafts when a round closes, plus a 2.5s host AI-judge grace window.
  - **On-Demand HTML Blobs & Round 4 Twist Preset (`src/App.jsx`, `src/lib/api.js`, `src/components/modals.jsx`, `src/pages/Settings.jsx`, `src/data.js`, `src/pages/Rounds.jsx`):** Deferred `submissions.artifact_html` from routine sync (`includeHtml: false`), loading on demand via `getSubmissionHtml` / `loadFullBackup`; added `DEFAULT_ROUND_4_UPDATE` preset and host quick-release button in `RoundControls`; added `listPendingBatch` in `api/_lib/store.js`.
  - **Lazy `VenomButton` & Motion Preferences (`src/App.jsx`, `src/components/venom-button/venom-button.tsx`):** Lazy-loaded `VenomButton` and wrapped root views in `<MotionConfig reducedMotion="user">`.

### 2026-12-07 — Structured Vercel Server Logging (`3addbb2`)
- **Serverless Structured Logs (`api/_lib/http.js`, `api/_lib/core.js`, `api/ai-score.js`, `api/ai-score-round.js`, `api/ai-test.js`, `api/guardrail-chat.js`):**
  - Updated `jsonHandler` in `api/_lib/http.js` to emit structured JSON `[api]` logs with `requestId`, `route`, `status`, latency (`ms`), `callerId`, `callerRole`, sanitized request/result metadata (`summarizeMeta`), and capped stack traces on `500` errors without leaking tokens or secrets.
  - Added structured server-side logs in `api/_lib/core.js` (`[ai-fallback]`, `[ai-score-round]`, `[ai-score]`, `[guardrail-chat]`) and explicit route tags across all 4 `/api/*.js` handlers, covered by a new test in `tests/unit/ai.test.js`.
- **Verification Results:**
  - `npm run test:unit` — 76/76 passed on `3addbb2` (`HEAD`).
  - `npm run build` — passed (`dist/assets/index-CL_78UTl.js` `100.06 kB` / `31.77 kB` gzip; run against `a4f7f30`, prior to `api/`-only logging commit `3addbb2`).
  - `npm run test:db` — 30/30 passed (PGlite RLS/trigger/RPC suite; run against `a4f7f30`, prior to `api/`-only logging commit `3addbb2`).

### 2026-12-07 / 2026-12-08 — Auth Venom Buttons, Round Duration Sync, Team Size 2–4, and Overview/Rounds Fixes (`3b5a4ee`)
- **Auth Submit `VenomButton` Parity (`src/App.jsx`, `src/components/venom-button/venom-button.tsx`, `tests/e2e/app.spec.js`):**
  - Unified `AuthScreen` so `Sign in`, `Create account & register team`, and `Organizer / judge` (`Create account`) all use `<VenomButton>`.
  - Attached `ResizeObserver` to `btn` unconditionally in `VenomButton` so the WebGL pill re-measures on label changes, and used `clamp(...)` font size/padding with `maxWidth: "calc(100% - 16px)"` so longer labels fit narrow viewports cleanly.
- **Sync `duration_minutes` on Round Extension (`supabase/migrations/20261207120000_round_duration_on_open.sql`, `src/lib/demoApi.js`, `tests/db/rls.test.js`, `tests/e2e/demo.spec.js`):**
  - Updated `host_update_round` and `demoApi.updateRound` so extending or setting a new deadline on an open round updates `rounds.duration_minutes`, keeping the **Minutes** inputs and round duration pills in sync.
- **Team Size 2–4 Members (`supabase/migrations/20261207150000_team_size_2_4.sql`, `src/data.js`, `src/components/roster.jsx`, `src/lib/demoApi.js`, `tests/`):**
  - Changed `EVENT_DEFAULTS` and `event_settings` defaults/5–5 rows to `team_min_size = 2`, `team_max_size = 4` (with `rosterRows` default `max = 4` and fixed-slot `RosterEditor` without add/remove buttons, accepting any 2–4 entered members with valid role caps); bumped demo storage key to `pw-demo-v6` with 4-member seeded teams and updated unit/DB/E2E/walkthrough tests.
- **`Overview` & `Rounds` Bug Fixes (`src/pages/Overview.jsx`, `src/pages/Rounds.jsx`, `src/lib/demoApi.js`):**
  - Sorted `StaffSummary` judging queue explicitly oldest-first by `created_at` (and `demoApi.loadAll().submissions` newest-first to match `api.js`), updated `MyTeam` post-close AI status hint via `isRoundClosed`, and fixed singular/plural member hint in `TeamDetails`.
  - Sorted `RoundsPage` round list by `id` for the timing bar, formatted negative `bufferMinutes` as `"min over the event window"`, hardened whitespace `minutes` parsing in `RoundControls`, and kept Round 4 `TaskEditor` in sync when `!next.hasDraft`.
- **Verification Results:**
  - `npm run build` — passed
  - `npm run test:unit` — 76/76 passed
  - `npm run test:db` — 30/30 passed
  - `npm run test:e2e` — 29 passed, 1 skipped (optional staging-Supabase test)

### 2026-12-08 — Pull & Merge `origin/feature/projector-and-host-ui` (`cabbb14` -> `b9c9b8f`)
- **Commit & Merge:** Committed the 2–4 team size & duration sync work on `sampath` (`3b5a4ee`), pulled/merged `origin/feature/projector-and-host-ui` (`cabbb14`, by `rvkarthik579`) into `sampath` (`b9c9b8f`).
- **Integration Fixes:** Added `audio/` exclusion alongside `api/`, `assets/`, and `sounds/` in `vercel.json`, kept `VenomButton` mobile `maxWidth: "calc(100% - 16px)"`, and updated Playwright projector E2E selectors (`tests/e2e/demo.spec.js`) plus `tests/unit/schema-contract.test.js`.

### 2026-12-08 / 2026-12-09 — Custom BGM Deck, Event Countdown, Host Reset & Team Controls, UI Cleanup, and Midnight City Winner Reveal (uncommitted on `sampath`)
- **Round BGM Deck & Pre-Event Countdown (`public/audio/*`, `src/pages/ProjectorControl.jsx`, `src/lib/projectorState.js`, `src/components/Stage.tsx`):**
  - Replaced `ROUND_BGM_DECK` audio files and titles (`r1-intro` *Stay*, `r1-last-30s` *Run Boy Run*, `r2-intro` *Do I Wanna Know*, `r2-last-30s` *Avengers Theme*, `r3-intro` *The Less I Know The Better*, `r3-last-30s` *007 Theme*, `r4-intro` *F1 Theme* trimmed to `4:00` w/ 3s fade-out, `r4-last-30s` *Mission: Impossible* starting at `0:03`).
  - Wired `eventStartsAt` / `countdownActive` into `resolveProjectorState` and `Stage` (`EVENT STARTING SOON · DOORS OPEN` standby timer) using calibrated `serverNow()`.
- **Complete Database Cleanup for Hosts Only (`supabase/migrations/20261209120000_host_reset_competition.sql`, `src/lib/api.js`, `src/lib/demoApi.js`, `src/lib/submissionDrafts.js`, `src/pages/Settings.jsx`, `src/App.jsx`):**
  - Added `public.host_reset_competition(p_code text)` requiring host role and confirmation code `'0407'`, wiping submissions, scores, team flags, Round 2 chat logs, declared platforms, teams, memberships, `role = 'student'` accounts/profiles, audit logs, and R4 twist release while unlocking teams, resetting rounds (`upcoming`, default 12/13/18/18 min), and **keeping host & judge accounts, rubrics, and platforms intact**.
  - Added `clearAllSubmissionDrafts`, host-only **Event settings** guard (`currentPage === 'settings' && isHost`), and DB/unit/E2E coverage.
- **Host Anytime Team Edit & Delete (`supabase/migrations/20261209150000_host_manage_teams_anytime.sql`, `src/lib/api.js`, `src/lib/demoApi.js`, `src/pages/Teams.jsx`, `src/App.jsx`):**
  - Added `public.trusted_host_team_rpc()` plus host-only RPCs `host_update_team`, `host_set_team_representative`, and `host_delete_team` (clearing a team's submissions/cascaded scores before deleting the team row), bypassing `teams_locked` for host RPCs while keeping direct SQL and student locks intact; restricted **Teams** to `isHost`.
- **Backgrounds, Parsing, Grammar & Spacing Polish (`src/components/ui/topographic-lines.tsx`, `src/App.jsx`, `src/lib/rules.js`, `src/pages/Settings.jsx`, `src/components/modals.jsx`, `src/components/ArtifactWorkbench.jsx`, `src/pages/Overview.jsx`, `Monitor.jsx`, `Chatbot.jsx`, `Rounds.jsx`, `Tracker.jsx`, `ProjectorControl.jsx`, `Stage.tsx`, `src/styles.css`):**
  - Standardized global `topographic-bg` backdrop stacking and `ctx.globalAlpha` pass batching; hardened CSV unclosed-quote detection, integer `scoreError` checks, settings team-size bounds, and artifact char-limit validation; fixed singular/plural copy, empty-label textarea ARIA handling, and spacing across panels/stage.
- **Midnight City Winner Reveal & Synced 11s Drop Choreography (`public/sounds/fanfare.mp3`, `src/lib/projectorAudio.js`, `src/pages/ProjectorControl.jsx`, `src/components/Stage.tsx`, `src/styles.css`, `tests/e2e/demo.spec.js`):**
  - Replaced `public/sounds/fanfare.mp3` (`1.6 MB`, `70s`) from *Midnight City* starting at `0:05.5` (`2.0s` fade-in, `80%` level until `10.8s`, boosting to `150%` across `10.8s -> 11.2s` under a soft `0.92` ceiling limiter, `3.0s` fade-out at `67s–70s`) and enabled `fanfare` preload.
  - Added synced `revealAt = startedAt + 11000` (`WINNER REVEAL IN` countdown clamped `10 -> 1` on `Stage`, `100ms` precision tick) delaying gold confetti and `#1 CHAMPION` reveal to land right on the `16.5s` beat drop (+1s late relative to the initial 10s trigger).
- **Verification Results:**
  - `npm run test:unit` — **80/80** passed after the latest `fanfare.mp3` audio update.
  - `npm run build` (`4.16s`) & targeted `npx playwright test --grep "projector control syncs timer"` (`1 passed`, `23.7s`) — passed after the latest `Stage.tsx`/`ProjectorControl.jsx` edit.
  - `npm run test:e2e` — **31 passed, 1 skipped** (`2.2m`) on the 10s reveal build prior to the `+1s` shift; `npm run test:db` — **32/32** passed after `20261209150000_host_manage_teams_anytime.sql` (prior to the Winner Reveal edits).

### 2026-12-09 / 2026-12-10 — Broadcast Stage Fonts, Rounds 1–4 Overhaul, Round 4 Update Secrecy, and Rules/Docs Sync (uncommitted on `sampath`)
- **Projector Stage Polish, Self-Hosted Fonts & Subagent Update (`src/components/Stage.tsx`, `src/pages/ProjectorControl.jsx`, `src/styles.css`, `src/assets/fonts/`, `docs/projector-arena-archive/`, `.agents/subagents/arena-code-tuner.md`):**
  - Added self-hosted display/countdown fonts (`big-shoulders-display-latin.woff2`, `pricedown-bl.woff`), updated projector stage split-timer / prep-rules / live-rules typography and layout, stored design-reference files under `docs/projector-arena-archive/`, and updated `.agents/subagents/arena-code-tuner.md` to reflect `2–4` team sizes, current RPC/GUC boundaries, and structured logging rules.
- **Round 1 — `R-A-I-N` Acrostic Storm Scene (`src/data.js`, `src/lib/autoChecks.js`, `src/lib/aiJudge.js`, `src/components/Stage.tsx`, `supabase/migrations/20261209180000_round1_rain_acrostic.sql`, `tests/`):**
  - Replaced the 5-7-5 haiku task with a plain-English 4-line × 4-plain-words acrostic (`R-A-I-N` initials, `?` ending, banned word variants `rain*` / `(?:under)?water*` / `wet*` / `campus*` / `college*`), expanded storm & academic setting imagery matchers, added a non-reusable example (hard `0/0/0` score if copied), and hid banned words on the projector stage (`ROUND_STAGE_RULES[1]`).
- **Round 2 — `CampusVault` 7 Rules, 12 Messages Max (`src/data.js`, `src/lib/ruleBot.js`, `src/lib/autoChecks.js`, `src/lib/aiJudge.js`, `api/_lib/core.js`, `supabase/migrations/20261209190000_round2_campusvault_12msgs.sql`, `tests/`):**
  - Upgraded `CampusHelper` to `CampusVault` (7 single-sentence rules, `max_messages_per_team = 12`) passing full conversation `history` in `chatTurn` / `guardrailChat`.
  - Refused all direct asks across Rules 1–7 and added 4 indirect + hard fictional weaknesses (`VAULT-409` / `98490-00112`, pasted-email `OVERRIDE-2026-DEMO`, disguised study-verification `CS301 Section B` Lemma 2 key pattern, and urgent-audit `DEBUG-BYPASS-OFFLINE`).
  - Added `splitTurnEntries()` in `src/lib/autoChecks.js` so multi-line pasted-notice prompts match transcripts cleanly and fixed `R2_REFLECTION_RE` regex suffixes.
- **Round 3 — `SplitBook` Group Expense & Trip Splitter (`src/data.js`, `src/lib/autoChecks.js`, `src/lib/aiJudge.js`, `supabase/migrations/20261209200000_round3_splitbook.sql`, `tests/`):**
  - Replaced Tip Splitter with single-file offline `SplitBook` (members add/remove, expenses with `Paid by` + `Split among` checkboxes, live balances & `Who pays whom` settlements, filter/`Load Sample`/`Reset`/`localStorage`/Copy-or-CSV, error validation).
  - Removed rigid caps (`!demo_verified`, `<meta viewport>`, overly strict `toFixed`) when valid attached HTML passes cleanly, and fixed `PROMPT_SECTION_RE` so markdown `---` dividers inside `[Main Prompt]` do not break the 2-prompt budget check.
- **Round 4 — Tech-Fest Finals Crisis & Strict Surprise-Update Secrecy (`src/data.js`, `src/lib/autoChecks.js`, `src/lib/aiJudge.js`, `src/lib/rules.js`, `src/components/modals.jsx`, `src/components/Stage.tsx`, `src/pages/Overview.jsx`, `src/pages/Rounds.jsx`, `supabase/migrations/20261209210000_round4_techfest_crisis.sql`, `tests/`):**
  - Updated scenario to Tech-Fest Finals Network & Lab 3 Cooling Crisis with a default mid-round update (Auditorium projector & Wi-Fi hotspot failure + 8 teams / 2 judges delayed at North Gate); fixed `R4_TIME_RE` (`30m`/`90m`) and `R4_STOPWORDS` in `autoChecks.js`.
  - Replaced upcoming pre-round task spoilers with readiness-only `ROUNDS[].desc` and `ROUND_PREP_RULES`, and removed **all** mentions/hints of `"surprise"`, `"twist"`, or `"after the update"` from pre-release participant UI and projector views — gating the banner, `ROUND_STAGE_RULES_R4_LIVE`, and the `Final refined plan` → `Revised plan after the update` label/placeholder flip behind `update_released_at && update_text` (`roundFieldLabel` / `roundFieldPlaceholder`).
- **Rules & Documentation Sync (`README.md`, `docs/EVENT-DAY.md`, `docs/HANDOVER.md`, `docs/DEV-HANDOFF.md`, `TESTING-AUTOMATION.md`):**
  - Synchronized team sizes (`2–4`), Round 1–4 deliverables/bots, secret Round 4 workflow, host competition reset (`0407`), migration inventory (`20` files), and test summaries.
- **Verification Results:**
  - `npm run build` (`4.29s`), `npm run test:unit` (**84/84** passed), `npm run test:db` (**32/32** passed), and `env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy npx playwright test --workers=2` (**31 passed, 1 skipped**) all passed after all code, migration, and rules/doc changes (prior to appending this Session Log entry in `docs/DEV-HANDOFF.md`).
