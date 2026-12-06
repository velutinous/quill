// The disassembler: renders a compiled chunk as human-readable bytecode.
// It is what the playground shows in its "bytecode" panel, and a handy way to
// see exactly what the compiler produced.

import { OP, OP_NAME } from "./opcodes.js";
import { quillStr } from "./vm.js";

function disToLines(fn, out, prefix) {
  const code = fn.chunk.code;
  const consts = fn.chunk.constants;
  let ip = 0;
  const pad = (n) => String(n).padStart(4, "0");

  while (ip < code.length) {
    const start = ip;
    const op = code[ip++];
    const name = (OP_NAME[op] || `?${op}`).padEnd(14, " ");
    const line = (extra = "") => out.push(`${prefix}${pad(start)}  ${name}${extra}`);

    switch (op) {
      case OP.CONSTANT:
      case OP.GET_GLOBAL:
      case OP.DEFINE_GLOBAL:
      case OP.SET_GLOBAL: {
        const idx = code[ip++];
        const v = consts[idx];
        line(`${idx}  (${typeof v === "object" ? "<fn>" : quillStr(v)})`);
        break;
      }
      case OP.GET_LOCAL:
      case OP.SET_LOCAL:
      case OP.GET_UPVALUE:
      case OP.SET_UPVALUE:
      case OP.CALL: {
        line(`${code[ip++]}`);
        break;
      }
      case OP.JUMP:
      case OP.JUMP_IF_FALSE: {
        const hi = code[ip++],
          lo = code[ip++];
        const off = (hi << 8) | lo;
        line(`-> ${pad(ip + off)}`);
        break;
      }
      case OP.LOOP: {
        const hi = code[ip++],
          lo = code[ip++];
        const off = (hi << 8) | lo;
        line(`-> ${pad(ip - off)}`);
        break;
      }
      case OP.ARRAY:
      case OP.MAP: {
        const hi = code[ip++],
          lo = code[ip++];
        line(`${(hi << 8) | lo}`);
        break;
      }
      case OP.CLOSURE: {
        const idx = code[ip++];
        const f = consts[idx];
        line(`${idx}  <fn ${f.name}> (${f.upvalueCount} upvalues)`);
        for (let i = 0; i < f.upvalueCount; i++) {
          const isLocal = code[ip++];
          const index = code[ip++];
          out.push(`${prefix}      | ${isLocal ? "local" : "upvalue"} ${index}`);
        }
        break;
      }
      default:
        line();
    }
  }
  // Recurse into nested functions so the whole program is visible.
  for (const v of consts) {
    if (v && v.chunk) {
      out.push(`${prefix}`);
      out.push(`${prefix}<fn ${v.name}> arity ${v.arity}:`);
      disToLines(v, out, prefix + "  ");
    }
  }
}

export function disassemble(fn) {
  const out = [`<fn ${fn.name}> arity ${fn.arity}:`];
  disToLines(fn, out, "  ");
  return out.join("\n");
}
