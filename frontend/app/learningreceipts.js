/* STARNET — Comms shows newly saved feedback with Undo. Recalling it on later runs stays quiet.

   Pure + UMD-exported for Node unit tests. Uses canonical U.esc for all HTML escaping, ZERO MutationObservers,
   ZERO U.bus.emit calls, ZERO raw fetch() calls (all mutations route through Harness.memoryVeto). */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.LearningReceipts = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const _U = (typeof U !== 'undefined' && U && typeof U.esc === 'function')
    ? U
    : (typeof require === 'function' ? require('../js/util.js') : null);
  const esc = s => (_U && _U.esc ? _U.esc(s == null ? '' : s) : String(s == null ? '' : s));

  const MAX_TEXT = 140;

  function clip(s, n) {
    const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
    if (t.length <= n) return t;
    return t.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…';
  }

  /* Distinguish explicit Commander feedback/standing rules (shown visibly with [UNDO]) from
     routine background auto-saved facts (kept collapsed under `remembered · N`). */
  function isLearnedItem(prop) {
    if (!prop || typeof prop !== 'object') return false;
    const o = String(prop.origin || '').toLowerCase();
    return o === 'feedback' || o === 'commander';
  }

  function splitProposals(proposals) {
    const learned = [], routine = [];
    for (const p of (Array.isArray(proposals) ? proposals : [])) {
      if (!p) continue;
      if (isLearnedItem(p)) learned.push(p);
      else routine.push(p);
    }
    return { learned, routine };
  }

  /* Strip internal feedbackmemory prefix framing into crisp human copy while keeping the user's words. */
  function formatRule(raw) {
    let s = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
    if (!s) return { tone: 'rule', text: '' };
    s = s.replace(/\s*\((?:on:|rated\s)[^)]*\)\s*$/i, '').trim();
    let m;
    if ((m = /^CORRECTED:\s*"?([\s\S]*?)"?$/i.exec(s))) return { tone: 'rule', text: clip(m[1], MAX_TEXT) };
    if ((m = /^DISLIKED:\s*"?([\s\S]*?)"?$/i.exec(s))) return { tone: 'avoid', text: clip('Avoid: ' + m[1], MAX_TEXT) };
    if ((m = /^LIKED:\s*"?([\s\S]*?)"?$/i.exec(s))) return { tone: 'keep', text: clip('Keep: ' + m[1], MAX_TEXT) };
    if ((m = /^WANTS:\s*"?([\s\S]*?)"?$/i.exec(s))) return { tone: 'rule', text: clip(m[1], MAX_TEXT) };
    return { tone: 'rule', text: clip(s, MAX_TEXT) };
  }

  function displayName(agentName) {
    const n = String(agentName || 'AGENT').replace(/\s+/g, ' ').trim();
    return (n || 'AGENT').toUpperCase();
  }

  /* Pure HTML builder for `✦ NOVA LEARNED` receipt (each item carries [UNDO]). */
  function renderLearnedHtml(agentName, items) {
    const list = (Array.isArray(items) ? items : []).filter(p => p && formatRule(p.content).text);
    if (!list.length) return '';
    const who = displayName(agentName);
    const rows = list.map((p, idx) => {
      const f = formatRule(p.content);
      const canUndo = !p.revised && !!p.id;
      return '<div class="lr-row lr-tone-' + esc(f.tone) + '" data-lr-idx="' + idx + '">'
        + '<span class="lr-badge" aria-hidden="true">&#10022;</span>'
        + '<span class="lr-copy">'
        + (idx === 0 ? '<strong class="lr-who">' + esc(who) + ' LEARNED</strong> ' : '')
        + '<span class="lr-text">&ldquo;' + esc(f.text) + '&rdquo;</span>'
        + '</span>'
        + (canUndo ? '<button type="button" class="lr-undo" data-lr-idx="' + idx + '" data-tip="Undo: forget this rule" aria-label="Undo: forget this rule">UNDO</button>' : '')
        + '</div>';
    }).join('');
    return '<div class="lr-box lr-box-learned" role="status">' + rows + '</div>';
  }

  /* Mount & wire [UNDO] buttons inside a COMMS row body for learned items. */
  function mountLearned(body, opts) {
    opts = opts || {};
    const items = (Array.isArray(opts.items) ? opts.items : []).filter(p => p && formatRule(p.content).text);
    if (!body || !items.length) return false;
    const html = renderLearnedHtml(opts.agentName, items);
    if (!html) return false;
    body.innerHTML = html;
    const vetoFn = typeof opts.onUndo === 'function'
      ? opts.onUndo
      : (p => (typeof Harness !== 'undefined' && Harness.memoryVeto)
          ? Harness.memoryVeto({ agentId: opts.agentId || 'agent', id: p.id, kind: p.kind, content: p.content })
          : Promise.resolve({ ok: false }));
    body.querySelectorAll('.lr-undo').forEach(btn => {
      let busy = false;
      btn.addEventListener('click', async ev => {
        ev.stopPropagation();
        if (busy) return;
        const idx = Number(btn.dataset.lrIdx);
        const prop = items[idx];
        if (!prop) return;
        busy = true; btn.disabled = true; btn.textContent = '…';
        let r = null;
        try { r = await vetoFn(prop); } catch (_) { r = { ok: false }; }
        if (r && r.ok) {
          const row = btn.closest('.lr-row');
          btn.remove();
          if (row) {
            row.classList.add('is-undone');
            const copy = row.querySelector('.lr-copy');
            if (copy) copy.textContent = '✕ Undone — ' + displayName(opts.agentName) + ' forgot this';
          }
        } else {
          busy = false; btn.disabled = false; btn.textContent = 'UNDO';
          if (typeof opts.notify === 'function') opts.notify('could not undo that rule — try again', 'warn');
        }
      });
    });
    return true;
  }

  /* Split a proposal batch, mount any learned feedback rules into their own COMMS row, and return the
     remaining routine auto-saved proposals for the collapsed `remembered · N` fold. */
  function consumeLearned(batch, deps) {
    deps = deps || {};
    const proposals = (batch && Array.isArray(batch.proposals)) ? batch.proposals : [];
    const split = splitProposals(proposals);
    if (split.learned.length && typeof deps.makeRow === 'function') {
      const lr = deps.makeRow();
      if (lr && lr.d && lr.body) {
        lr.d.classList.add('tool', 'turnin', 'lr-learned');
        const ok = mountLearned(lr.body, {
          agentId: batch.agentId,
          agentName: deps.agentName || 'AGENT',
          items: split.learned,
          notify: deps.notify
        });
        if (ok) { if (typeof deps.autoscroll === 'function') deps.autoscroll(); }
        else if (typeof lr.d.remove === 'function') lr.d.remove();
      }
    }
    return split.routine;
  }

  return {
    isLearnedItem,
    splitProposals,
    formatRule,
    renderLearnedHtml,
    mountLearned,
    consumeLearned
  };
});
