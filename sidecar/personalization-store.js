'use strict';

const { createJsonStore } = require('./persist/json-store.js');

const KEY = 'personalization';
function normalize(raw) {
  const x = raw && typeof raw === 'object' ? raw : {};
  return {
    v: 1,
    enabled: x.enabled !== false,
    updatedAt: Math.max(0, Number(x.updatedAt) || 0),
    revision: Math.max(0, Number(x.revision) || 0)
  };
}

function makePersonalizationStore(deps) {
  deps = deps || {};
  if (!deps.path || !deps.workspaces) throw new Error('makePersonalizationStore: path + workspaces required');
  const store = createJsonStore({
    fs: deps.fs, path: deps.path,
    file: deps.path.join(deps.workspaces, 'personalization.json'),
    tag: KEY,
    defaults: () => normalize(null),
    normalize,
    writeDurable: deps.writeDurable,
    onRecover: typeof deps.onRecover === 'function' ? (file, r) => deps.onRecover(KEY, file, r) : undefined,
    onCorrupt: typeof deps.onCorrupt === 'function' ? (file, r) => deps.onCorrupt(KEY, file, r) : undefined
  });
  function read() { return store.load(); }
  function setEnabled(enabled, now) {
    return store.update(s => {
      s.enabled = enabled !== false; s.updatedAt = Number(now) || 0; s.revision++; return s;
    });
  }
  function markForgotten(now) {
    return store.update(s => {
      s.updatedAt = Number(now) || 0; s.revision++; return s;
    });
  }
  return { read, setEnabled, markForgotten, _store: store, _durable: store };
}

module.exports = { makePersonalizationStore, normalize };
