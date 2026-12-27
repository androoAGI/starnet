'use strict';
/* sidecar/env-registry.js — canonical catalog of environment variables read across sidecar/.
   Declarative entries live in ./env-registry.json so single-reader invariant tests scanning
   sidecar/*.js only see the real owning modules. Guarded by test/env-registry.lint.test.js. */

const CATALOG = require('./env-registry.json');

const CATEGORIES = Object.freeze(CATALOG.categories.slice());
const CATEGORY_SET = new Set(CATEGORIES);

const _vars = Object.create(null);
const _aliasToCanonical = Object.create(null);
const KNOWN_ENV_NAMES = new Set();

for (const raw of CATALOG.entries) {
  if (!CATEGORY_SET.has(raw.category)) {
    throw new Error('env-registry: unknown category "' + raw.category + '" for ' + raw.name);
  }
  if (Object.prototype.hasOwnProperty.call(_vars, raw.name)) {
    throw new Error('env-registry: duplicate canonical env var "' + raw.name + '"');
  }
  const item = Object.freeze(Object.assign({}, raw));
  _vars[item.name] = item;
  KNOWN_ENV_NAMES.add(item.name);
  if (item.legacyAlias) {
    _aliasToCanonical[item.legacyAlias] = item.name;
    KNOWN_ENV_NAMES.add(item.legacyAlias);
  }
}

const ENV_VARS = Object.freeze(_vars);

function getEnvMeta(name) {
  if (typeof name !== 'string' || !name) return null;
  if (Object.prototype.hasOwnProperty.call(ENV_VARS, name)) return ENV_VARS[name];
  if (Object.prototype.hasOwnProperty.call(_aliasToCanonical, name)) {
    return ENV_VARS[_aliasToCanonical[name]];
  }
  return null;
}

function listByCategory(cat) {
  if (typeof cat !== 'string' || !CATEGORY_SET.has(cat)) return [];
  const out = [];
  for (const key of Object.keys(ENV_VARS)) {
    if (ENV_VARS[key].category === cat) out.push(ENV_VARS[key]);
  }
  return out;
}

function isRegisteredEnv(name) {
  return typeof name === 'string' && KNOWN_ENV_NAMES.has(name);
}

module.exports = {
  CATEGORIES,
  ENV_VARS,
  KNOWN_ENV_NAMES,
  getEnvMeta,
  listByCategory,
  isRegisteredEnv
};
