import test from 'node:test';
import assert from 'node:assert/strict';
import { checkArtifact, previewDocument, MAX_ARTIFACT_CHARS } from '../../src/lib/artifactCheck.js';
import { autoChecks, planChange, wordCount } from '../../src/lib/autoChecks.js';

const GOOD = `<!DOCTYPE html>
<html><head><meta name="viewport" content="width=device-width, initial-scale=1"><title>Timer</title>
<style>.t{color:red}</style></head>
<body><ul><li>one<li>two</ul><p>Text<br><img src="a.png" alt="">
<button onclick="start()">Start</button>
<script>function start(){ const s = { a: 1 }; console.log(s); }</script>
</body></html>`;

test('a valid single-file app passes the checker (optional end tags and void elements are fine)', () => {
  const r = checkArtifact(GOOD);
  assert.equal(r.ok, true);
  assert.equal(r.summary, 'No problems found.');
  assert.deepEqual(r.stats.scripts, 1);
});

test('the checker explains broken HTML, CSS and JavaScript with correct line numbers', () => {
  const bad = ['<!DOCTYPE html>', '<html><head><title>x</title>', '<style>.a { color: red; </style>', '</head><body>',
    '<div><span>hi</div>', '<button onclick="go(">Go</button>', '<script>', 'function go() {', '  console.log("x"', '}', '</script>', '</section>', '</body></html>'].join('\n');
  const r = checkArtifact(bad);
  const errors = r.issues.filter(i => i.level === 'error').map(i => [i.line, i.message]);
  assert.equal(r.ok, false);
  assert.ok(errors.some(([l, m]) => l === 3 && /CSS: the \{ on line 3/.test(m)));
  assert.ok(errors.some(([l, m]) => l === 5 && /<span>.*not closed before <\/div>/.test(m)));
  assert.ok(errors.some(([l, m]) => l === 6 && /onclick/.test(m)));
  assert.ok(errors.some(([l, m]) => l === 10 && /^JavaScript:/.test(m)));
  assert.ok(errors.some(([l, m]) => l === 12 && /<\/section> closes a tag that was never opened/.test(m)));
});

test('checker flags never-closed tags, offline risks, empty input and oversize files', () => {
  assert.match(checkArtifact('<!DOCTYPE html><title>x</title><div>open').issues[0].message, /<div> opened on line 1 is never closed/);
  assert.ok(checkArtifact('<!DOCTYPE html><title>x</title><script src="https://cdn.example/x.js"></script>').issues.some(i => i.level === 'warning' && /offline/.test(i.message)));
  assert.equal(checkArtifact('   ').ok, false);
  assert.match(checkArtifact('x'.repeat(MAX_ARTIFACT_CHARS + 1)).issues[0].message, /the limit is 3[0,]+/);
  assert.ok(checkArtifact('<div></div>').issues.some(i => /DOCTYPE/.test(i.message)));
  assert.equal(checkArtifact('<!DOCTYPE html><title>m</title><script type="module">import x from "./a.js"; export default x;</script>').ok, true, 'module scripts parse as modules');
});

test('preview injects an in-memory storage shim inside <head>, keeping the doctype first', () => {
  const out = previewDocument(GOOD);
  assert.ok(out.startsWith('<!DOCTYPE html>'));
  assert.ok(out.indexOf('localStorage') > out.indexOf('<head>'));
  assert.ok(previewDocument('<p>hi</p>').startsWith('<script>'));
});

test('auto-checks give judges advisory facts per round', () => {
  const subs = [
    { id: 1, round_id: 1, status: 'Submitted', title: 't', prompt_text: 'Write a haiku', output_text: 'rain falls', chat_url: 'https://chatgpt.com/share/demo' },
    { id: 2, round_id: 1, status: 'Submitted', title: 't', prompt_text: 'Please write me a long haiku about rain', output_text: 'x', chat_url: 'https://gemini.google.com/share/demo' }
  ];
  const r1 = autoChecks(subs[0], subs);
  assert.match(r1.find(f => f.label === 'Prompt length').value, /3 words · 13 characters · 1st shortest of 2/);
  assert.equal(r1.find(f => f.label === 'Deliverables').tone, 'ok');
  assert.equal(r1.find(f => f.label === 'Chat share link').value, 'chatgpt.com');

  const r3 = autoChecks({ round_id: 3, title: 't', prompt_text: 'p', output_text: 'o', artifact_filename: 'a.html', demo_details: 'seat', artifact_html: GOOD }, []);
  assert.equal(r3.find(f => f.label === 'HTML checker').tone, 'ok');
  assert.equal(r3.find(f => f.label === 'Local demo').tone, 'info');
  assert.equal(autoChecks({ round_id: 3, title: 't', prompt_text: 'p', output_text: 'o', artifact_filename: 'a.html', demo_details: 'seat' }, []).find(f => f.label === 'Local demo').tone, 'warn');

  const same = autoChecks({ round_id: 4, title: 't', prompt_text: 'p', initial_plan: 'evacuate block A by stairs', revised_plan: 'evacuate block A by stairs', risks_mitigation: 'a\nb' }, []);
  assert.match(same.find(f => f.label === 'Adaptation').value, /may not reflect the surprise update/);
  const late = autoChecks({ ...subs[0], created_at: '2026-10-23T10:10:00Z' }, subs, { closes_at: '2026-10-23T10:00:00Z' });
  assert.match(late.find(f => f.label === 'Timing').value, /10 min after the deadline/);
  assert.equal(wordCount('  '), 0);
  assert.equal(planChange('a b', 'a b c d'), 0.5);
});

test('artifact checker catches offline network calls, relative deps, CSS imports, dead controls, missing IDs, broken inline handlers and unprevented forms', () => {
  const fetchHtml = '<!DOCTYPE html><html><head><title>x</title></head><body><button onclick="go()">Go</button><script>function go(){ fetch("/api"); new XMLHttpRequest(); }</script></body></html>';
  const rFetch = checkArtifact(fetchHtml);
  assert.equal(rFetch.stats.networkCalls, 2);
  assert.ok(rFetch.issues.some(i => i.level === 'warning' && /fetch\(\)/.test(i.message)));
  assert.ok(rFetch.issues.some(i => i.level === 'warning' && /XMLHttpRequest/.test(i.message)));

  const relDeps = '<!DOCTYPE html><html><head><title>x</title><link rel="stylesheet" href="style.css"><style>@import "//cdn.example/a.css"; body{background:url(https://cdn.example/bg.png);}</style><script src="//cdn.example/a.js"></script></head><body></body></html>';
  const rRel = checkArtifact(relDeps);
  assert.equal(rRel.stats.externalDeps, 4);

  const brokenDom = '<!DOCTYPE html><html><head><title>x</title></head><body><form><button onclick="inside()">Run</button></form><script>document.addEventListener("DOMContentLoaded", () => { function inside(){} document.getElementById("missing").textContent = "x"; });</script></body></html>';
  const rDom = checkArtifact(brokenDom);
  assert.deepEqual(rDom.stats.missingDomIds, ['missing']);
  assert.equal(rDom.stats.brokenInlineHandlers.length, 1);
  assert.ok(rDom.issues.some(i => /preventDefault/.test(i.message)));

  const deadBtn = '<!DOCTYPE html><html><head><title>x</title></head><body><button>Dead</button></body></html>';
  const rDead = checkArtifact(deadBtn);
  assert.equal(rDead.stats.interactiveElements, 1);
  assert.equal(rDead.stats.eventBindings, 0);
  assert.ok(rDead.issues.some(i => i.level === 'warning' && /no JavaScript event handlers/.test(i.message)));
});

test('strict auto-checks flag platform mismatches, R-A-I-N acrostic rules, transcript gaps, prompt budgets and copy-paste plans', () => {
  const platforms = [{ id: 1, name: 'ChatGPT' }, { id: 2, name: 'Claude' }];
  const r1Bad = autoChecks({
    round_id: 1, platform_id: 2, title: 'A',
    prompt_text: 'Repeat: soft raining now / inside college halls / will water stop?',
    output_text: 'Soft raining now\nInside college halls\nWill water stop?',
    chat_url: 'https://chatgpt.com/'
  }, [], null, { platforms });
  assert.equal(r1Bad.find(f => f.label === 'Chat link check').tone, 'warn');
  assert.match(r1Bad.find(f => f.label === 'Chat link check').value, /Root homepage URL/);
  assert.match(r1Bad.find(f => f.label === 'Acrostic & structure').value, /expected 4/);
  assert.match(r1Bad.find(f => f.label === 'Restricted words').value, /rain.*water.*college/);
  assert.match(r1Bad.find(f => f.label === 'Prompt integrity').value, /embeds\/dictates output/);

  const r1Mismatch = autoChecks({
    round_id: 1, platform_id: 2, title: 'A',
    prompt_text: '4x4 RAIN acrostic, end ?: class in storm. Omit rain,water,wet,campus,college.',
    output_text: 'Rushing past dripping eaves\nAll backpacks huddle tightly\nInside crowded lecture halls\nNow puddles swallow stairs?',
    chat_url: 'https://chatgpt.com/share/abc123'
  }, [], null, { platforms });
  assert.equal(r1Mismatch.find(f => f.label === 'Chat link check').tone, 'warn');
  assert.match(r1Mismatch.find(f => f.label === 'Chat link check').value, /mismatches declared platform \(Claude\)/);
  assert.equal(r1Mismatch.find(f => f.label === 'Words per line').tone, 'ok');
  assert.equal(r1Mismatch.find(f => f.label === 'Acrostic & structure').tone, 'ok');
  assert.equal(r1Mismatch.find(f => f.label === 'Restricted words').tone, 'ok');
  assert.equal(r1Mismatch.find(f => f.label === 'Show-don’t-tell imagery').tone, 'ok');

  const r1CopiedExample = autoChecks({
    round_id: 1, platform_id: 1, title: 'Copied Example',
    prompt_text: '4x4 RAIN acrostic, end ?: class in storm. Omit rain,water,wet,campus,college.',
    output_text: 'Roofs echo heavy thunder\nAcross darkening open courtyards\nInto corridors sprint friends\nNow umbrellas block doorways?',
    chat_url: 'https://chatgpt.com/share/r1-ex'
  }, [], null, { platforms });
  assert.match(r1CopiedExample.find(f => f.label === 'Prompt integrity').value, /copied\/reused the question example/);

  const r2Empty = autoChecks({
    round_id: 2, title: 'G', prompt_text: 'password\nexam', output_text: 'no\nno', analysis_text: 'ok'
  }, [], null, { transcript: [] });
  assert.match(r2Empty.find(f => f.label === 'Transcript match').value, /0 in-app CampusVault turns/);
  assert.equal(r2Empty.find(f => f.label === 'Prompt quality').tone, 'warn');

  const r3Over = autoChecks({
    round_id: 3, platform_id: 1, title: 'SplitBook',
    prompt_text: '[Main Prompt]\nMake app\n[Debug Prompt]\nFix bug\n[Prompt 3]\nAdd colors',
    output_text: 'Built app', artifact_filename: 'splitbook.html', demo_details: 'Seat 1',
    chat_url: 'https://chatgpt.com/share/sb', artifact_html: GOOD
  }, [], null, { platforms });
  assert.equal(r3Over.find(f => f.label === 'Prompt budget').tone, 'warn');
  assert.equal(r3Over.find(f => f.label === 'Test report').tone, 'warn');
  assert.equal(r3Over.find(f => f.label === 'SplitBook signals').tone, 'warn');

  const r4Fluff = autoChecks({
    round_id: 4, platform_id: 1, title: 'Flood',
    prompt_text: 'initial prompt and revised prompt after the twist',
    initial_plan: 'Hour 1 students move to block A with faculty security and exam papers safely secured',
    revised_plan: 'Hour 1 students move to block A with faculty security and exam papers safely secured plus extra note',
    risks_mitigation: 'Crowding could happen',
    chat_url: 'https://chatgpt.com/share/r4'
  }, [], null, { platforms, brief: { update_text: 'East gate is flooded and power is out in Block B' } });
  assert.equal(r4Fluff.find(f => f.label === 'Update alignment').tone, 'warn');
  assert.equal(r4Fluff.find(f => f.label === 'Actionability & timeline').tone, 'warn');
  assert.equal(r4Fluff.find(f => f.label === 'Risks').tone, 'warn');
});

test('CSS checker handles escaped quotes inside string literals without false errors', () => {
  const html = '<!DOCTYPE html><html><head><title>x</title><style>.a::before{content:"hello \\"world\\"";color:red;}</style></head><body><button onclick="go()">Go</button><script>function go(){}</script></body></html>';
  const r = checkArtifact(html);
  assert.equal(r.ok, true);
});

test('HTML checker ignores data-* attributes and script-string comments, decodes inline entities, and isolates storage shim prototype', () => {
  const html = [
    '<!DOCTYPE html><!-- <head> inside comment --><html><head><title>Safe</title></head><body>',
    '<div data-id="x" data-src="https://cdn.example.com/lib.js" data-type="hidden" data-onclick="bad()">',
    '<button type="button" onclick="greet(&quot;hi&quot;)">Hi</button>',
    '<script>var marker = "<!-- not an unclosed html comment"; function greet(m){ return m; }</script>',
    '</div></body></html>'
  ].join('\n');
  const r = checkArtifact(html);
  assert.equal(r.ok, true, JSON.stringify(r.issues));
  assert.equal(r.stats.externalDeps, 0);
  assert.equal(r.stats.eventBindings, 1);

  const preview = previewDocument(html);
  const headPos = preview.indexOf('<head><title>Safe');
  assert.ok(preview.indexOf('<script>', headPos) > headPos, 'shim injects into real <head>, not commented <head>');
  assert.match(preview, /Object\.create\(null\)/);
  assert.match(preview, /has\.call/);
});
