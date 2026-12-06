// Quill — a small programming language with a bytecode compiler and a stack VM.
// Public API: run source, or walk the stages (tokenize → parse → compile → run).

import { tokenize } from "./lexer.js";
import { parse } from "./parser.js";
import { compile } from "./compiler.js";
import { optimize } from "./optimize.js";
import { run } from "./vm.js";

export { tokenize, LexError, T } from "./lexer.js";
export { parse, ParseError } from "./parser.js";
export { compile, CompileError } from "./compiler.js";
export { optimize } from "./optimize.js";
export { run, RuntimeError, quillStr, quillType } from "./vm.js";
export { disassemble } from "./disasm.js";

// Compile source text to a top-level function (a chunk of bytecode).
//   { repl: true }       make a trailing bare expression the result value
//   { optimize: false }  skip constant folding (on by default)
export function compileSource(source, opts = {}) {
  let ast = parse(tokenize(source));
  if (opts.optimize !== false) ast = optimize(ast);
  return compile(ast, opts);
}

// Compile and run source text. Returns { output: string[], value, globals }.
// `value` is the value of the program's final expression (nil if it ends in a
// statement) — a convenience for embedding, like eval returning its last value.
export function interpret(source, opts = {}) {
  return run(compileSource(source, { repl: true }), opts);
}
