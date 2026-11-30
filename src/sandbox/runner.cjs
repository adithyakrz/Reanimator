'use strict';
/**
 * Sandbox child-process runner. Forked by sandbox.ts; talks to the host over IPC.
 * Calls use module.exports as `this` for CJS, and for ESM the namespace's object or function `default`, else the namespace.
 * callStyle 'construct' calls the export with `new` instead; the host decides it once from the original's listing.
 * Not a security boundary: this process has the same filesystem, network and environment access as the host.
 *
 * Request:  { mode: 'calls' | 'list', target: {kind, entryPath}, fn, inputs, startIndex, callStyle? }
 * Messages: { type: 'load-error', message, code?, stack? } | { type: 'exports', listing }
 *           | { type: 'start', i } | { type: 'done', i, outcome } | { type: 'finished' }
 */
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { pathToFileURL } = require('node:url');

/** Loads the wire codec: compiled JS in dist, otherwise transpiled from the TypeScript source. */
function loadCodec() {
  const compiled = path.join(__dirname, '..', 'wire', 'codec.js');
  if (fs.existsSync(compiled)) return require(compiled);
  const file = path.join(__dirname, '..', 'wire', 'codec.ts');
  const ts = require('typescript');
  const out = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = new Module(file, null);
  mod.filename = file;
  mod._compile(out, file);
  return mod.exports;
}

const codec = loadCodec();

function send(message, callback) {
  process.send(message, callback);
}

async function loadModule(target) {
  if (target.kind === 'esm') return import(pathToFileURL(target.entryPath).href);
  return require(target.entryPath);
}

// The generated ESM wrapper exports module.exports as `default`, so namespace.default is the object the CJS side uses
// as `this`. The namespace itself is frozen, so constructors that assign to `this` would throw through ESM only.
function selectReceiver(mod, kind) {
  if (kind !== 'esm') return mod;
  const value = Object.prototype.hasOwnProperty.call(mod, 'default') ? mod.default : undefined;
  const usable = value !== null && (typeof value === 'object' || typeof value === 'function');
  return usable ? value : mod;
}
function resolveFunction(mod, fnName) {
  if (fnName === 'default' && typeof mod === 'function' && !('default' in mod)) return mod;
  return mod[fnName];
}

function describeThrown(thrown) {
  if (thrown !== null && typeof thrown === 'object') {
    return { name: String(thrown.name), message: String(thrown.message) };
  }
  return { name: typeof thrown, message: String(thrown) };
}

function describeLoadError(error) {
  const { message } = describeThrown(error);
  const isObject = error !== null && typeof error === 'object';
  const code = isObject && typeof error.code === 'string' ? error.code : undefined;
  const stack = isObject && typeof error.stack === 'string' ? error.stack : undefined;
  return { message, ...(code === undefined ? {} : { code }), ...(stack === undefined ? {} : { stack }) };
}

function isConstructible(fn) {
  try {
    Reflect.construct(String, [], fn);
    return true;
  } catch {
    return false;
  }
}

function sourceOf(fn) {
  try {
    return Function.prototype.toString.call(fn);
  } catch {
    return '';
  }
}

function ownPrototype(fn) {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(fn, 'prototype');
    const value = descriptor && descriptor.value;
    return value !== null && typeof value === 'object' ? value : undefined;
  } catch {
    return undefined;
  }
}

function nameOf(fn) {
  try {
    return typeof fn.name === 'string' ? fn.name : '';
  } catch {
    return '';
  }
}

// The uppercase-name rule can misclassify a capitalised factory; it is decided once from the original and
// applied to every run, so the comparison stays fair.
function classifyCallStyle(fn) {
  if (typeof fn !== 'function' || !isConstructible(fn)) return 'call';
  if (/^class\b/.test(sourceOf(fn))) return 'construct';
  const proto = ownPrototype(fn);
  if (proto === undefined) return 'call';
  let keys;
  try {
    keys = Reflect.ownKeys(proto);
  } catch {
    keys = [];
  }
  if (keys.some((k) => k !== 'constructor')) return 'construct';
  return /^[A-Z]/.test(nameOf(fn)) ? 'construct' : 'call';
}

function encodeConstructed(result) {
  return result !== null && typeof result === 'object' ? codec.encodeInstance(result) : codec.encode(result);
}

async function invoke(mod, receiver, fnName, args, callStyle) {
  try {
    const fn = resolveFunction(mod, fnName);
    if (callStyle === 'construct') return { kind: 'return', value: encodeConstructed(Reflect.construct(fn, args)) };
    const result = await Reflect.apply(fn, receiver, args);
    return { kind: 'return', value: codec.encode(result) };
  } catch (thrown) {
    return { kind: 'throw', ...describeThrown(thrown) };
  }
}

// Errors thrown from timers or rejections nobody handles would otherwise kill the child. They are attributed to the
// call in flight (including one extra event-loop turn after it); errors arriving between calls are dropped.
function createLateErrorTrap() {
  let current;
  const capture = (error) => {
    if (current !== undefined && current.error === undefined) current.error = { thrown: error };
  };
  process.on('uncaughtException', capture);
  process.on('unhandledRejection', capture);
  return {
    begin() {
      current = {};
    },
    end() {
      const caught = current.error;
      current = undefined;
      return caught;
    },
  };
}

const nextTurn = () => new Promise((resolve) => setImmediate(resolve));

async function invokeWithLateErrors(trap, mod, receiver, fnName, args, callStyle) {
  trap.begin();
  const outcome = await invoke(mod, receiver, fnName, args, callStyle);
  await nextTurn();
  const late = trap.end();
  return late === undefined ? outcome : { kind: 'throw', ...describeThrown(late.thrown) };
}

function safeIsFunction(mod, key) {
  try {
    return typeof mod[key] === 'function';
  } catch {
    return false;
  }
}

function safeCallStyle(mod, name) {
  try {
    return classifyCallStyle(resolveFunction(mod, name));
  } catch {
    return 'call';
  }
}

function listExports(mod, kind) {
  const names = Object.keys(mod);
  const hasDefault = kind === 'cjs' && typeof mod === 'function' ? true : 'default' in mod;
  const defaultIsFunction = kind === 'cjs' && typeof mod === 'function' ? true : safeIsFunction(mod, 'default');
  const functionNames = names.filter((k) => safeIsFunction(mod, k));
  const callStyles = {};
  for (const name of defaultIsFunction ? [...functionNames, 'default'] : functionNames) {
    Object.defineProperty(callStyles, name, {
      value: safeCallStyle(mod, name),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return { names, functionNames, hasDefault, defaultIsFunction, callStyles };
}

async function runCalls(mod, request) {
  const receiver = selectReceiver(mod, request.target.kind);
  const trap = createLateErrorTrap();
  const callStyle = request.callStyle === 'construct' ? 'construct' : 'call';
  for (let i = request.startIndex; i < request.inputs.length; i++) {
    send({ type: 'start', i });
    const args = request.inputs[i].map(codec.decode);
    send({ type: 'done', i, outcome: await invokeWithLateErrors(trap, mod, receiver, request.fn, args, callStyle) });
  }
  return new Promise((resolve) => send({ type: 'finished' }, resolve));
}

async function handle(request) {
  let mod;
  try {
    mod = await loadModule(request.target);
  } catch (error) {
    return new Promise((resolve) => send({ type: 'load-error', ...describeLoadError(error) }, resolve));
  }
  if (request.mode === 'list') {
    return new Promise((resolve) =>
      send({ type: 'exports', listing: listExports(mod, request.target.kind) }, resolve),
    );
  }
  return runCalls(mod, request);
}

// A permanent listener keeps the IPC channel referenced, so a never-resolving call hangs (and is timed out by the host)
// instead of letting Node exit silently. The explicit exit once the last message has been sent ends the child even when
// the package left sockets, timers or intervals open.
function listen() {
  let started = false;
  process.on('message', (request) => {
    if (started) return;
    started = true;
    handle(request).then(
      () => process.exit(0),
      () => process.exit(1),
    );
  });
}
if (require.main === module) listen();
module.exports = { selectReceiver, classifyCallStyle };
