// The virtual machine: a stack-based bytecode interpreter.
//
// It runs the chunk produced by the compiler against a value stack and a set of
// call frames. Closures carry their captured variables as "upvalues", which
// start out pointing at a slot on the stack and are "closed" (copied to the
// heap) when that slot goes out of scope — so a returned function keeps working.

import { OP } from "./opcodes.js";

export class RuntimeError extends Error {}

// Runtime value helpers -------------------------------------------------------
const isNil = (v) => v === null || v === undefined;
const isFalsey = (v) => v === null || v === undefined || v === false;

export function quillType(v) {
  if (isNil(v)) return "nil";
  if (typeof v === "number") return "number";
  if (typeof v === "string") return "string";
  if (typeof v === "boolean") return "boolean";
  if (Array.isArray(v)) return "array";
  if (v instanceof Map) return "map";
  if (v && v.__closure) return "function";
  if (v && v.__native) return "function";
  return "value";
}

export function quillStr(v) {
  if (isNil(v)) return "nil";
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") return numStr(v);
  if (Array.isArray(v)) return "[" + v.map(quillStr).join(", ") + "]";
  if (v instanceof Map) {
    return (
      "{" +
      [...v.entries()].map(([k, val]) => `${k}: ${quillStr(val)}`).join(", ") +
      "}"
    );
  }
  if (v && v.__closure) return `<fn ${v.fn.name}>`;
  if (v && v.__native) return `<native ${v.name}>`;
  return String(v);
}
function numStr(n) {
  if (Number.isInteger(n)) return String(n);
  return String(n);
}

function valuesEqual(a, b) {
  if (isNil(a) && isNil(b)) return true;
  const ta = typeof a,
    tb = typeof b;
  if (ta !== tb) return false;
  if (ta === "number" || ta === "string" || ta === "boolean") return a === b;
  return a === b; // arrays/maps/functions by identity
}

// Native (built-in) functions -------------------------------------------------
function makeNatives(vm) {
  const n = (name, arity, fn) => ({ __native: true, name, arity, fn });
  const need = (name, v, type) => {
    if (quillType(v) !== type)
      throw new RuntimeError(`${name}: expected a ${type}, got ${quillType(v)}`);
    return v;
  };
  return [
    n("print", -1, (args) => {
      vm.output.push(args.map(quillStr).join(" "));
      if (vm.onPrint) vm.onPrint(args.map(quillStr).join(" "));
      return null;
    }),
    n("str", 1, (a) => quillStr(a[0])),
    n("num", 1, (a) => {
      const x = Number(a[0]);
      return Number.isNaN(x) ? null : x;
    }),
    n("type", 1, (a) => quillType(a[0])),
    n("len", 1, (a) => {
      const v = a[0];
      if (typeof v === "string" || Array.isArray(v)) return v.length;
      if (v instanceof Map) return v.size;
      throw new RuntimeError(`len: cannot measure a ${quillType(v)}`);
    }),
    n("push", 2, (a) => {
      need("push", a[0], "array").push(a[1]);
      return a[0];
    }),
    n("pop", 1, (a) => {
      const arr = need("pop", a[0], "array");
      return arr.length ? arr.pop() : null;
    }),
    n("keys", 1, (a) => [...need("keys", a[0], "map").keys()]),
    n("values", 1, (a) => [...need("values", a[0], "map").values()]),
    n("has", 2, (a) => need("has", a[0], "map").has(quillStr(a[1]))),
    n("delete", 2, (a) => need("delete", a[0], "map").delete(quillStr(a[1]))),
    n("floor", 1, (a) => Math.floor(need("floor", a[0], "number"))),
    n("abs", 1, (a) => Math.abs(need("abs", a[0], "number"))),
    n("sqrt", 1, (a) => Math.sqrt(need("sqrt", a[0], "number"))),
    n("min", 2, (a) => Math.min(a[0], a[1])),
    n("max", 2, (a) => Math.max(a[0], a[1])),
    n("substr", 3, (a) => need("substr", a[0], "string").substr(a[1], a[2])),
    n("upper", 1, (a) => need("upper", a[0], "string").toUpperCase()),
    n("lower", 1, (a) => need("lower", a[0], "string").toLowerCase()),
    n("split", 2, (a) => need("split", a[0], "string").split(a[1])),
    n("join", 2, (a) => need("join", a[0], "array").map(quillStr).join(a[1])),
    n("clock", 0, () => vm.clock()),
  ];
}

// The machine ----------------------------------------------------------------
export function run(fn, opts = {}) {
  const vm = {
    output: [],
    onPrint: opts.onPrint || null,
    clock: opts.clock || (() => Date.now() / 1000),
  };
  const maxSteps = opts.maxSteps ?? 20_000_000;

  const stack = [];
  const frames = [];
  // A caller may pass a globals map to keep (e.g. the REPL, so definitions
  // persist between entries). Natives are (re)seeded every run so they bind
  // to this run's output and callbacks, never a stale one.
  const globals = opts.globals instanceof Map ? opts.globals : new Map();
  let openUpvalues = []; // { index, closed:false, value }

  for (const native of makeNatives(vm)) globals.set(native.name, native);

  const topClosure = { __closure: true, fn, upvalues: [] };
  stack.push(topClosure);
  frames.push({ closure: topClosure, ip: 0, base: 0 });

  const frame = () => frames[frames.length - 1];
  const chunkOf = (f) => f.closure.fn.chunk;
  const readByte = () => chunkOf(frame()).code[frame().ip++];
  const readU16 = () => {
    const hi = readByte();
    const lo = readByte();
    return (hi << 8) | lo;
  };
  const readConst = () => chunkOf(frame()).constants[readByte()];
  const peek = (d = 0) => stack[stack.length - 1 - d];
  const err = (m) => {
    throw new RuntimeError(m);
  };

  function captureUpvalue(slotIndex) {
    for (const uv of openUpvalues) if (uv.index === slotIndex) return uv;
    const uv = { index: slotIndex, closed: false, value: undefined };
    openUpvalues.push(uv);
    return uv;
  }
  function closeUpvalues(fromIndex) {
    openUpvalues = openUpvalues.filter((uv) => {
      if (uv.index >= fromIndex) {
        uv.value = stack[uv.index];
        uv.closed = true;
        return false;
      }
      return true;
    });
  }
  const readUpvalue = (uv) => (uv.closed ? uv.value : stack[uv.index]);
  const writeUpvalue = (uv, v) => {
    if (uv.closed) uv.value = v;
    else stack[uv.index] = v;
  };

  function callValue(callee, argCount) {
    if (callee && callee.__closure) {
      const f = callee.fn;
      if (argCount !== f.arity) {
        err(`${f.name} expects ${f.arity} argument(s), got ${argCount}`);
      }
      const base = stack.length - argCount - 1;
      frames.push({ closure: callee, ip: 0, base });
      if (frames.length > 1024) err("stack overflow (recursion too deep)");
      return;
    }
    if (callee && callee.__native) {
      const args = stack.slice(stack.length - argCount);
      if (callee.arity !== -1 && callee.arity !== argCount) {
        err(`${callee.name} expects ${callee.arity} argument(s), got ${argCount}`);
      }
      const result = callee.fn(args);
      stack.length = stack.length - argCount - 1; // pop args + the native
      stack.push(result === undefined ? null : result);
      return;
    }
    err(`can only call functions, not a ${quillType(callee)}`);
  }

  function indexGet(obj, key) {
    if (Array.isArray(obj)) {
      if (typeof key !== "number") err("array index must be a number");
      let i = key < 0 ? obj.length + key : key;
      return i >= 0 && i < obj.length ? obj[i] : null;
    }
    if (obj instanceof Map) return obj.has(quillStr(key)) ? obj.get(quillStr(key)) : null;
    if (typeof obj === "string") {
      let i = key < 0 ? obj.length + key : key;
      return i >= 0 && i < obj.length ? obj[i] : null;
    }
    err(`cannot index a ${quillType(obj)}`);
  }
  function indexSet(obj, key, value) {
    if (Array.isArray(obj)) {
      if (typeof key !== "number") err("array index must be a number");
      let i = key < 0 ? obj.length + key : key;
      if (i < 0 || i >= obj.length) err(`array index ${key} out of range`);
      obj[i] = value;
      return;
    }
    if (obj instanceof Map) {
      obj.set(quillStr(key), value);
      return;
    }
    err(`cannot assign into a ${quillType(obj)}`);
  }

  // The dispatch loop.
  let steps = 0;
  for (;;) {
    if (++steps > maxSteps) err("step limit exceeded (possible infinite loop)");
    const op = readByte();
    switch (op) {
      case OP.CONSTANT:
        stack.push(readConst());
        break;
      case OP.NIL:
        stack.push(null);
        break;
      case OP.TRUE:
        stack.push(true);
        break;
      case OP.FALSE:
        stack.push(false);
        break;
      case OP.POP:
        stack.pop();
        break;
      case OP.GET_LOCAL:
        stack.push(stack[frame().base + readByte()]);
        break;
      case OP.SET_LOCAL:
        stack[frame().base + readByte()] = peek();
        break;
      case OP.GET_GLOBAL: {
        const name = readConst();
        if (!globals.has(name)) err(`undefined variable '${name}'`);
        stack.push(globals.get(name));
        break;
      }
      case OP.DEFINE_GLOBAL:
        globals.set(readConst(), stack.pop());
        break;
      case OP.SET_GLOBAL: {
        const name = readConst();
        if (!globals.has(name)) err(`undefined variable '${name}'`);
        globals.set(name, peek());
        break;
      }
      case OP.GET_UPVALUE:
        stack.push(readUpvalue(frame().closure.upvalues[readByte()]));
        break;
      case OP.SET_UPVALUE:
        writeUpvalue(frame().closure.upvalues[readByte()], peek());
        break;
      case OP.EQUAL: {
        const b = stack.pop(),
          a = stack.pop();
        stack.push(valuesEqual(a, b));
        break;
      }
      case OP.GREATER:
      case OP.LESS: {
        const b = stack.pop(),
          a = stack.pop();
        const ta = typeof a,
          tb = typeof b;
        if ((ta === "number" && tb === "number") || (ta === "string" && tb === "string")) {
          stack.push(op === OP.GREATER ? a > b : a < b);
        } else err(`cannot compare ${quillType(a)} and ${quillType(b)}`);
        break;
      }
      case OP.ADD: {
        const b = stack.pop(),
          a = stack.pop();
        if (typeof a === "number" && typeof b === "number") stack.push(a + b);
        else if (typeof a === "string" || typeof b === "string")
          stack.push(quillStr(a) + quillStr(b));
        else err(`cannot add ${quillType(a)} and ${quillType(b)}`);
        break;
      }
      case OP.SUB:
      case OP.MUL:
      case OP.DIV:
      case OP.MOD: {
        const b = stack.pop(),
          a = stack.pop();
        if (typeof a !== "number" || typeof b !== "number")
          err(`arithmetic needs numbers, got ${quillType(a)} and ${quillType(b)}`);
        if ((op === OP.DIV || op === OP.MOD) && b === 0) err("division by zero");
        stack.push(
          op === OP.SUB ? a - b : op === OP.MUL ? a * b : op === OP.DIV ? a / b : a % b,
        );
        break;
      }
      case OP.NOT:
        stack.push(isFalsey(stack.pop()));
        break;
      case OP.NEGATE: {
        const v = stack.pop();
        if (typeof v !== "number") err(`cannot negate a ${quillType(v)}`);
        stack.push(-v);
        break;
      }
      case OP.JUMP: {
        const off = readU16();
        frame().ip += off;
        break;
      }
      case OP.JUMP_IF_FALSE: {
        const off = readU16();
        if (isFalsey(peek())) frame().ip += off;
        break;
      }
      case OP.LOOP: {
        const off = readU16();
        frame().ip -= off;
        break;
      }
      case OP.CALL: {
        const argCount = readByte();
        callValue(peek(argCount), argCount);
        break;
      }
      case OP.CLOSURE: {
        const f = readConst();
        const closure = { __closure: true, fn: f, upvalues: [] };
        for (let i = 0; i < f.upvalueCount; i++) {
          const isLocal = readByte();
          const index = readByte();
          closure.upvalues.push(
            isLocal
              ? captureUpvalue(frame().base + index)
              : frame().closure.upvalues[index],
          );
        }
        stack.push(closure);
        break;
      }
      case OP.CLOSE_UPVALUE:
        closeUpvalues(stack.length - 1);
        stack.pop();
        break;
      case OP.RETURN: {
        const result = stack.pop();
        const finished = frames.pop();
        closeUpvalues(finished.base);
        if (frames.length === 0) {
          return { output: vm.output, value: result, globals };
        }
        stack.length = finished.base;
        stack.push(result);
        break;
      }
      case OP.ARRAY: {
        const count = readU16();
        const arr = stack.splice(stack.length - count, count);
        stack.push(arr);
        break;
      }
      case OP.MAP: {
        const count = readU16();
        const flat = stack.splice(stack.length - count * 2, count * 2);
        const m = new Map();
        for (let i = 0; i < flat.length; i += 2) m.set(quillStr(flat[i]), flat[i + 1]);
        stack.push(m);
        break;
      }
      case OP.INDEX_GET: {
        const key = stack.pop(),
          obj = stack.pop();
        stack.push(indexGet(obj, key));
        break;
      }
      case OP.INDEX_SET: {
        const value = stack.pop(),
          key = stack.pop(),
          obj = stack.pop();
        indexSet(obj, key, value);
        stack.push(value);
        break;
      }
      default:
        err(`unknown opcode ${op}`);
    }
  }
}
