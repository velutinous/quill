import { test } from "node:test";
import assert from "node:assert/strict";
import {
  interpret,
  compileSource,
  compile,
  parse as parseSrc,
  tokenize as lex,
  run,
  disassemble,
  optimize,
  tokenize,
  parse,
  RuntimeError,
  CompileError,
} from "../lib/index.js";

// Run source and return the printed lines.
function out(src) {
  return interpret(src).output;
}
// Run source and return the single printed line (convenience).
function one(src) {
  const o = out(src);
  return o[o.length - 1];
}

// --- expressions and precedence ----------------------------------------------

test("arithmetic respects precedence", () => {
  assert.equal(one("print(1 + 2 * 3);"), "7");
  assert.equal(one("print((1 + 2) * 3);"), "9");
  assert.equal(one("print(10 - 2 - 3);"), "5"); // left associative
  assert.equal(one("print(7 % 3);"), "1");
  assert.equal(one("print(-5 + 3);"), "-2");
  assert.equal(one("print(2 + 3 < 10 == true);"), "true");
});

test("strings concatenate and index", () => {
  assert.equal(one('print("ab" + "cd");'), "abcd");
  assert.equal(one('print("count: " + 42);'), "count: 42");
  assert.equal(one('print("hello"[1]);'), "e");
  assert.equal(one('print("hello"[-1]);'), "o");
  assert.equal(one('print(upper("hi") + lower("YO"));'), "HIyo");
});

test("logical operators short-circuit", () => {
  assert.equal(one("print(false and 1 / 0);"), "false"); // right side never runs
  assert.equal(one("print(true or 1 / 0);"), "true");
  assert.equal(one("print(nil or 5);"), "5");
  assert.equal(one("print(3 and 4);"), "4");
});

// --- variables and scope -----------------------------------------------------

test("globals and block scoping", () => {
  assert.equal(
    one(`
      let x = 1;
      { let x = 2; print(x); }
    `),
    "2",
  );
  assert.equal(
    out(`
      let x = 1;
      { let x = 2; print(x); }
      print(x);
    `).join(","),
    "2,1",
  );
});

test("assignment is an expression", () => {
  assert.equal(one("let a = 1; print(a = a + 5);"), "6");
});

// --- control flow ------------------------------------------------------------

test("if / else", () => {
  assert.equal(one("if (2 > 1) print(\"yes\"); else print(\"no\");"), "yes");
  assert.equal(one("if (2 < 1) print(\"yes\"); else print(\"no\");"), "no");
});

test("while and for loops", () => {
  assert.equal(
    one(`
      let i = 0; let sum = 0;
      while (i < 5) { sum = sum + i; i = i + 1; }
      print(sum);
    `),
    "10",
  );
  assert.equal(
    one(`
      let sum = 0;
      for (let i = 1; i <= 100; i = i + 1) sum = sum + i;
      print(sum);
    `),
    "5050",
  );
});

// --- functions and recursion -------------------------------------------------

test("functions, parameters and return", () => {
  assert.equal(one("fn add(a, b) { return a + b; } print(add(3, 4));"), "7");
  assert.equal(one("fn id(x) { return x; } print(id(id(id(9))));"), "9");
});

test("recursion computes fibonacci", () => {
  assert.equal(
    one(`
      fn fib(n) { if (n < 2) return n; return fib(n - 1) + fib(n - 2); }
      print(fib(20));
    `),
    "6765",
  );
});

test("a function with no explicit return yields nil", () => {
  assert.equal(one("fn f() { } print(f());"), "nil");
});

// --- closures (the signature feature) ----------------------------------------

test("a closure captures its enclosing variable", () => {
  assert.equal(
    one(`
      fn makeAdder(n) { return fn(x) { return x + n; }; }
      let add10 = makeAdder(10);
      print(add10(5));
    `),
    "15",
  );
});

test("a counter closure keeps private, mutable state", () => {
  assert.equal(
    out(`
      fn counter() {
        let c = 0;
        return fn() { c = c + 1; return c; };
      }
      let next = counter();
      print(next()); print(next()); print(next());
    `).join(","),
    "1,2,3",
  );
});

test("two closures share one captured variable", () => {
  assert.equal(
    out(`
      fn pair() {
        let v = 0;
        let get = fn() { return v; };
        let set = fn(x) { v = x; };
        return [get, set];
      }
      let p = pair();
      let get = p[0]; let set = p[1];
      set(99);
      print(get());
    `).join(","),
    "99",
  );
});

test("independent closures do not share state", () => {
  assert.equal(
    out(`
      fn counter() { let c = 0; return fn() { c = c + 1; return c; }; }
      let a = counter(); let b = counter();
      print(a()); print(a()); print(b());
    `).join(","),
    "1,2,1",
  );
});

// --- data structures ---------------------------------------------------------

test("arrays: literal, index, assign, push/pop, len", () => {
  assert.equal(one("let a = [1, 2, 3]; print(a[1]);"), "2");
  assert.equal(one("let a = [1, 2, 3]; a[0] = 10; print(a[0]);"), "10");
  assert.equal(one("let a = [1]; push(a, 2); push(a, 3); print(len(a));"), "3");
  assert.equal(one("let a = [1, 2, 3]; print(pop(a)); "), "3");
  assert.equal(one("print([1,2,3][-1]);"), "3");
});

test("maps: literal, dot and bracket access, keys, has", () => {
  assert.equal(one('let m = {name: "quill", x: 1}; print(m.name);'), "quill");
  assert.equal(one('let m = {a: 1}; m["b"] = 2; print(m["b"]);'), "2");
  assert.equal(one('let m = {a: 1, b: 2}; print(len(keys(m)));'), "2");
  assert.equal(one('let m = {a: 1}; print(has(m, "a"));'), "true");
  assert.equal(one('let m = {a: 1}; print(has(m, "z"));'), "false");
});

test("a program that combines everything", () => {
  // Sum the even Fibonacci numbers below 100, functional style.
  assert.equal(
    one(`
      fn makeFibs(limit) {
        let out = [];
        let a = 0; let b = 1;
        while (a < limit) {
          push(out, a);
          let t = a + b; a = b; b = t;
        }
        return out;
      }
      let fibs = makeFibs(100);
      let total = 0;
      for (let i = 0; i < len(fibs); i = i + 1) {
        if (fibs[i] % 2 == 0) total = total + fibs[i];
      }
      print(total);
    `),
    "44", // 0 + 2 + 8 + 34
  );
});

// --- native functions --------------------------------------------------------

test("built-in functions", () => {
  assert.equal(one("print(len([1,2,3]));"), "3");
  assert.equal(one('print(type(42)); '), "number");
  assert.equal(one('print(type("x")); '), "string");
  assert.equal(one('print(type([])); '), "array");
  assert.equal(one("print(floor(3.7)); print(abs(-4));"), "4");
  assert.equal(one("print(str(123) + \"!\");"), "123!");
});

// --- the pipeline is real: stages are inspectable ----------------------------

test("tokenizer produces a terminated token stream", () => {
  const toks = tokenize("let x = 1 + 2;");
  assert.equal(toks[0].type, "LET");
  assert.equal(toks[toks.length - 1].type, "EOF");
});

test("parser builds the expected AST shape", () => {
  const ast = parse(tokenize("1 + 2 * 3;"));
  const e = ast.body[0].expr; // ExprStmt -> Binary(+)
  assert.equal(e.type, "Binary");
  assert.equal(e.op, "+");
  assert.equal(e.right.type, "Binary");
  assert.equal(e.right.op, "*"); // precedence: * binds tighter
});

test("compiler emits bytecode with a CLOSURE op for a function", () => {
  const fn = compileSource("fn f() { return 1; }");
  const text = disassemble(fn);
  assert.ok(text.includes("CLOSURE"), "expected a CLOSURE instruction");
  assert.ok(text.includes("RETURN"), "expected a RETURN instruction");
});

// --- runtime errors are reported, not silently wrong -------------------------

test("runtime errors throw RuntimeError", () => {
  assert.throws(() => interpret("print(x);"), RuntimeError); // undefined
  assert.throws(() => interpret("let f = 1; f();"), RuntimeError); // call non-fn
  assert.throws(() => interpret("print(1 + [1]);"), RuntimeError); // bad add
  assert.throws(() => interpret("print(10 / 0);"), RuntimeError); // div by zero
  assert.throws(() => interpret("fn f(a) {} f(1, 2);"), RuntimeError); // arity
});

test("an infinite loop is cut off by the step budget", () => {
  assert.throws(
    () => interpret("while (true) {}", { maxSteps: 100000 }),
    /step limit/,
  );
});

// --- loops and jumps execute at the right offsets ----------------------------
// (regression: a compound-assignment bug once applied jump/loop offsets to the
// pre-advance instruction pointer, landing two bytes early.)

test("a while loop runs the exact number of iterations", () => {
  assert.deepEqual(
    out("let i = 0; while (i < 3) { print(i); i = i + 1; }"),
    ["0", "1", "2"],
  );
});

test("a for loop with a continue-style increment runs correctly", () => {
  assert.deepEqual(
    out("let s = 0; for (let k = 1; k <= 10; k = k + 1) { s = s + k; } print(s);"),
    ["55"],
  );
});

test("logical operators short-circuit via jumps", () => {
  assert.deepEqual(out("print(false and crash); print(true or crash);"), [
    "false",
    "true",
  ]);
});

// --- break and continue ------------------------------------------------------

test("break exits a while loop early", () => {
  assert.deepEqual(
    out("let i = 0; while (true) { if (i == 3) { break; } print(i); i = i + 1; }"),
    ["0", "1", "2"],
  );
});

test("continue in a for loop still runs the increment", () => {
  // If continue skipped the increment this would loop forever.
  assert.deepEqual(
    out("for (let i = 0; i < 8; i = i + 1) { if (i % 3 != 0) { continue; } print(i); }"),
    ["0", "3", "6"],
  );
});

test("break only exits the innermost loop", () => {
  assert.deepEqual(
    out(
      "for (let i = 0; i < 3; i = i + 1) { for (let j = 0; j < 3; j = j + 1) { if (j == 1) { break; } print(str(i) + str(j)); } }",
    ),
    ["00", "10", "20"],
  );
});

test("break leaves the stack clean for code after the loop", () => {
  assert.deepEqual(
    out(
      "let r = 0; let i = 0; while (i < 10) { i = i + 1; if (i == 5) { break; } r = r + i; } print(r + i);",
    ),
    ["15"], // r = 1+2+3+4 = 10, i = 5, so r + i = 15
  );
});

test("break discards body locals (even captured ones) correctly", () => {
  // Each iteration declares a local captured by a closure, then breaks.
  assert.deepEqual(
    out(
      "let fns = []; for (let i = 0; i < 5; i = i + 1) { let k = i * 10; push(fns, fn() { return k; }); if (i == 2) { break; } } print(fns[0]()); print(fns[2]()); print(len(fns));",
    ),
    ["0", "20", "3"],
  );
});

test("break and continue outside a loop are compile errors", () => {
  assert.throws(() => interpret("break;"), CompileError);
  assert.throws(() => interpret("fn f() { continue; } f();"), CompileError);
});

// --- constant-folding optimizer ----------------------------------------------

function bytes(src, opts) {
  return compile(parseSrc(lex(src)), opts).chunk.code.length;
}

test("the optimizer folds a constant expression to fewer bytes", () => {
  const src = "print(2 + 3 * 4);";
  const unopt = compile(parseSrc(lex(src))).chunk;
  const opt = compile(optimize(parseSrc(lex(src)))).chunk;
  assert.ok(opt.code.length < unopt.code.length, "optimized bytecode should be shorter");
  assert.ok(opt.constants.includes(14), "2 + 3 * 4 should fold to the constant 14");
});

test("optimized and unoptimized programs produce identical output", () => {
  const progs = [
    'print(2 + 3 * 4); print("a" + "b"); print(1 < 2); print(not nil);',
    "print(true and 7); print(false or 9); print(-(3 + 4));",
    "let x = 2; for (let i = 0; i < 1 + 1; i = i + 1) { print(x * 3); }",
    'print("n=" + 1); print(nil == 0);', // mixed cases the optimizer must NOT fold
  ];
  for (const p of progs) {
    const a = run(compileSource(p, { optimize: false })).output;
    const b = run(compileSource(p, { optimize: true })).output;
    assert.deepEqual(b, a, `mismatch for: ${p}`);
  }
});

test("the optimizer does not fold division by zero (it stays a runtime error)", () => {
  assert.ok(bytes("print(10 / 0);", { optimize: true }) >= 5);
  assert.throws(() => interpret("print(10 / 0);"), RuntimeError);
});

test("the optimizer leaves the input AST unmutated", () => {
  const ast = parseSrc(lex("print(2 + 3);"));
  const before = JSON.stringify(ast);
  optimize(ast);
  assert.equal(JSON.stringify(ast), before);
});

// --- REPL support: last-expression value and persistent globals --------------

test("REPL mode returns the value of a trailing expression", () => {
  const fn = compile(parseSrc(lex("let x = 20; x + 1;")), { repl: true });
  const { value } = run(fn);
  assert.equal(value, 21);
});

test("REPL mode leaves a statement's result as nil", () => {
  const fn = compile(parseSrc(lex("let x = 1;")), { repl: true });
  const { value } = run(fn);
  assert.equal(value, null);
});

test("a shared globals map carries definitions between runs", () => {
  const first = run(compile(parseSrc(lex("fn sq(n) { return n * n; }"))));
  const second = run(compile(parseSrc(lex("sq(9);")), { repl: true }), {
    globals: first.globals,
  });
  assert.equal(second.value, 81);
});

test("natives still work when a globals map is reused", () => {
  const first = interpret("let a = 1;");
  const second = run(compile(parseSrc(lex('print("hi"); len("abc");')), { repl: true }), {
    globals: first.globals,
  });
  assert.equal(second.value, 3);
  assert.deepEqual(second.output, ["hi"]);
});
