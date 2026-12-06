// Quill — a small programming language with a bytecode compiler and a stack VM.
// Public API: run source, or walk the stages (tokenize → parse → compile → run).

import { tokenize } from "./lexer.js";
import { parse } from "./parser.js";
import { compile } from "./compiler.js";
import { run } from "./vm.js";

export { tokenize, LexError, T } from "./lexer.js";
export { parse, ParseError } from "./parser.js";
export { compile, CompileError } from "./compiler.js";
export { run, RuntimeError, quillStr, quillType } from "./vm.js";
export { disassemble } from "./disasm.js";

// Compile source text to a top-level function (a chunk of bytecode).
// Pass { repl: true } to make a trailing bare expression the result value.
export function compileSource(source, opts = {}) {
  return compile(parse(tokenize(source)), opts);
}

// Compile and run source text. Returns { output: string[], value, globals }.
// `value` is the value of the program's final expression (nil if it ends in a
// statement) — a convenience for embedding, like eval returning its last value.
export function interpret(source, opts = {}) {
  return run(compileSource(source, { repl: true }), opts);
}
