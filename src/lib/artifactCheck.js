// Round 3 (Artifact Forge) checker: reads a single-file HTML app and explains problems in plain
// language. It is deterministic and uses no AI, so it does not count as an extra AI platform.
import { parse } from 'acorn';

export const MAX_ARTIFACT_CHARS = 300000;
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
// HTML lets these end tags be omitted, so a missing one is not an error.
const OPTIONAL_END = new Set(['p', 'li', 'dt', 'dd', 'option', 'optgroup', 'tr', 'td', 'th', 'thead', 'tbody', 'tfoot', 'colgroup', 'caption', 'rt', 'rp', 'html', 'head', 'body']);
const JS_TYPES = /^(|text\/javascript|application\/javascript|module|text\/babel-ignored)$/i;
const DATA_SCRIPT_TYPES = /^(application\/(ld\+)?json|importmap|speculationrules)$/i;
const TOKEN = /<!--[\s\S]*?-->|<(script|style)\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1\s*>|<!doctype[^>]*>|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/gi;
const BUILTIN_GLOBALS = new Set([
  'alert', 'confirm', 'prompt', 'print', 'open', 'close', 'focus', 'blur', 'scroll', 'scrollTo', 'scrollBy',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'Number', 'String', 'Boolean', 'Array', 'Object', 'Math', 'Date',
  'JSON', 'RegExp', 'Error', 'encodeURI', 'decodeURI', 'encodeURIComponent', 'decodeURIComponent', 'fetch',
  'history', 'location', 'navigator', 'console', 'eval', 'structuredClone', 'atob', 'btoa'
]);

const ATTR_REGEX_CACHE = new Map();
const attr = (attrs, name) => {
  if (!attrs) return null;
  let re = ATTR_REGEX_CACHE.get(name);
  if (!re) {
    re = new RegExp(`(?:^|[\\s"'/])${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
    ATTR_REGEX_CACHE.set(name, re);
  }
  const m = re.exec(attrs);
  return m ? (m[2] ?? m[3] ?? m[4]) : null;
};

const decodeHtmlEntities = str => String(str || '')
  .replace(/&quot;/g, '"')
  .replace(/&#39;|&#x27;|&apos;/g, "'")
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&');

const isRemoteUrl = url => /^(https?:)?\/\//i.test((url || '').trim());
const isInlineUri = url => /^(data|blob):/i.test((url || '').trim());

/** Check an HTML document. Returns { ok, issues: [{level, line, message}], stats, summary }. */
export function checkArtifact(html) {
  const issues = [];
  const add = (level, line, message) => issues.push({ level, line, message });
  const source = typeof html === 'string' ? html : '';
  const stats = {
    characters: source.length,
    lines: source ? source.split('\n').length : 0,
    scripts: 0,
    styles: 0,
    externalDeps: 0,
    networkCalls: 0,
    interactiveElements: 0,
    eventBindings: 0,
    domQueries: 0,
    missingDomIds: [],
    brokenInlineHandlers: [],
    hasValidation: false,
    hasDecimalFormat: false
  };
  if (!source.trim()) return finish([{ level: 'error', line: null, message: 'Paste your HTML (or load your .html file) first.' }], stats);
  if (source.length > MAX_ARTIFACT_CHARS) add('error', null, `The file is ${source.length.toLocaleString()} characters; the limit is ${MAX_ARTIFACT_CHARS.toLocaleString()}. Remove embedded images or unused code.`);

  const starts = [0];
  for (let i = 0; i < source.length; i++) if (source[i] === '\n') starts.push(i + 1);
  const lineAt = idx => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= idx) lo = mid; else hi = mid - 1; } return lo + 1; };

  const stack = [];
  const htmlIds = new Set();
  const inlineCalls = [];
  const jsContext = {
    declaredGlobals: new Set(),
    domIdRefs: [],
    hasDynamicDom: false,
    hasJsError: false,
    hasSubmitHandler: false,
    hasPreventDefault: false
  };
  let formLine = null;
  let unclosedCommentIdx = -1;
  let prevEnd = 0;
  let m;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(source))) {
    if (m.index > prevEnd && unclosedCommentIdx === -1) {
      const gapIdx = source.slice(prevEnd, m.index).indexOf('<!--');
      if (gapIdx !== -1) unclosedCommentIdx = prevEnd + gapIdx;
    }
    prevEnd = TOKEN.lastIndex;
    const at = m.index;
    const line = lineAt(at);
    if (m[0].startsWith('<!--') || /^<!doctype/i.test(m[0])) continue;
    if (m[1]) {
      const kind = m[1].toLowerCase();
      const body = m[3];
      const bodyLine = lineAt(at + m[0].indexOf('>') + 1);
      if (kind === 'script') {
        stats.scripts++;
        const src = attr(m[2], 'src');
        if (src) {
          if (isRemoteUrl(src)) {
            stats.externalDeps++;
            add('warning', line, `Loads ${src} from the internet. It will fail if the demo laptop is offline.`);
          } else if (!isInlineUri(src)) {
            stats.externalDeps++;
            add('warning', line, `Loads external script "${src}". A single-file app must inline all JavaScript inside <script>.`);
          }
          if (body.trim()) add('warning', line, 'A <script> with src="…" ignores the code written inside it.');
          continue;
        }
        const type = (attr(m[2], 'type') || '').trim();
        if (DATA_SCRIPT_TYPES.test(type)) continue;
        if (!JS_TYPES.test(type)) {
          add('warning', line, `Script type="${type}" does not run natively in browsers without an external transpiler.`);
          continue;
        }
        checkJs(body, bodyLine, type.toLowerCase() === 'module', add, stats, jsContext);
      } else {
        stats.styles++;
        checkCss(body, bodyLine, add, stats);
      }
      continue;
    }
    if (m[4]) {
      const name = m[4].toLowerCase();
      let idx = -1;
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === name) { idx = i; break; }
      }
      if (idx === -1) {
        if (!VOID.has(name)) add('error', line, `</${name}> closes a tag that was never opened. Remove it, or add the missing <${name}> earlier.`);
        continue;
      }
      for (const open of stack.splice(idx).slice(1)) {
        if (!OPTIONAL_END.has(open.name)) add('error', open.line, `<${open.name}> (line ${open.line}) is not closed before </${name}> on line ${line}. Add </${open.name}>.`);
      }
      continue;
    }
    if (m[5]) {
      const name = m[5].toLowerCase();
      const id = attr(m[6], 'id');
      if (id) htmlIds.add(id);
      if (name === 'form') {
        stats.interactiveElements++;
        if (formLine === null) formLine = line;
      } else if (name === 'button' || name === 'select' || name === 'textarea') {
        stats.interactiveElements++;
      } else if (name === 'input' && (attr(m[6], 'type') || '').toLowerCase() !== 'hidden') {
        stats.interactiveElements++;
      }
      checkHandlers(m[6], line, add, stats, inlineCalls, jsContext);
      if (name === 'link') {
        const rel = attr(m[6], 'rel') || '';
        const href = attr(m[6], 'href') || '';
        if (/stylesheet/i.test(rel) && href) {
          if (isRemoteUrl(href)) {
            stats.externalDeps++;
            add('warning', line, `Loads a stylesheet from ${href}. It will not load if the demo laptop is offline.`);
          } else if (!isInlineUri(href)) {
            stats.externalDeps++;
            add('warning', line, `Loads external stylesheet "${href}". Inline CSS inside <style> for a single-file app.`);
          }
        }
      }
      if (name === 'script' || name === 'style') { add('error', line, `<${name}> is never closed. Add </${name}>.`); continue; }
      if (!VOID.has(name) && !m[7]) stack.push({ name, line });
    }
  }
  if (unclosedCommentIdx === -1 && prevEnd < source.length) {
    const tailIdx = source.indexOf('<!--', prevEnd);
    if (tailIdx !== -1) unclosedCommentIdx = tailIdx;
  }
  if (unclosedCommentIdx !== -1) add('error', lineAt(unclosedCommentIdx), 'An HTML comment <!-- is never closed with -->, which hides everything after it.');
  for (const open of stack) if (!OPTIONAL_END.has(open.name)) add('error', open.line, `<${open.name}> opened on line ${open.line} is never closed. Add </${open.name}> where that section should end.`);

  if (!jsContext.hasJsError) {
    for (const call of inlineCalls) {
      if (!BUILTIN_GLOBALS.has(call.fn) && !jsContext.declaredGlobals.has(call.fn)) {
        stats.brokenInlineHandlers.push(`${call.fn}@${call.line}`);
        add('warning', call.line, `on${call.event} calls "${call.fn}()", which is not defined in global <script> scope (check spelling or move out of DOMContentLoaded/module).`);
      }
    }
    if (!jsContext.hasDynamicDom) {
      const seenMissing = new Set();
      for (const ref of jsContext.domIdRefs) {
        if (!htmlIds.has(ref.id) && !seenMissing.has(ref.id)) {
          seenMissing.add(ref.id);
          stats.missingDomIds.push(ref.id);
          add('warning', ref.line, `JavaScript references #${ref.id}, but no element with id="${ref.id}" exists in the HTML.`);
        }
      }
    }
  }

  if (stats.interactiveElements > 0 && stats.eventBindings === 0) {
    add('warning', null, 'Found buttons/inputs/forms, but no JavaScript event handlers (onclick, oninput, onsubmit, or addEventListener). Controls may not respond.');
  } else if (stats.eventBindings === 0) {
    add('info', null, 'No interactive event handlers detected (onclick, oninput, onsubmit, or addEventListener).');
  }
  if (formLine !== null && !jsContext.hasPreventDefault && !jsContext.hasSubmitHandler) {
    add('warning', formLine, 'A <form> without event.preventDefault() or an onsubmit handler may reload the page and clear results.');
  }

  if (!/^\s*<!doctype html>/i.test(source)) add('warning', 1, 'Start the file with <!DOCTYPE html> so browsers use standards mode.');
  if (!/<title\b/i.test(source)) add('info', null, 'Add a <title> so the browser tab shows your app’s name.');
  if (!/<meta[^>]+name\s*=\s*["']?viewport/i.test(source)) add('info', null, 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> so it works on phones.');
  return finish(issues, stats);
}

function walkAst(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    const val = node[key];
    if (Array.isArray(val)) for (const item of val) walkAst(item, visit);
    else if (val && typeof val.type === 'string') walkAst(val, visit);
  }
}

const memberName = node => (node?.type === 'Identifier' ? node.name : node?.type === 'Literal' ? String(node.value) : null);

function collectGlobalIds(pat, out) {
  if (!pat) return;
  if (pat.type === 'Identifier') out.add(pat.name);
  else if (pat.type === 'ArrayPattern') pat.elements.forEach(e => collectGlobalIds(e, out));
  else if (pat.type === 'ObjectPattern') pat.properties.forEach(p => collectGlobalIds(p.value || p.argument, out));
  else if (pat.type === 'AssignmentPattern') collectGlobalIds(pat.left, out);
  else if (pat.type === 'RestElement') collectGlobalIds(pat.argument, out);
}

function checkJs(code, firstLine, isModule, add, stats, ctx) {
  if (!code.trim()) return;
  let ast;
  try {
    ast = parse(code, { ecmaVersion: 'latest', sourceType: isModule ? 'module' : 'script', allowHashBang: true, locations: true });
  } catch (error) {
    ctx.hasJsError = true;
    const line = firstLine + (error.loc?.line ?? 1) - 1;
    add('error', line, `JavaScript: ${error.message.replace(/\s*\(\d+:\d+\)$/, '')}. Check line ${line} and the line just before it (missing bracket, quote or comma?).`);
    return;
  }

  if (!isModule) {
    for (const stmt of ast.body) {
      if ((stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') && stmt.id?.name) ctx.declaredGlobals.add(stmt.id.name);
      else if (stmt.type === 'VariableDeclaration') for (const d of stmt.declarations) collectGlobalIds(d.id, ctx.declaredGlobals);
    }
  }

  walkAst(ast, node => {
    const line = firstLine + (node.loc?.start.line ?? 1) - 1;
    if (node.type === 'ImportDeclaration' && typeof node.source?.value === 'string') {
      const dep = node.source.value;
      stats.externalDeps++;
      add('warning', line, isRemoteUrl(dep)
        ? `Imports remote module "${dep}", which will fail if the demo laptop is offline.`
        : `Imports external module "${dep}". A single-file app should inline all JavaScript.`);
    } else if (node.type === 'ImportExpression' && node.source?.type === 'Literal' && typeof node.source.value === 'string') {
      const dep = node.source.value;
      stats.externalDeps++;
      add('warning', line, isRemoteUrl(dep)
        ? `Dynamically imports remote module "${dep}", which will fail offline.`
        : `Dynamically imports external module "${dep}". A single-file app should inline all JavaScript.`);
    } else if (node.type === 'NewExpression' && node.callee?.type === 'Identifier' && /^(XMLHttpRequest|WebSocket|EventSource)$/.test(node.callee.name)) {
      stats.networkCalls++;
      add('warning', line, `Uses new ${node.callee.name}() to make network requests, which will fail offline.`);
    } else if (node.type === 'AssignmentExpression' && node.left?.type === 'MemberExpression') {
      const obj = node.left.object;
      const prop = memberName(node.left.property);
      if (obj?.type === 'Identifier' && /^(window|globalThis|self)$/.test(obj.name) && prop) ctx.declaredGlobals.add(prop);
      if (prop && /^on[a-z]+$/.test(prop)) {
        stats.eventBindings++;
        if (prop === 'onsubmit') ctx.hasSubmitHandler = true;
      }
      if (prop === 'innerHTML' || prop === 'outerHTML' || prop === 'id') ctx.hasDynamicDom = true;
    } else if (node.type === 'CallExpression') {
      if (node.callee?.type === 'Identifier') {
        const fn = node.callee.name;
        if (fn === 'fetch') {
          stats.networkCalls++;
          add('warning', line, 'Uses fetch() to make network requests, which will fail offline.');
        } else if (/^(isNaN|isFinite|parseFloat|parseInt|Number)$/.test(fn)) {
          stats.hasValidation = true;
        }
      } else if (node.callee?.type === 'MemberExpression') {
        const obj = node.callee.object;
        const prop = memberName(node.callee.property);
        if (obj?.type === 'Identifier' && /^(window|globalThis|self)$/.test(obj.name) && prop === 'fetch') {
          stats.networkCalls++;
          add('warning', line, 'Uses fetch() to make network requests, which will fail offline.');
        } else if (obj?.type === 'Identifier' && obj.name === 'navigator' && prop === 'sendBeacon') {
          stats.networkCalls++;
          add('warning', line, 'Uses navigator.sendBeacon() to make network requests, which will fail offline.');
        } else if (prop === 'addEventListener' || prop === 'attachEvent') {
          stats.eventBindings++;
          if (node.arguments[0]?.type === 'Literal' && node.arguments[0].value === 'submit') ctx.hasSubmitHandler = true;
        } else if (prop === 'preventDefault') {
          ctx.hasPreventDefault = true;
        } else if (prop === 'toFixed') {
          stats.hasDecimalFormat = true;
        } else if (/^(isNaN|isFinite|max|min)$/.test(prop || '') || /^(checkValidity|reportValidity)$/.test(prop || '')) {
          stats.hasValidation = true;
        } else if (/^(createElement|insertAdjacentHTML|write|writeln)$/.test(prop || '')) {
          ctx.hasDynamicDom = true;
        } else if (prop === 'getElementById' || prop === 'querySelector' || prop === 'querySelectorAll' || /^getElementsBy/.test(prop || '')) {
          stats.domQueries++;
          const arg = node.arguments[0];
          if (arg?.type === 'Literal' && typeof arg.value === 'string') {
            if (prop === 'getElementById') ctx.domIdRefs.push({ id: arg.value, line });
            else if ((prop === 'querySelector' || prop === 'querySelectorAll') && /^#[a-zA-Z_][\w-]*$/.test(arg.value.trim())) {
              ctx.domIdRefs.push({ id: arg.value.trim().slice(1), line });
            }
          }
        }
      }
    } else if (node.type === 'BinaryExpression' && /^(<=|>=|<|>|===|!==)$/.test(node.operator)) {
      if ((node.left?.type === 'Literal' && node.left.value === 0) || (node.right?.type === 'Literal' && node.right.value === 0)) {
        stats.hasValidation = true;
      }
    }
  });
}

function checkHandlers(attrs, line, add, stats, inlineCalls, ctx) {
  const re = /(?:^|[\s"'/])on([a-z]+)\s*=\s*("([^"]*)"|'([^']*)'|([^\s>]+))/gi;
  let m;
  while ((m = re.exec(attrs || ''))) {
    stats.eventBindings++;
    const event = m[1].toLowerCase();
    const code = decodeHtmlEntities(m[3] ?? m[4] ?? m[5]);
    if (event === 'submit') {
      ctx.hasSubmitHandler = true;
      if (/preventDefault\s*\(|return\s+false\b/.test(code)) ctx.hasPreventDefault = true;
    }
    try {
      const ast = parse(`(function(event){\n${code}\n})`, { ecmaVersion: 'latest' });
      walkAst(ast, node => {
        if (node.type === 'CallExpression' && node.callee?.type === 'Identifier') {
          inlineCalls.push({ fn: node.callee.name, event, line });
        }
      });
    } catch (error) {
      add('error', line, `JavaScript in on${m[1]}="…": ${error.message.replace(/\s*\(\d+:\d+\)$/, '')}.`);
    }
  }
}

function checkCss(css, firstLine, add, stats) {
  const open = [];
  let line = firstLine;
  let stripped = '';
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === '\n') { line++; stripped += '\n'; continue; }
    if (c === '/' && css[i + 1] === '*') {
      const end = css.indexOf('*/', i + 2);
      if (end === -1) { add('error', line, 'A CSS comment /* is never closed with */.'); return; }
      const commentLines = (css.slice(i, end).match(/\n/g) || []).length;
      line += commentLines;
      stripped += '\n'.repeat(commentLines);
      i = end + 1;
      continue;
    }
    stripped += c;
    if (c === '"' || c === "'") {
      let end = -1;
      for (let j = i + 1; j < css.length; j++) {
        if (css[j] === '\\') { j++; continue; }
        if (css[j] === '\n') { line++; }
        if (css[j] === c) { end = j; break; }
      }
      if (end === -1) { add('error', line, 'A CSS string is missing its closing quote.'); return; }
      stripped += css.slice(i + 1, end + 1);
      i = end;
      continue;
    }
    if (c === '{') open.push(line);
    if (c === '}') { if (!open.length) add('error', line, 'CSS: there is an extra } with no matching {.'); else open.pop(); }
  }
  for (const l of open) add('error', l, `CSS: the { on line ${l} is never closed with }.`);

  const importRe = /@import\s+(?:url\(\s*)?['"]?([^'")\s;]+)['"]?\)?/gi;
  let im;
  while ((im = importRe.exec(stripped))) {
    const dep = im[1];
    if (!isInlineUri(dep)) {
      stats.externalDeps++;
      const l = firstLine + (stripped.slice(0, im.index).match(/\n/g) || []).length;
      add('warning', l, isRemoteUrl(dep)
        ? `CSS @import loads ${dep} from the internet. It will fail offline.`
        : `CSS @import loads external file "${dep}". Inline all CSS for a single-file app.`);
    }
  }
  const urlRe = /url\(\s*['"]?((?:https?:)?\/\/[^)'"\s]+)['"]?\s*\)/gi;
  let um;
  while ((um = urlRe.exec(stripped))) {
    const l = firstLine + (stripped.slice(0, um.index).match(/\n/g) || []).length;
    if (/^\s*@import\b/i.test(stripped.slice(Math.max(0, um.index - 20), um.index))) continue;
    stats.externalDeps++;
    add('warning', l, `CSS url(${um[1]}) loads an external internet resource, which will fail offline.`);
  }
}

function finish(issues, stats) {
  const order = { error: 0, warning: 1, info: 2 };
  issues.sort((a, b) => order[a.level] - order[b.level] || (a.line ?? 1e9) - (b.line ?? 1e9));
  const errors = issues.filter(i => i.level === 'error').length;
  const warnings = issues.filter(i => i.level === 'warning').length;
  return {
    ok: errors === 0,
    issues,
    stats,
    summary: errors ? `${errors} problem${errors > 1 ? 's' : ''} to fix${warnings ? `, ${warnings} warning${warnings > 1 ? 's' : ''}` : ''}.`
      : warnings ? `No errors found. ${warnings} warning${warnings > 1 ? 's' : ''} worth a look.` : 'No problems found.'
  };
}

/**
 * Prepare HTML for the sandboxed preview. The iframe has no same-origin access (so a team's code
 * can never read the portal's session), which makes localStorage throw; give the app an in-memory
 * stand-in instead so common "save to localStorage" apps still run.
 */
export function previewDocument(html) {
  const shim = '<script>(function(){function S(){var d=Object.create(null),has=Object.prototype.hasOwnProperty;return{getItem:function(k){return has.call(d,k)?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d=Object.create(null)},key:function(i){return Object.keys(d)[i]||null},get length(){return Object.keys(d).length}}}["localStorage","sessionStorage"].forEach(function(n){try{window[n].length}catch(e){Object.defineProperty(window,n,{value:S(),configurable:true})}})})();</script>';
  const source = html || '';
  const tagOrComment = /<!--[\s\S]*?-->|<(head)\b[^>]*>/gi;
  let match;
  while ((match = tagOrComment.exec(source))) {
    if (match[1]) {
      return source.slice(0, match.index + match[0].length) + shim + source.slice(match.index + match[0].length);
    }
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(source);
  if (doctype) return doctype[0] + shim + source.slice(doctype[0].length);
  return shim + source;
}
