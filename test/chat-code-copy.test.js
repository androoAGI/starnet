/* node test/chat-code-copy.test.js — fenced COMMS blocks are independently copyable.

   A message-level copy control already existed, but fenced code rendered as a bare .md-pre span. That made
   a response with several sections all-or-nothing: users had to drag-select a single code block manually.
   Lock the renderer, exact-block targeting, accessible control, and styled top-right affordance together. */
'use strict';
const A = require('./_assert.js');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'frontend/app/chat.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'frontend/css/comms.css'), 'utf8');

function extract(name) {
  const m = new RegExp('(  function ' + name + '\\([\\s\\S]*?\\n  \\})').exec(src);
  A.ok(m, 'chat.js still defines ' + name + '()');
  return m[1];
}

const escapeOwner = require('../frontend/js/util.js');
A.ok(typeof escapeOwner.esc === 'function', 'the production escape owner is loaded');
// eslint-disable-next-line no-new-func
const relSrc = /  const REL_PATH = [^\n]*;/.exec(src);
A.ok(relSrc, 'chat.js still defines REL_PATH (relative file links)');
const renderMarkdown = new Function('U',
  relSrc[0] + '\n' + extract('escapeHtml') + '\n' + extract('linkify') + '\n' +
  extract('mdInline') + '\n' + extract('hostOf') + '\n' + extract('linkHostNote') + '\n' + extract('appFileRef') + '\n' + extract('fileRefLink') + '\n' + extract('fileRefImage') + '\n' + extract('reportInline') + '\n' + extract('renderFence') + '\n' + extract('renderMarkdown') +
  '\nreturn renderMarkdown;'
)(escapeOwner);
const html = renderMarkdown('Before\n```js\nconst one = "<one>";\n```\nBetween\n```\nsecond();\n```\nAfter');
A.eq((html.match(/class="md-pre-wrap"/g) || []).length, 2, 'each fenced section gets its own wrapper');
A.eq((html.match(/class="md-copy"/g) || []).length, 2, 'each fenced section gets its own copy button');
A.eq((html.match(/aria-label="Copy code block"/g) || []).length, 2, 'each block copy control has an accessible name');
A.ok(/<span class="md-pre">const one = &quot;&lt;one&gt;&quot;;<\/span>/.test(html), 'code remains escaped inside its exact block');
A.ok(/<span class="md-pre">second\(\);<\/span>/.test(html), 'neighboring code stays in a separate exact block');
A.ok(!/>js<\/span>/.test(html), 'the fence language marker is not copied as code');

const clickBody = extract('init');
A.ok(/closest\('\.md-copy'\)/.test(clickBody), 'the delegated transcript handler recognizes block copy controls');
A.ok(/closest\('\.md-pre-wrap'\)[\s\S]*?querySelector\('\.md-pre'\)/.test(clickBody), 'a block button resolves text only inside its own wrapper');
A.ok(/copyText\(codeEl\.textContent \|\| ''\)/.test(clickBody), 'the clipboard receives the exact rendered code text');
A.ok(/showCopyResult\(codeBtn, ok\)/.test(clickBody), 'the block reports clipboard success or failure truthfully');

A.ok(/\.md-pre-wrap\s*\{[^}]*position:\s*relative/.test(css), 'the code wrapper anchors its control');
A.ok(/\.md-copy\s*\{[^}]*position:\s*absolute[^}]*top:\s*4px[^}]*right:\s*5px/.test(css), 'the copy button sits at the block top-right');
A.ok(/\.md-copy\.copy-failed/.test(css), 'clipboard failure has a visible state');


const report=renderMarkdown('# Result\n\n| Task | Status |\n|---|---|\n| Save | PASS |\n\n1. Inspect\n   - Keep receipt\n2. Retry\n\n> Incomplete\n\n[Evidence](https://example.com/evidence)');
// A literal lookbehind makes the ENTIRE Chat module unparseable in older WebKit.
A.ok(!src.includes('(?<!') && !src.includes('(?<='), 'Chat has no lookbehind syntax boot dependency');
for (const row of ['| a\\|b | c |', 'a\\|b | c']) {
  const table = renderMarkdown('| First | Second |\n|---|---|\n' + row);
  A.ok(table.includes('<td>a|b</td><td>c</td>'), 'escaped pipes stay within a cell: ' + row);
}
const slashTable = renderMarkdown('| First | Second | Third |\n|---|---|---|\n| a\\\\|b | | <img onerror=x> |');
A.ok(slashTable.includes('<td>a\\|b</td><td></td><td>&lt;img onerror=x&gt;</td>'), 'backslashes, empty cells and hostile text retain prior rendering');
A.ok(report.includes('<table'), 'report table is semantic');
A.ok(report.includes('<ol') && /<li>Inspect[\s\S]*<ul/.test(report), 'ordered list preserves nested bullet hierarchy');
A.ok(report.includes('<blockquote'), 'quote is semantic');
A.ok(report.includes('>Evidence</a>'), 'named link label is rendered');
const hostile=renderMarkdown('<img src=x onerror=alert(1)>\n[attack](javascript:alert(1))\n`<script>`');
A.ok(!/<img|<script|href="javascript:/.test(hostile), 'untrusted HTML and dangerous protocols stay inert');
const copySource = new Function(extract('messageCopyText') + '\nreturn messageCopyText;')();
const rawReport = '| Task | Status |\n|---|---|\n| Save | PASS |\n\n1. Inspect\n   - Keep\n\n[Evidence](https://example.com)';
A.eq(copySource({__proseSource:rawReport,textContent:'TaskStatusSavePASS✓'}),rawReport,'message copy retains report delimiters and excludes UI controls');
A.eq(copySource({__proseSource:'',textContent:'✓'}),'','empty prose does not copy controls');
A.eq(copySource({textContent:'Commander plain text'}),'Commander plain text','ordinary messages retain text fallback');
A.ok(/bodyEl\.__proseSource = raw/.test(extract('renderProse')),'streamed and restored rendering retain source');
A.ok(/messageCopyText\(bodyEl\)/.test(clickBody),'message button uses the source-preserving copy path');
// Exercise the public renderer too: its fast-path marker gate must agree with the
// block parser, for both streamed prose and restored history.
const markerSource = /const MD_MARKERS = [^;]+;/.exec(src)[0];
const renderProse = new Function('renderMarkdown', 'hydrateFileRefs', markerSource + '\n' + extract('keepVisuals') + '\n' + extract('reuseVisuals') + '\n' + extract('renderProse') + '\nreturn renderProse;')(renderMarkdown, () => {});
for (const marker of ['+', '-', '*', '1.', '1)']) {
  for (const gap of [' ', '\t']) {
    const raw = marker + gap + 'First\n' + marker + gap + 'Second';
    const body = { textContent: '', innerHTML: '' };
    renderProse(body, raw);
    A.eq((body.innerHTML.match(/<li>/g) || []).length, 2, 'public prose renderer recognizes ' + JSON.stringify(marker + gap));
    A.eq(copySource(body), raw, 'list copy preserves the original marker and spacing');
  }
}
const loose = renderMarkdown('Intro\n\n1. **First** details\n\n2. Second\n\n3. Third\n\nConclusion');
A.eq((loose.match(/<ol /g)||[]).length,1,'blank-separated ordered items share one semantic list');
A.eq((loose.match(/<li>/g)||[]).length,3,'loose list retains every item');
A.ok(!/<\/ol>\n|\n<ol/.test(loose),'block boundaries do not emit pre-wrap whitespace rows');
A.ok(loose.startsWith('<span class="md-p">Intro</span>'),'intro has its own paragraph');
A.ok(loose.endsWith('<span class="md-p">Conclusion</span>'),'closing prose stays outside the list');
const nestedLoose=renderMarkdown('1. Parent\n\n   - Child\n\n   - Sibling\n\n2. Next');
A.ok(/<li>Parent<ul[\s\S]*<li>Child<\/li><li>Sibling<\/li><\/ul><\/li><li>Next/.test(nestedLoose),'blank lines retain nested list ownership');
const mixed=renderMarkdown('- Bullet\n\n1. Number\n\nParagraph\nline two\n\n\n## Heading');
A.ok(mixed.includes('</ul><ol'),'switching list type starts a separate list');
A.ok(mixed.includes('<span class="md-p">Paragraph\nline two</span>'),'intentional paragraph line breaks survive');
A.ok(!mixed.includes('\n\n'),'extra blank separators do not add empty rendered rows');
const whitespaceCode=renderMarkdown('Before\n\n```\n  one\n\n\n  two\n```\n\nAfter');
A.ok(whitespaceCode.includes('<span class="md-pre">  one\n\n\n  two</span>'),'code indentation and empty lines remain exact');
A.eq(renderMarkdown('1. One\r\n\r\n2. Two'),renderMarkdown('1. One\n\n2. Two'),'CRLF lists match LF lists');
for (const separator of ['\n\n', '\r\n\r\n', '\n   \n']) {
  const raw = 'First paragraph' + separator + 'Second paragraph';
  const body = { textContent: '', innerHTML: '' };
  renderProse(body, raw);
  A.eq((body.innerHTML.match(/class="md-p"/g) || []).length, 2, 'plain prose uses the same paragraph structure: ' + JSON.stringify(separator));
  A.eq(copySource(body), raw, 'paragraph copy preserves original line endings and spaces');
}
A.report('chat-report-structure');
