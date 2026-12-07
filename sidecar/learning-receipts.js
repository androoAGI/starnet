/* sidecar/learning-receipts.js — Pure & bounded live learning receipt helpers.

   Tracks which explicit Commander-authored taste/feedback/standing rules (origin 'feedback' or
   'commander') were ACTUALLY surfaced into a run's prompt (via renderTaste/renderRecall usedIds),
   and formats clean human receipt payloads for COMMS:
     1) Learned receipt: `✦ NOVA LEARNED: "..." [UNDO]` when natural chat criticism, verdicts,
        or explicit standing rules save durably.
     2) Applied receipt: `◈ BRIEFED WITH YOUR FEEDBACK: "..."` on later runs when those real stored
        rules actually surface into the prompt (truthful telemetry — never guessed).

   Pure & determinism-clean (no Date.now/Math.random/fs/network); node-testable headlessly. */
'use strict';

const FEEDBACK_ORIGIN = 'feedback';
const COMMANDER_ORIGIN = 'commander';
const MAX_APPLIED_PER_RUN = 4;
const MAX_TEXT = 140;

function clip(s, n) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  return t.slice(0, n - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…';
}

function isLearnedRule(rec) {
  if (!rec || typeof rec !== 'object') return false;
  if (rec.taintedBy) return false;
  const o = String(rec.origin || '').toLowerCase();
  return o === FEEDBACK_ORIGIN || o === COMMANDER_ORIGIN;
}

/* Strip internal feedbackmemory prefix framing into crisp human copy while preserving the user's words. */
function cleanRuleText(raw) {
  let s = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
  if (!s) return { tone: 'rule', text: '' };
  // Drop trailing "(on: <past directive>)" or "(rated ...)" metadata for crisp display
  s = s.replace(/\s*\((?:on:|rated\s)[^)]*\)\s*$/i, '').trim();
  let m;
  if ((m = /^CORRECTED:\s*"?([\s\S]*?)"?$/i.exec(s))) return { tone: 'rule', text: clip(m[1], MAX_TEXT) };
  if ((m = /^DISLIKED:\s*"?([\s\S]*?)"?$/i.exec(s))) return { tone: 'avoid', text: clip('Avoid: ' + m[1], MAX_TEXT) };
  if ((m = /^LIKED:\s*"?([\s\S]*?)"?$/i.exec(s))) return { tone: 'keep', text: clip('Keep: ' + m[1], MAX_TEXT) };
  if ((m = /^WANTS:\s*"?([\s\S]*?)"?$/i.exec(s))) return { tone: 'rule', text: clip(m[1], MAX_TEXT) };
  return { tone: 'rule', text: clip(s, MAX_TEXT) };
}

/* Extract ONLY the Commander-authored feedback/standing records whose IDs actually surfaced into this run. */
function extractUsed(records, usedIds, opts) {
  opts = opts || {};
  const cap = Math.max(1, Number(opts.limit) || MAX_APPLIED_PER_RUN);
  if (!Array.isArray(records) || !Array.isArray(usedIds) || !usedIds.length) return [];
  const usedSet = new Set(usedIds.filter(Boolean).map(String));
  if (!usedSet.size) return [];
  const out = [];
  const seen = new Set();
  for (const r of records) {
    if (!r || !r.id || !usedSet.has(String(r.id))) continue;
    if (!isLearnedRule(r)) continue;
    const id = String(r.id);
    if (seen.has(id)) continue;
    seen.add(id);
    const cleaned = cleanRuleText(r.content || r.body || '');
    if (!cleaned.text) continue;
    out.push({
      id,
      kind: String(r.kind || 'profile'),
      origin: String(r.origin || FEEDBACK_ORIGIN),
      tone: cleaned.tone,
      text: cleaned.text,
      content: String(r.content || r.body || '').slice(0, 400)
    });
    if (out.length >= cap) break;
  }
  return out;
}

/* Shape a committed feedbackmemory record for recordRunReceipt(). */
function feedbackReceiptItem(rec, created) {
  if (!rec || !rec.id) return null;
  return {
    id: String(rec.id),
    kind: String(rec.kind || 'profile'),
    content: String(rec.content || ''),
    scope: String(rec.scope || 'global'),
    projectRoot: rec.projectRoot || null,
    origin: FEEDBACK_ORIGIN,
    saved: true,
    created: created !== false
  };
}

/* Bounded FIFO ring storing which learned rules each run actually surfaced (mirrors proposalsByRun). */
function makeUsedLedger(cap) {
  const max = Math.max(10, Number(cap) || 80);
  const byRun = new Map();
  return {
    record(runId, agentId, records, usedIds) {
      const rid = String(runId || '').trim();
      if (!rid) return [];
      const aid = String(agentId || 'agent');
      const used = extractUsed(records, usedIds);
      if (!used.length) return [];
      byRun.delete(rid);
      byRun.set(rid, { agentId: aid, runId: rid, used });
      while (byRun.size > max) byRun.delete(byRun.keys().next().value);
      return used;
    },
    forRun(runId, agentId) {
      const rid = String(runId || '').trim();
      if (!rid) return [];
      const entry = byRun.get(rid);
      if (!entry) return [];
      if (agentId && entry.agentId !== String(agentId)) return [];
      return entry.used.slice();
    },
    size() { return byRun.size; },
    clear() { byRun.clear(); }
  };
}

/* Shape the GET /api/memory/proposals JSON response with the additive `applied` array. */
function proposalsPayload(batch, runId, agent, ledger) {
  const applied = ledger ? ledger.forRun(runId || (batch && batch.runId) || '', agent) : [];
  if (!batch) return { runId: runId || null, agentId: agent, proposals: [], applied };
  return { runId: batch.runId, agentId: agent, proposals: batch.proposals, applied };
}

/* Thin host facade bundling one bounded ledger + payload formatters for sidecar/index.js. */
function createHost(cap) {
  const ledger = makeUsedLedger(cap);
  return {
    record: ledger.record,
    forRun: ledger.forRun,
    feedbackItem: feedbackReceiptItem,
    proposalsPayload: (batch, runId, agent) => proposalsPayload(batch, runId, agent, ledger)
  };
}

module.exports = {
  FEEDBACK_ORIGIN,
  COMMANDER_ORIGIN,
  isLearnedRule,
  cleanRuleText,
  extractUsed,
  feedbackReceiptItem,
  makeUsedLedger,
  proposalsPayload,
  createHost
};
