/* STARNET — comms-visual.js : PICTURES IN A REPLY (Andrew 11-30: "the model should be more free to paint the picture of the
   output however it needs through charts graphs etc.").

   An agent reply may carry a fenced block whose info string is `visual`:

       ```visual
       <div class="stats"><div class="stat"><b>1</b><span>change on main</span></div></div>
       ```

   COMMS draws it inside the reply: the block's HTML / inline SVG goes into a SHADOW ROOT on the block's own element, dressed
   by a small kit of parts (stat tiles, bars, a timeline, tags, cards) in the station's look. The shadow root scopes every
   style both ways (the picture cannot restyle COMMS, COMMS cannot bleed into it) while the theme's custom properties and the
   VT323 face still inherit, so a theme change re-colours a picture already drawn. Any other fence (```html included) stays a
   code block: a model showing CODE never has it rendered.

   WHY NOT AN IFRAME. A srcdoc frame inherits the app page's script policy (script-src 'self' + nonce), so it can run no
   script, not even its own height reporter, and a separately served frame document would meet the desktop shell's CSP the
   same way. Pictures need no script: HTML, CSS and SVG draw every chart a reply needs.

   CONTAINMENT. Agent text can be steered by a page the agent read, so the markup is rebuilt from an ALLOWLIST, never
   inserted as given: DOMParser (inert: nothing runs, nothing loads) → only listed elements and attributes are copied into
   the shadow root. Dropped: <script>, <iframe>, <object>, <link>, <meta>, <form> and every control, every on* handler, every
   href / src / xlink:href / action (no link to click, nothing to load: a data:image <img> is the one picture source), and any
   url( / @import / expression( / behavior in a style. The host is `contain: layout paint` + overflow hidden, so even a
   position:fixed piece stays inside its own box and cannot cover the app's controls.

   Pure DOM building, no network. chat.js renders the fence through CommsVisual.fence(lines, closed) and calls
   CommsVisual.hydrate(root) wherever it hydrates file refs; both are guarded by `typeof CommsVisual`, so sliced-renderer tests
   that load chat.js alone keep the plain code block. */
'use strict';
const CommsVisual = (() => {
  const MAX_SRC = 60000;   // a picture's source, in characters: past this it stays a code block

  // the one HTML encoder (frontend/js/util.js U.esc, loaded first by index.html); node tests load it the same way
  const esc = s => (typeof U !== 'undefined' ? U : require('../js/util.js')).esc(s);
  // a stable key per source, so a re-render can keep the picture it already drew
  function keyOf(src) { let h = 5381; const s = String(src); for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36) + '-' + s.length; }

  /* the markup for one ```visual block: the source rides along as the fallback text (a surface that never hydrates shows
     it as code); closed=false while the reply is still streaming it: a quiet placeholder, never a half-drawn picture */
  function fence(lines, closed) {
    const src = Array.isArray(lines) ? lines.join('\n') : String(lines || '');
    if (!closed) return '<span class="md-vis md-vis-pending" aria-label="Drawing a picture"><span class="md-vis-wait">drawing…</span></span>';
    if (!src.trim() || src.length > MAX_SRC) return '<span class="md-pre-wrap"><span class="md-pre">' + esc(src) + '</span></span>';
    return '<span class="md-vis" role="img" aria-label="Picture from the agent" data-vis-key="' + keyOf(src) + '">'
      + '<span class="md-vis-src md-pre">' + esc(src) + '</span></span>';
  }

  /* THE ALLOWLIST. HTML for layout and text, SVG for charts. Attribute values are copied as text (setAttribute), never
     parsed as markup. */
  const HTML_TAGS = new Set(['div', 'span', 'p', 'b', 'strong', 'i', 'em', 'u', 's', 'small', 'sub', 'sup', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td', 'caption', 'colgroup', 'col', 'time', 'code', 'pre',
    'blockquote', 'figure', 'figcaption', 'section', 'header', 'footer', 'mark', 'abbr', 'meter', 'progress', 'details', 'summary', 'img', 'style']);
  const SVG_TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'title', 'desc', 'defs',
    'lineargradient', 'radialgradient', 'stop', 'clippath', 'mask', 'pattern', 'marker', 'symbol']);
  const ATTRS = new Set(['class', 'style', 'title', 'colspan', 'rowspan', 'datetime', 'value', 'min', 'max', 'low', 'high', 'optimum', 'open', 'width', 'height',
    'alt', 'role', 'aria-label', 'viewbox', 'preserveaspectratio', 'd', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'points', 'fill',
    'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin',
    'opacity', 'transform', 'text-anchor', 'dominant-baseline', 'alignment-baseline', 'font-size', 'font-family', 'letter-spacing', 'dx', 'dy', 'rotate',
    'offset', 'stop-color', 'stop-opacity', 'gradientunits', 'gradienttransform', 'x1', 'cliprule', 'clip-path', 'mask', 'marker-start', 'marker-mid',
    'marker-end', 'markerwidth', 'markerheight', 'refx', 'refy', 'orient', 'patternunits', 'id', 'vector-effect', 'pathlength', 'start', 'reversed']);
  const BAD_CSS = /url\s*\(|@import|expression\s*\(|behavior\s*:|-moz-binding|javascript:/i;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  // a reference inside an SVG attribute may only point inside the picture: fill="url(#g)" yes, url(http://…) never
  const localRef = v => !/url\s*\(/i.test(v) || /^\s*url\(\s*['"]?#[\w-]+['"]?\s*\)\s*$/i.test(v);

  function cleanCss(text) { return BAD_CSS.test(text) ? '' : String(text); }

  function copy(node, doc, inSvg) {
    if (node.nodeType === 3) return doc.createTextNode(node.nodeValue);
    if (node.nodeType !== 1) return null;
    const tag = node.localName.toLowerCase();
    const svg = inSvg || tag === 'svg';
    if (!(svg ? SVG_TAGS.has(tag) || (inSvg && tag === 'style') : HTML_TAGS.has(tag))) {
      // an unknown wrapper keeps its text-bearing children; script / style-less containers of code are dropped whole
      if (/^(script|iframe|object|embed|link|meta|base|form|input|button|select|textarea|frame|frameset|noscript|template|canvas|video|audio|source|track|foreignobject|use|image|a|animate|set|animatetransform|animatemotion)$/.test(tag)) return null;
      const frag = doc.createDocumentFragment();
      for (const c of node.childNodes) { const k = copy(c, doc, inSvg); if (k) frag.appendChild(k); }
      return frag;
    }
    if (tag === 'style') { const s = doc.createElement('style'); s.textContent = cleanCss(node.textContent || ''); return s; }
    const el = svg ? doc.createElementNS(SVG_NS, node.localName) : doc.createElement(tag);
    for (const a of Array.from(node.attributes)) {
      const n = a.name.toLowerCase(), v = a.value;
      if (n === 'src') { if (tag === 'img' && /^data:image\/(png|gif|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i.test(v)) el.setAttribute('src', v); continue; }
      if (!ATTRS.has(n) || n.startsWith('on')) continue;
      if (n === 'style' && BAD_CSS.test(v)) continue;
      if (svg && !localRef(v)) continue;
      if (n === 'id') { el.setAttribute('id', 'v-' + String(v).replace(/[^\w-]/g, '')); continue; }
      el.setAttribute(a.name, v);
    }
    // ids are namespaced (above) so url(#id) references are rewritten to match
    if (svg) for (const n of ['fill', 'stroke', 'clip-path', 'mask', 'marker-start', 'marker-mid', 'marker-end']) {
      const v = el.getAttribute(n); if (v && /url\(\s*['"]?#/.test(v)) el.setAttribute(n, v.replace(/#([\w-]+)/, '#v-$1'));
    }
    for (const c of node.childNodes) { const k = copy(c, doc, svg); if (k) el.appendChild(k); }
    return el;
  }

  function sanitize(src, doc) {
    const parsed = new DOMParser().parseFromString('<!doctype html><html><body>' + String(src) + '</body></html>', 'text/html');
    const frag = doc.createDocumentFragment();
    for (const c of parsed.body.childNodes) { const k = copy(c, doc, false); if (k) frag.appendChild(k); }
    return frag;
  }

  /* THE KIT (Andrew 12-01: "still looks quite cheap … make it cleaner"). ONE matte panel per picture, the house glass
     recipe (dark fill, 1px phosphor hairline, 10 px radius); inside it nothing is boxed again: sections part on hairlines,
     stats are one row of figures split by hairlines, bars are thin rules on a shared label column, cards are cells of one
     ruled grid. Text is the reply's own --text at full or muted strength; phosphor is the data, gold what needs the
     Commander, dim what is quiet. Nothing under ~14 px (.875em of the reply's 16-17 px). Every colour is the live theme's
     (inherited custom properties). Class names are the vocabulary the [PICTURES] note teaches the model. */
  const KIT = ':host{display:block;contain:layout paint;overflow:hidden;position:relative;'
    + '--line:rgba(var(--ph-rgb),.13);--mute:color-mix(in srgb,var(--text,currentColor) 60%,transparent);'
    + 'color:var(--text,inherit);font:inherit;line-height:1.35;white-space:normal;border-radius:10px;'
    /* COMMS breaks reply text anywhere (overflow-wrap:anywhere) and that inherits: a picture breaks only between words */
    + 'overflow-wrap:normal;word-break:normal}'
    /* the panel is the inner body, not :host: COMMS' own rules on the host span outrank :host and zeroed its padding */
    + '.md-vis-body{background:linear-gradient(rgba(var(--ph-rgb),.035),rgba(var(--ph-rgb),.015)),rgba(0,0,0,.34);'
    + 'border:1px solid rgba(var(--ph-rgb),.2);border-radius:10px;padding:14px 16px 15px;overflow-x:auto}'
    + '*{box-sizing:border-box}'
    + 'h1,h2,h3,h4,h5,h6{margin:0 0 10px;font-weight:400;font-size:.875em;letter-spacing:1.6px;text-transform:uppercase;color:var(--mute)}'
    + '.md-vis-body>:is(h1,h2,h3,h4,h5,h6):not(:first-child){margin-top:16px;padding-top:13px;border-top:1px solid var(--line)}'
    /* two parts with no heading between them still part on a hairline (stats then bars, never touching) */
    + '.md-vis-body>:not(h1,h2,h3,h4,h5,h6)+:is(.stats,.bars,.timeline,.grid,.card,.split,table,svg,figure){margin-top:14px;padding-top:14px;border-top:1px solid var(--line)}'
    + '.md-vis-body>:not(h1,h2,h3,h4,h5,h6)+.grid{padding-top:0}'
    + 'p{margin:0 0 8px}.dim{color:var(--mute)}.ph{color:var(--ph)}.gold{color:var(--gold)}.bright{color:var(--ph-bright)}'
    + 'b,strong{font-weight:400;color:var(--ph-bright)}'
    + 'svg{display:block;max-width:100%;height:auto;overflow:visible;color:var(--ph)}svg text{font-family:inherit;fill:currentColor}'
    /* stats: one row of figures, hairline-split, no boxes; five or more fold to rows of three */
    + '.stats{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);margin:0 0 4px}'
    + '.stats:has(>.stat:nth-child(5)){grid-auto-flow:row;grid-template-columns:repeat(3,minmax(0,1fr));row-gap:12px}'
    + '.stat{min-width:0;padding:0 14px;border-left:1px solid var(--line);color:inherit;background:none}'
    + '.stat b{display:block;font-weight:400;font-size:2.15em;line-height:1;color:var(--ph-bright);white-space:nowrap}'
    + '.stats:has(>.stat:nth-child(4))>.stat{padding:0 11px}.stats:has(>.stat:nth-child(4))>.stat b{font-size:1.7em}'
    + '.stats>.stat:first-child,.stats:has(>.stat:nth-child(4))>.stat:first-child,.stats:has(>.stat:nth-child(5))>.stat:nth-child(3n+1){padding-left:0;border-left:0}'
    + '.stat span{display:block;margin-top:5px;font-size:.875em;line-height:1.2;color:var(--mute)}'
    + '.stat.gold b{color:var(--gold)}.stat.dim b{color:var(--mute)}'
    /* bars: one label column for every row, a thin rule, the value in a right-aligned column */
    + '.bars{display:grid;grid-template-columns:fit-content(38%) minmax(0,1fr) max-content;column-gap:14px;row-gap:9px;align-items:center;margin:0 0 4px}'
    + '.bar{display:contents}'
    + '.bar>span{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--text,inherit)}'
    + '.bar>em{font-style:normal;text-align:right;font-variant-numeric:tabular-nums;color:var(--text,inherit)}'
    + '.bar>i{display:block;height:6px;border-radius:3px;background:rgba(var(--ph-rgb),.1);position:relative;overflow:hidden}'
    + '.bar>i::after{content:"";position:absolute;inset:0 auto 0 0;width:var(--v,0%);border-radius:3px;background:var(--ph)}'
    + '.bar.gold>i::after{background:var(--gold)}.bar.gold>:is(span,em){color:var(--gold)}'
    + '.bar.dim>i::after{background:rgba(var(--ph-rgb),.42)}.bar.dim>:is(span,em){color:var(--mute)}'
    /* timeline: a hairline spine, square nodes, the date as a quiet caption over the event */
    + '.timeline{list-style:none;margin:0 0 4px;padding:0 0 0 20px;position:relative}'
    + '.timeline::before{content:"";position:absolute;left:3px;top:9px;bottom:9px;width:1px;background:rgba(var(--ph-rgb),.24)}'
    + '.timeline li{position:relative;margin:0 0 13px;color:var(--mute)}.timeline li:last-child{margin-bottom:0}'
    + '.timeline li::before{content:"";position:absolute;left:-20px;top:4px;width:7px;height:7px;border-radius:1px;background:var(--ph)}'
    + '.timeline li.gold::before{background:var(--gold)}.timeline li.dim::before{background:rgba(var(--ph-rgb),.4)}'
    + '.timeline time{display:block;margin-bottom:1px;font-size:.875em;letter-spacing:1.2px;text-transform:uppercase;color:var(--mute)}'
    + '.timeline b{display:block;color:var(--text,inherit)}.timeline li.gold b{color:var(--gold)}.timeline li.dim b{color:var(--mute)}'
    /* a tag reads as a lead word in the line's own type, never a shrunken boxed chip */
    + '.tag{display:inline;color:var(--ph-bright)}.tag::after{content:" \\00b7 ";color:var(--mute)}.tag.gold{color:var(--gold)}'
    + '.tag:has(+:is(p,div,br,ul,ol,h3,h4,table)){display:block;margin:0 0 3px}.tag:has(+:is(p,div,br,ul,ol,h3,h4,table))::after{content:none}'
    /* cards: alone, a quiet well; in a grid, cells of one ruled grid (the outer edges clip away) */
    + '.card{padding:10px 12px;margin:0 0 10px;border:1px solid var(--line);border-radius:8px;color:var(--mute)}'
    + '.card>:is(h1,h2,h3,h4,h5,h6){margin:0 0 5px;font-size:1em;letter-spacing:.4px;text-transform:none;color:var(--text,inherit)}'
    + '.card.gold>:is(h1,h2,h3,h4,h5,h6){color:var(--gold)}.card.dim{opacity:.62}'
    + '.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));overflow:hidden;margin:0 0 4px}'
    /* a grid that is a section of the panel runs edge to edge: its cells meet the panel's own frame */
    + '.md-vis-body>.grid{margin-left:-16px;margin-right:-16px}.md-vis-body>.grid:first-child{margin-top:-14px}.md-vis-body>.grid:last-child{margin-bottom:-15px}'
    + '.grid>.card{margin:-1px 0 0 -1px;padding:12px 16px 13px;border:0;border-radius:0;border-top:1px solid var(--line);border-left:1px solid var(--line)}'
    + '.grid>.card.gold{box-shadow:inset 0 2px 0 var(--gold)}'
    + 'table{border-collapse:collapse;width:100%;margin:0 0 4px}th,td{text-align:left;padding:5px 10px 5px 0;border-bottom:1px solid var(--line)}'
    + 'th,td{hyphens:manual;vertical-align:top}th{white-space:nowrap}td>.tag{display:block}td>.tag::after{content:none}'
    + 'tr:last-child>td{border-bottom:0}th{font-weight:400;font-size:.875em;letter-spacing:1.2px;text-transform:uppercase;color:var(--mute)}'
    + 'tr.gold>td{color:var(--gold)}tr.dim>td{color:var(--mute)}'
    /* THE DASHBOARD PARTS (Andrew 12-01 picked the dashboard style). A meter is a thin rule anywhere (a table cell, a line);
       a chart is the model's own SVG geometry dressed by class (area, line, dot, band, base, lbl, val), so it writes points,
       never colours; a donut is a conic-gradient the model gives as --seg, ringed by a mask, its total in the hole; a legend
       matches the donut's four tones (gold, ph, dim, faint). */
    + ':host{--ph2:rgba(var(--ph-rgb),.5);--ph3:rgba(var(--ph-rgb),.28)}'
    + '.meter{display:block;min-width:70px;height:6px;border-radius:3px;background:linear-gradient(var(--ph),var(--ph)) 0 0/var(--v,0%) 100% no-repeat,rgba(var(--ph-rgb),.1)}'
    + '.meter.gold{background-image:linear-gradient(var(--gold),var(--gold))}.meter.dim{background-image:linear-gradient(var(--ph2),var(--ph2))}'
    + 'svg.chart{width:100%}svg.chart .area{fill:rgba(var(--ph-rgb),.13);stroke:none}'
    + 'svg.chart .line{fill:none;stroke:var(--ph);stroke-width:2;stroke-linejoin:round;stroke-linecap:round}svg.chart .line.gold{stroke:var(--gold)}'
    + 'svg.chart .base{stroke:rgba(var(--ph-rgb),.2)}svg.chart .rule{stroke:rgba(var(--ph-rgb),.08)}svg.chart .band{fill:rgba(var(--gold-rgb),.07)}'
    + 'svg.chart .dot{fill:var(--ph);stroke:#0b0708;stroke-width:2}svg.chart .dot.gold{fill:var(--gold)}'
    + 'svg.chart text{font-size:14px}svg.chart .lbl{fill:var(--mute);text-anchor:middle}svg.chart .val{fill:var(--ph-bright);text-anchor:middle}svg.chart .val.gold{fill:var(--gold)}'
    + '.split{display:flex;align-items:center;gap:20px}.split>:not(.donut){flex:1;min-width:0}'
    + '.donut{position:relative;flex:0 0 118px;width:118px;height:118px;display:grid;place-items:center}'
    + '.donut::before{content:"";position:absolute;inset:0;border-radius:50%;background:var(--seg,rgba(var(--ph-rgb),.2));'
    + '-webkit-mask:radial-gradient(farthest-side,transparent calc(100% - 14px),#000 calc(100% - 13px));mask:radial-gradient(farthest-side,transparent calc(100% - 14px),#000 calc(100% - 13px))}'
    + '.donut>b{position:relative;font-size:1.25em;color:var(--ph-bright)}'
    + '.legend>div{display:grid;grid-template-columns:9px minmax(0,1fr) auto auto;align-items:center;column-gap:10px;margin:0 0 7px}.legend>div:last-child{margin-bottom:0}'
    + '.legend>div::before{content:"";width:9px;height:9px;border-radius:2px;background:var(--ph)}'
    + '.legend>div.gold::before{background:var(--gold)}.legend>div.dim::before{background:var(--ph2)}.legend>div.faint::before{background:var(--ph3)}'
    + '.legend span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.legend b{color:var(--ph-bright)}.legend em{font-style:normal;min-width:3ch;text-align:right;color:var(--mute)}'
    + '.legend>div.gold>span{color:var(--gold)}'
    + '.md-vis-body>:last-child,.md-vis-body>:last-child>:last-child{margin-bottom:0}';

  /* THE BRIEFING (Andrew 12-01 picked it with the dashboard). A finished reply that carries a picture reads as a briefing:
     its opening paragraph is the headline, the picture follows, the reasoning after the last picture folds behind
     [ ▸ DETAILS · N words ], and its closing line stands out (a gold ask when it is a question). A reply with no picture is
     left exactly as written. Only a FINISHED render is briefed (chat.js renderProse, never a live frame: the live renderer
     needs its blocks one to one with the body's children). plan() is the pure half: blocks = [{ vis, p, words, text }]. */
  const FOLD_MIN_WORDS = 25;   // less reasoning than this stays in view: folding one short line hides nothing worth hiding
  function plan(blocks) {
    const list = Array.isArray(blocks) ? blocks : [];
    let last = -1;
    list.forEach((b, i) => { if (b && b.vis) last = i; });
    if (last < 0) return null;
    const out = { head: list[0] && list[0].p && last > 0 ? 0 : -1, fold: [], next: -1, ask: false };
    const after = []; for (let i = last + 1; i < list.length; i++) after.push(i);
    if (after.length) { out.next = after.pop(); out.ask = /\?(\s|$)/.test(String(list[out.next].text || '')); }
    const words = after.reduce((n, i) => n + (list[i].words || 0), 0);
    if (after.length && words >= FOLD_MIN_WORDS) out.fold = after;
    out.words = words;
    return out;
  }
  function brief(body) {
    if (!body || !body.children || !body.ownerDocument) return false;
    if (body.querySelector(':scope > .bf-more, :scope > .bf-next, :scope > .bf-head')) return false;   // already briefed
    const kids = Array.from(body.children);
    const blocks = kids.map(k => {
      const text = k.textContent || '';
      return { vis: k.classList.contains('md-vis') && k.hasAttribute('data-vis-key'), p: k.classList.contains('md-p'), text, words: text.split(/\s+/).filter(Boolean).length };
    });
    const p = plan(blocks);
    if (!p) return false;
    if (p.head >= 0) kids[p.head].classList.add('bf-head');
    if (p.next >= 0) { kids[p.next].classList.add('bf-next'); if (p.ask) kids[p.next].classList.add('bf-ask'); }
    if (p.fold.length) {
      const doc = body.ownerDocument;
      const more = doc.createElement('details'); more.className = 'bf-more';
      const sum = doc.createElement('summary');
      const label = doc.createElement('span'); label.className = 'bf-label'; label.textContent = 'details';
      const count = doc.createElement('span'); count.className = 'bf-count'; count.textContent = p.words + ' words';
      sum.append(label, count); more.appendChild(sum);
      body.insertBefore(more, kids[p.fold[0]]);
      for (const i of p.fold) more.appendChild(kids[i]);
    }
    return true;
  }

  // draw every closed, not-yet-drawn picture under root (root itself included)
  function hydrate(root) {
    if (!root || typeof DOMParser === 'undefined') return;
    const list = [];
    if (root.matches && root.matches('.md-vis[data-vis-key]:not([data-ready])')) list.push(root);
    if (root.querySelectorAll) root.querySelectorAll('.md-vis[data-vis-key]:not([data-ready])').forEach(n => list.push(n));
    for (const host of list) {
      const srcEl = host.querySelector('.md-vis-src');
      const src = srcEl ? srcEl.textContent : '';
      try {
        const shadow = host.shadowRoot || host.attachShadow({ mode: 'open' });
        const doc = host.ownerDocument;
        const style = doc.createElement('style'); style.textContent = KIT;
        const body = doc.createElement('div'); body.className = 'md-vis-body';
        body.appendChild(sanitize(src, doc));
        shadow.replaceChildren(style, body);
        host.setAttribute('data-ready', '1');
      } catch (_) { host.setAttribute('data-ready', 'unreadable'); }   // the source stays visible as code
    }
  }

  /* A PICTURE ALREADY DRAWN KEEPS ITS FRAME (chat.js renderProse / renderProseLive). A re-render (the next streamed token,
     the run-end render) would rebuild a visual block's iframe: a reload, a collapse to its 60 px seed height and a jump in
     the log. Frames are keyed by their source, so the same picture moves into the new markup instead. keep(root or roots)
     collects the drawn frames; reuse(drawn, roots) swaps them in and says whether any moved. */
  function keep(roots, into) {
    const m = into || new Map();
    for (const root of (Array.isArray(roots) ? roots : [roots])) {
      if (root && root.matches && root.matches('.md-vis[data-vis-key][data-ready="1"]')) { const k = root.getAttribute('data-vis-key'); if (!m.has(k)) m.set(k, root); }
      if (root && root.querySelectorAll) root.querySelectorAll('.md-vis[data-vis-key][data-ready="1"]').forEach(n => { const k = n.getAttribute('data-vis-key'); if (!m.has(k)) m.set(k, n); });
    }
    return m;
  }
  function reuse(drawn, roots) {
    if (!drawn || !drawn.size) return false;
    let swapped = false;
    for (const r of roots) {
      const list = [];
      if (r && r.matches && r.matches('.md-vis[data-vis-key]')) list.push(r);
      if (r && r.querySelectorAll) r.querySelectorAll('.md-vis[data-vis-key]').forEach(n => list.push(n));
      for (const n of list) { const k = n.getAttribute('data-vis-key'), old = drawn.get(k); if (old && old !== n) { n.replaceWith(old); drawn.delete(k); swapped = true; } }
    }
    return swapped;
  }
  return { fence, hydrate, sanitize, keyOf, plan, brief, keep, reuse, KIT, MAX_SRC, FOLD_MIN_WORDS };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CommsVisual;
