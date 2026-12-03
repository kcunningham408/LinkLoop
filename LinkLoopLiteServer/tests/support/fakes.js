'use strict';
/**
 * Shared test doubles for the LinkLoop server test suite.
 *
 * There is no database in tests. Modules under test are loaded AFTER
 * fake modules are placed in require.cache under the exact resolved
 * filenames the code under test will require, so `require('../models/X')`
 * inside server code returns the fake. No dependencies, no network,
 * no real timers: time-dependent tests freeze Date.now and pass
 * explicit timestamps.
 */
const path = require('node:path');

const SERVER_ROOT = path.join(__dirname, '..', '..');

/** Place `exports` in require.cache for a server-relative module path. */
function stubModule(relPath, exports) {
  const abs = require.resolve(path.join(SERVER_ROOT, relPath));
  require.cache[abs] = { id: abs, filename: abs, loaded: true, exports };
  return abs;
}

/** Same, for a package resolved from the server root (e.g. 'axios'). */
function stubPackage(name, exports) {
  const abs = require.resolve(name, { paths: [SERVER_ROOT] });
  require.cache[abs] = { id: abs, filename: abs, loaded: true, exports };
  return abs;
}

/**
 * Minimal thenable stand-in for a Mongoose query chain. Chain methods
 * (select/sort/limit/skip/lean/populate) record their arguments and
 * return `this`; awaiting the query resolves via `resolver(query)`
 * (or the plain value if a non-function was passed).
 */
class FakeQuery {
  constructor(result) {
    this._result = result;
    this.calls = {};
  }
  _record(name, arg) { this.calls[name] = arg; return this; }
  select(arg) { return this._record('select', arg); }
  sort(arg) { return this._record('sort', arg); }
  limit(arg) { return this._record('limit', arg); }
  skip(arg) { return this._record('skip', arg); }
  lean(arg) { return this._record('lean', arg); }
  populate(...args) { return this._record('populate', args); }
  _resolve() {
    return typeof this._result === 'function' ? this._result(this) : this._result;
  }
  then(onFulfilled, onRejected) {
    return Promise.resolve().then(() => this._resolve()).then(onFulfilled, onRejected);
  }
  catch(onRejected) { return this.then(undefined, onRejected); }
}

/** Fake Express response capturing status code and JSON body. */
function makeRes() {
  return {
    statusCode: 200,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.body = payload; return this; },
  };
}

/**
 * Freeze Date.now at `ms` (code that calls `new Date()` with no args is
 * unaffected; tests avoid depending on it). Returns a restore function.
 */
function freezeNow(ms) {
  const original = Date.now;
  Date.now = () => ms;
  return () => { Date.now = original; };
}

/** Extract the final handler for an Express route (after middleware). */
function routeHandler(router, method, routePath) {
  for (const layer of router.stack) {
    if (layer.route && layer.route.path === routePath && layer.route.methods[method]) {
      const stack = layer.route.stack;
      return stack[stack.length - 1].handle;
    }
  }
  throw new Error(`Route not found: ${method.toUpperCase()} ${routePath}`);
}

module.exports = { SERVER_ROOT, stubModule, stubPackage, FakeQuery, makeRes, freezeNow, routeHandler };
