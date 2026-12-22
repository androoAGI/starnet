/* node test/page-cascade-helper.test.js — the reader the layout tests trust, on small pages worked out by hand.

   helpers/page-cascade.js says what one element is really given on the page. Where it is wrong, a layout test passes on a
   page that is broken. So what it claims to know is checked here, and what it does not know it must say, never guess. */
'use strict';
const A = require('./_assert.js');
const { openPage } = require('./helpers/page-cascade.js');

const read = (css, body, win) => {
  const page = openPage(Object.assign({ w: 1440, h: 900 }, win), { css, html: '<!doctype html><html><head></head><body>' + body + '</body></html>' });
  return Object.assign(page, { x: page.find('#x') });
};
const X = '<p id="x" class="a b">text</p>', IN = '<div class="p">' + X + '</div>';

/* ---- which declaration wins: [what, css, markup, property, value, window] ---- */
const CASES = [
  ['of two equal rules, the later', '.a{color:red}.a{color:blue}', X, 'color', 'blue'],
  ['an id beats two classes', '#x{color:red}.a.b{color:blue}', X, 'color', 'red'],
  ['!important beats an id', '.a{color:red!important}#x{color:blue}', X, 'color', 'red'],
  [':where() weighs nothing', '.a{color:red}:where(#x){color:blue}', X, 'color', 'red'],
  [':is() weighs as much as its strongest, whichever fits', ':is(#y,.a){color:red}.a.b{color:blue}', X, 'color', 'red'],
  ['a rule in a rule', '.p{color:red;& .a{color:blue}}', IN, 'color', 'blue'],
  ['& after its parent', '.a{.p &{color:blue}}.a{color:red}', IN, 'color', 'blue'],
  ['> is a parent, not an ancestor', 'body > .a{color:red}', IN, 'color', null],
  ['a pseudo-element is another box', '.a::before{width:9px}', X, 'width', null],
  [':has() with a chain of its own', '.p:has(> .q > .r) .a{color:red}', '<div class="p"><i class="q"><b class="r"></b></i>' + X + '</div>', 'color', 'red'],
  [':has() looks inside, not above', '.p:has(.out .a) .a{color:red}', '<div class="out">' + IN + '</div>', 'color', null],
  [':nth-last-child()', 'p:nth-last-child(2){color:red}', X + '<p></p>', 'color', 'red'],
  [':nth-child(n+2)', 'p:nth-child(n+2){color:red}', X + '<p></p>', 'color', null],
  ['a button is :enabled', '#x:enabled{color:red}', '<button id="x"></button>', 'color', 'red'],
  ['until it is :disabled', '#x:enabled{color:red}#x:disabled{color:blue}', '<button id="x" disabled></button>', 'color', 'blue'],
  [':placeholder-shown while the box is empty', '#x:placeholder-shown{color:red}', '<input id="x" placeholder="search">', 'color', 'red'],
  ['and not once it holds a word', '#x:placeholder-shown{color:red}', '<input id="x" placeholder="search" value="plan">', 'color', null],
  // what an element takes from around it
  ['how words break is inherited', '.p{overflow-wrap:anywhere}', IN, 'overflow-wrap', 'anywhere'],
  ['by its old name too', '.p{word-wrap:break-word}', IN, 'overflow-wrap', 'break-word'],
  ['a margin is not', '.p{margin:4px}', IN, 'margin-left', null],
  ['but it can be asked for', '.p{margin:4px}.a{margin:inherit}', IN, 'margin-left', '4px'],
  ['font: inherit takes the size back', '#x{font:inherit}.a{font-size:12px}.p{font-size:20px}', IN, 'font-size', '20px'],
  ['a variable, with a fallback', '.p{--w:7px}.a{width:var(--w,1px);height:var(--h,2px)}', IN, 'width', '7px'],
  ['a variable registered as not inherited', '@property --w{syntax:"*";inherits:false}.p{--w:7px}.a{width:var(--w,1px)}', IN, 'width', '1px'],
  // shorthands
  ['padding-inline is left and right', '.a{padding:1px;padding-inline:5px 6px}', X, 'padding-right', '6px'],
  ['margin-inline-start is left', '.a{margin-inline-start:5px}', X, 'margin-left', '5px'],
  ['border: 0 clears a side', '.a{border-left:3px solid red}.a.b{border:0}', X, 'border-left-width', '0'],
  ['flex: 1 has no width of its own', '.a{flex:1}', X, 'flex-basis', '0px'],
  ['flex-flow wraps', '.a{flex-flow:row wrap}', X, 'flex-wrap', 'wrap'],
  ['container-type after container', '.p{container:rail / inline-size}.p{container-type:normal}@container rail (max-width:200px){.a{color:red}}', IN, 'color', null, { widths: { rail: 100 } }],
  // conditions
  ['@media by window', '@media (max-width:1440px) and (min-height:901px){.a{color:red}}', X, 'color', null],
  ['@media by shape', '@media (min-aspect-ratio:3/2){.a{color:red}}', X, 'color', 'red'],
  ['a touch screen', '@media (hover:hover){.a{color:red}}', X, 'color', null, { touch: true }],
  ['the nearest container', '#o{container-type:inline-size}.p{container-type:inline-size}@container (max-width:200px){.a{color:red}}', '<div id="o"><div id="p" class="p">' + X + '</div></div>', 'color', null, { widths: { o: 100, p: 300 } }],
  ['a container by its name', '#o{container:rail / inline-size}.p{container-type:inline-size}@container rail (max-width:200px){.a{color:red}}', '<div id="o"><div class="p">' + X + '</div></div>', 'color', 'red', { widths: { rail: 100 } }]
];
for (const [what, css, body, prop, want, win] of CASES) {
  const page = read(css, body, win);
  A.eq([page.value(page.x, prop), ...page.unread], [want], what);
}
{
  const page = read('.a:hover{color:red}.p:hover .a{width:9px}', IN);
  A.eq([page.value(page.x, 'color'), page.value(page.x, 'width')], [null, null], 'nothing is hovered at rest');
  page.x.point();
  A.eq([page.value(page.x, 'color'), page.value(page.x, 'width')], ['red', '9px'], 'the pointer hovers an element and what is around it');
}

/* ---- lengths ---- */
{
  const page = read('html{font-size:10px}.p{font-size:20px;letter-spacing:.1em}.a{font-size:.5em;width:calc(50% - 2em);height:clamp(1px,10vh,min(40px,3rem))}', IN), px = (prop, whole) => page.px(page.x, prop, whole);
  A.eq([px('font-size'), px('width', 200), px('height')], [10, 80, 30], 'em, %, rem, vh, calc(), min() and clamp()');
  A.eq(px('letter-spacing'), 2, 'an em that is inherited keeps the size it had where it was set');
  A.eq([page.length(page.x, 'round(down, 17px, 2.5px)'), page.length(page.x, 'round(up, 17px, 2.5px)'), page.length(page.x, 'calc(round(nearest, 17px, 2.5px) * 2)')], [15, 17.5, 35], 'round()');
}

/* ---- what it cannot judge, it says ---- */
for (const [what, css] of [
  ['a container whose width the test did not give', '.p{container-type:inline-size}@container (max-width:200px){.a{color:red}}'],
  ['a container condition of another kind', '.p{container-type:size}@container (max-height:200px){.a{color:red}}'],
  ['a window width in em', '@media (max-width:40em){.a{color:red}}'],
  ['a layer', '@layer skin{.a{color:red}}'],
  ['a state it was not taught', '.a:state(open){color:red}']
]) {
  const page = read(css, IN);
  page.value(page.x, 'color');
  A.eq(page.unread.size, 1, what + ' is said');
}
const refuses = (css, prop, why) => { let said = ''; const page = read(css, X); try { page.px(page.x, prop); } catch (e) { said = e.message; } A.ok(/page-cascade/.test(said), why); };
refuses('.a{width:50%}', 'width', 'a % of something the test did not give');
refuses('.a{width:20ch}', 'width', 'a unit it does not know');
refuses('.a{width:auto}', 'width', 'a word is not a length');
A.report('page-cascade-helper.test');
