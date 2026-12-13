'use strict';
/* The host supplies live connectors, routing and channel status. Never put a transport
   credential, message body or sender in a trigger receipt or a polling checkpoint. */
const { makeDomainStore } = require('../domain-store.js');
const T = require('./triggers.js');
const { makeMailWatcher, normalizeMailState } = require('./trigger-mail.js');

function makeTriggerStores({ fs, path, root, writeDurable, report }) {
  const store = (name, opts) => makeDomainStore(Object.assign({
    fs, path, file: path.join(root, name + '.json'), version: 1, writeDurable,
    defaults: () => ({}), onIssue: report(name.replace('.', '-'))
  }, opts));
  return {
    triggerStore: store('triggers', {
      defaults: () => ({ triggers: [] }), normalize: T.normalizeAll,
      encode: value => ({ triggers: value.triggers }),
      decode: envelope => envelope && Array.isArray(envelope.triggers) ? { triggers: envelope.triggers } : undefined
    }),
    triggerSeenStore: store('triggers.seen', {
      normalize: T.normalizeSeen, encode: value => ({ seen: value }),
      decode: envelope => envelope && envelope.seen && typeof envelope.seen === 'object' && !Array.isArray(envelope.seen) ? envelope.seen : undefined
    }),
    mailStore: store('triggers.mail', { normalize: normalizeMailState })
  };
}

function makeSources({ runner, mailStore, configs, halted, now, pollMs, channels, status, origin }) {
  const watcher = makeMailWatcher({
    now, pollMs, halted, configs, list: runner.records, canAccept: runner.canAccept, admit: runner.admitEvent,
    load: () => mailStore.load().value, save: value => mailStore.save(value),
    error: (id, msg) => msg ? runner.recordError(id, msg) : runner.clearError(id)
  });
  const available = id => watcher.accounts().some(a => a.id === id);
  function info() {
    const accounts = watcher.accounts();
    const email = { available: !!accounts.length, accounts,
      reason: accounts.length ? null : 'Connect Gmail (app password) in Abilities to watch a Gmail inbox.' };
    return { email, kinds: T.KINDS.filter(k => k !== 'email' || email.available),
      channels: channels().map(({ id, label }) => ({ id, label })) };
  }
  function view(t) {
    if (t.kind === 'email') {
      t.mailState = watcher.status(t.id);
      if (t.enabled && !t.blockedBy && !t.mailState.ready)
        t.blockedBy = t.mailState.error || 'Waiting for the first successful Gmail check.';
    } else if (t.kind === 'channel' && t.enabled && !t.blockedBy) {
      const channel = status(t.config.channel);
      if (channel.connected && !channel.agentId) return t; // the station routes each incoming message
      const live = (channel.bots || []).filter(b => b.connected && b.enabled !== false);
      if (channel.connected) live.push(channel);
      if (!live.length) t.blockedBy = 'Connect this channel to receive messages.';
      else if (!live.some(b => origin(b.agentId) === t.lineId)) t.blockedBy = 'Connect a bot to the first agent on this workflow.';
    }
    return t;
  }
  return { info, view, available, poll: watcher.poll, close: watcher.close };
}

// A channel message already went through routing (including filters, splitters and agent
// bindings). Never consume a second routing turn or follow a reassigned entry on dispatch.
function resolveEntry(hooks, ctx, router) {
  const lineId = hooks.lineId();
  if (!lineId) return hooks.onRouted(null);
  const route = hooks.routedEntry && hooks.routedEntry();
  if (!route) return hooks.onRouted(router.resolveDock(Object.assign({}, ctx, { lineId, boundAgentId: undefined })));
  const dockId = route.dockId || router.entryDockOf(route.agentId);
  const valid = dockId && router.agentOfDock(dockId) === route.agentId && router.lineOriginFor(route.agentId, dockId) === lineId;
  return hooks.onRouted(valid ? { agentId: route.agentId, dockId } : null);
}

function validate(body, current, sources) {
  const result = T.validateInput(body, { partial: !!current, kind: current && current.kind });
  if (!result.ok) return result;
  const f = result.fields;
  if (current && f.lineId && f.lineId !== current.lineId) return { ok: false, error: 'Create a new trigger to change workflows.' };
  if ((current ? current.kind : f.kind) === 'email' && (!current || f.enabled === true || f.config)) {
    const id = f.config && f.config.accountId || current && current.config.accountId;
    if (!sources.available(id)) return { ok: false, error: 'Reconnect this Gmail account or choose another connected mailbox.' };
  }
  return result;
}
module.exports = { makeTriggerStores, makeSources, resolveEntry, validate };
