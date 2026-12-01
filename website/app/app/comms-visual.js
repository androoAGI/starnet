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

  /* THE KIT. Matte wells, hairline rings, VT323; phosphor for the subject, gold for what needs the Commander, dim for meta.
     Every colour is the live theme's (inherited custom properties). Class names are the vocabulary the [PICTURES] note
     teaches the model. */
  const KIT = ':host{display:block;contain:layout paint;overflow:hidden;position:relative;'
    + '--line:rgba(var(--ph-rgb),.2);--well:rgba(0,0,0,.24);color:var(--text,inherit);font:inherit;line-height:1.3;white-space:normal}'
    + '*{box-sizing:border-box}'
    + 'h1,h2,h3,h4,h5,h6{margin:0 0 8px;font-weight:400;color:var(--ph);letter-spacing:2px;text-transform:uppercase;font-size:.82em}'
    + 'p{margin:0 0 8px}.dim{color:rgba(var(--ph-rgb),.55)}.ph{color:var(--ph)}.gold{color:var(--gold)}.bright{color:var(--ph-bright)}'
    + 'svg{display:block;max-width:100%;height:auto;overflow:visible;color:var(--ph)}svg text{font-family:inherit;fill:currentColor}'
    + '.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(104px,1fr));gap:8px;margin:0 0 10px}'
    + '.stat{background:var(--well);border:1px solid var(--line);border-radius:8px;padding:9px 11px 8px;min-width:0;color:inherit}'
    + '.stat b{display:block;font-weight:400;font-size:2em;line-height:1;color:var(--ph-bright)}'
    + '.stat span{display:block;margin-top:4px;font-size:.82em;letter-spacing:1px;text-transform:uppercase;color:rgba(var(--ph-rgb),.62)}'
    + '.stat.gold{border-color:rgba(var(--gold-rgb),.45)}.stat.gold b{color:var(--gold)}'
    + '.bars{display:grid;gap:7px;margin:0 0 10px}.bar{display:grid;grid-template-columns:minmax(70px,30%) 1fr auto;align-items:center;gap:10px}'
    + '.bar>span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.bar>em{font-style:normal;color:var(--ph-bright);min-width:3ch;text-align:right}'
    + '.bar>i{display:block;height:12px;border-radius:3px;background:var(--well);border:1px solid var(--line);position:relative;overflow:hidden}'
    + '.bar>i::after{content:"";position:absolute;inset:0 auto 0 0;width:var(--v,0%);background:rgba(var(--ph-rgb),.72)}'
    + '.bar.gold>i::after{background:rgba(var(--gold-rgb),.8)}.bar.gold>em{color:var(--gold)}'
    + '.timeline{list-style:none;margin:0 0 10px;padding:2px 0 2px 16px;position:relative}'
    + '.timeline::before{content:"";position:absolute;left:3px;top:8px;bottom:8px;width:1px;background:rgba(var(--ph-rgb),.35)}'
    + '.timeline li{position:relative;margin:0 0 10px;padding-left:10px}.timeline li:last-child{margin-bottom:0}'
    + '.timeline li::before{content:"";position:absolute;left:-16px;top:5px;width:7px;height:7px;border-radius:2px;background:var(--ph);box-shadow:0 0 0 3px rgba(0,0,0,.55)}'
    + '.timeline li.gold::before{background:var(--gold)}.timeline li.dim::before{background:var(--ph-dim)}'
    + '.timeline time{display:block;font-size:.82em;letter-spacing:1px;text-transform:uppercase;color:rgba(var(--ph-rgb),.6)}'
    + '.timeline li,.timeline li.gold,.timeline li.dim{color:color-mix(in srgb,var(--text,currentColor) 72%,transparent)}'
    + '.timeline b{display:block;font-weight:400;color:var(--ph-bright)}.timeline li.gold b{color:var(--gold)}.timeline li.dim b{color:rgba(var(--ph-rgb),.75)}'
    + '.tag{display:inline-block;padding:0 6px;border:1px solid var(--line);border-radius:4px;font-size:.82em;letter-spacing:1px;text-transform:uppercase;color:var(--ph)}'
    + '.tag.gold{border-color:rgba(var(--gold-rgb),.5);color:var(--gold)}'
    + '.card{background:var(--well);border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:0 0 10px}'
    + '.card.gold{border-left:2px solid var(--gold)}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:8px;margin:0 0 10px}'
    + 'table{border-collapse:collapse;width:100%;margin:0 0 10px}th,td{text-align:left;padding:4px 8px;border-bottom:1px solid rgba(var(--ph-rgb),.14)}'
    + 'th{color:var(--ph);font-weight:400;letter-spacing:1px}'
    + '.md-vis-body>:last-child,.md-vis-body>:last-child>:last-child{margin-bottom:0}';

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

  return { fence, hydrate, sanitize, keyOf, KIT, MAX_SRC };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = CommsVisual;
