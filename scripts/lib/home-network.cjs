/* scripts/lib/home-network.cjs — how the test runner, the fixtures and the practice tools keep what they START on this computer.
   Loading this file changes nothing in the program that loads it: the guard itself is loopback-only.cjs.

     GUARD         the NODE_OPTIONS words that load the guard. Forward slashes: NODE_OPTIONS reads a backslash in quotes as an escape
     carry(env)    a copy of env whose NODE_OPTIONS load the guard first and keep what was there. A test that hands its station
                   NODE_OPTIONS of its own must go through this (or test/helpers/sidecar-fixture.js, which does it), or that
                   station runs without the guard. The node programs the station starts itself inherit it (a command an AGENT runs does
                   not: sidecar/environment.js takes NODE_OPTIONS away from those, as it does for a person)
     carried(env)  does this environment load it? (process.env by default: is this program itself inside a guarded run?)
     CHROME_ARGS   a browser started by a test or a tool knows this computer's names only. What an agent's own browser asks for
                   goes out through its station, so there it is the station's guard that counts */
'use strict';
const path = require('node:path');

const FILE = path.join(__dirname, 'loopback-only.cjs').replace(/\\/g, '/');
const GUARD = '--require "' + FILE + '"';
const carried = (env = process.env) => /loopback-only\.cjs/.test(String((env && env.NODE_OPTIONS) || ''));
const carry = env => Object.assign({}, env, carried(env || {}) ? {} : { NODE_OPTIONS: (GUARD + ' ' + String((env && env.NODE_OPTIONS) || '')).trim() });
const CHROME_ARGS = ['--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE *.localhost , EXCLUDE 127.0.0.1 , EXCLUDE [::1]'];

module.exports = { FILE, GUARD, carry, carried, CHROME_ARGS };
