#!/usr/bin/env node
// The Quill command-line tool.
//
//   quill <file.ql>          run a program
//   quill run <file.ql>      run a program (explicit)
//   quill -e "<source>"      run a one-line program
//   quill disasm <file.ql>   show the compiled bytecode
//   quill                    start the REPL (reads from stdin if piped)
//
// Reads a program from stdin when no file is given and input is piped.

import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import {
  tokenize,
  parse,
  compile,
  run,
  disassemble,
  compileSource,
  optimize,
  quillStr,
  LexError,
  ParseError,
  CompileError,
  RuntimeError,
  T,
} from "../lib/index.js";

const VERSION = "0.1.0";

function fail(msg) {
  process.stderr.write(msg + "\n");
  process.exit(1);
}

// Turn any Quill-stage error into a short, labelled message.
function describe(err) {
  if (err instanceof LexError) return "lex error: " + err.message;
  if (err instanceof ParseError) return "parse error: " + err.message;
  if (err instanceof CompileError) return "compile error: " + err.message;
  if (err instanceof RuntimeError) return "runtime error: " + err.message;
  return err.stack || String(err);
}

// Constant folding is on by default; `--no-optimize` turns it off.
let OPTIMIZE = true;

function runSource(source, name) {
  let fn;
  try {
    fn = compileSource(source, { optimize: OPTIMIZE });
  } catch (err) {
    fail(describe(err) + (name ? ` [${name}]` : ""));
  }
  let result;
  try {
    result = run(fn, { onPrint: (line) => process.stdout.write(line + "\n") });
  } catch (err) {
    fail(describe(err) + (name ? ` [${name}]` : ""));
  }
  return result;
}

function disasmSource(source, name) {
  try {
    const fn = compileSource(source, { optimize: OPTIMIZE });
    process.stdout.write(disassemble(fn) + "\n");
  } catch (err) {
    fail(describe(err) + (name ? ` [${name}]` : ""));
  }
}

function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

// The read-eval-print loop. Buffers lines until the source parses, so a
// multi-line function or block can be typed across several prompts. State
// (globals) does not carry between entries — each complete entry runs fresh,
// which keeps the implementation honest and the VM stateless.
function repl() {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  process.stdout.write(`Quill ${VERSION} — type .help for commands, .exit to quit\n`);
  let buffer = "";
  const prompt = () => rl.setPrompt(buffer ? "...  " : "quill> ");

  // An entry is "ready" to run once its delimiters balance. We lex it and
  // track nesting depth; an unterminated string or block comment makes the
  // lexer throw, which also means "keep reading". A missing trailing
  // semicolon is forgiven at run time, so it does not block readiness.
  const ready = (src) => {
    let toks;
    try {
      toks = tokenize(src);
    } catch (err) {
      if (err instanceof LexError && /unterminated/.test(err.message)) return false;
      return true; // a real lex error: surface it on run
    }
    let depth = 0;
    for (const t of toks) {
      if (t.type === T.LPAREN || t.type === T.LBRACE || t.type === T.LBRACKET) depth++;
      else if (t.type === T.RPAREN || t.type === T.RBRACE || t.type === T.RBRACKET)
        depth--;
    }
    return depth <= 0;
  };

  // Parse an entry, retrying once with an appended ";" so the REPL accepts a
  // bare expression like `1 + 2` without a trailing semicolon.
  const parseEntry = (src) => {
    try {
      return parse(tokenize(src));
    } catch (err) {
      if (err instanceof ParseError && /SEMI|got EOF/.test(err.message)) {
        return parse(tokenize(src + ";"));
      }
      throw err;
    }
  };

  // Definitions persist across entries by threading one globals map through.
  let session = null;

  prompt();
  rl.prompt();
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!buffer && trimmed === ".exit") return rl.close();
    if (!buffer && trimmed === ".help") {
      process.stdout.write(
        ".help  show this  ·  .exit  quit  ·  end a line with { to continue\n",
      );
      prompt();
      return rl.prompt();
    }
    buffer += line + "\n";
    if (buffer.trim() && ready(buffer)) {
      const src = buffer;
      buffer = "";
      try {
        const ast = OPTIMIZE ? optimize(parseEntry(src)) : parseEntry(src);
        const fn = compile(ast, { repl: true });
        const result = run(fn, {
          globals: session,
          onPrint: (l) => process.stdout.write(l + "\n"),
        });
        session = result.globals; // carry definitions to the next entry
        if (result.value !== null && result.value !== undefined) {
          process.stdout.write("=> " + quillStr(result.value) + "\n");
        }
      } catch (err) {
        process.stdout.write(describe(err) + "\n");
      }
    }
    prompt();
    rl.prompt();
  });
  rl.on("close", () => {
    process.stdout.write("\n");
    process.exit(0);
  });
}

function main(argv) {
  const args = argv.slice(2).filter((a) => {
    if (a === "--no-optimize") {
      OPTIMIZE = false;
      return false; // consume the flag, wherever it appears
    }
    return true;
  });

  if (args[0] === "--version" || args[0] === "-v") {
    process.stdout.write(VERSION + "\n");
    return;
  }
  if (args[0] === "--help" || args[0] === "-h") {
    process.stdout.write(
      [
        "quill <file.ql>        run a program",
        "quill run <file.ql>    run a program",
        'quill -e "<source>"    run a one-line program',
        "quill disasm <file>    show the compiled bytecode",
        "quill                  start the REPL",
        "",
        "--no-optimize          disable constant folding (any command)",
      ].join("\n") + "\n",
    );
    return;
  }

  if (args[0] === "-e") {
    if (args[1] === undefined) fail("-e needs a program string");
    runSource(args[1], "-e");
    return;
  }

  if (args[0] === "disasm") {
    if (!args[1]) fail("disasm needs a file");
    disasmSource(readFileSync(args[1], "utf8"), args[1]);
    return;
  }

  let file = args[0];
  if (file === "run") file = args[1];

  if (file) {
    let source;
    try {
      source = readFileSync(file, "utf8");
    } catch {
      fail(`cannot read file: ${file}`);
    }
    runSource(source, file);
    return;
  }

  // No file argument: run piped stdin, or start the REPL on a terminal.
  if (!process.stdin.isTTY) {
    const source = readStdin();
    if (source.trim()) runSource(source, "<stdin>");
    return;
  }
  repl();
}

main(process.argv);
