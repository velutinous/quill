# ✒ Quill

A small, real programming language — with a hand-written lexer, a Pratt
parser, a single-pass **bytecode compiler** and a **stack virtual machine** —
written from scratch in plain JavaScript. **Zero dependencies.**

**[▶ Try it live in your browser](https://velutinous.github.io/quill/demo/)** —
the playground runs the actual compiler and VM, and shows you the bytecode they
produce.

```
source  ──►  lexer  ──►  parser  ──►  compiler  ──►  bytecode  ──►  stack VM
            (tokens)     (AST)      (single pass)                   (output)
```

Quill is not a toy that walks a syntax tree. It **compiles to bytecode** and
executes on a register-free stack machine, with real closures (captured
variables stay alive after their scope returns), proper lexical scoping,
short-circuit logic, first-class functions, arrays and maps — the same design
as production bytecode languages like Lua and CPython, in about 1,500 lines you
can read in an afternoon.

---

## A taste

```quill
// Closures capture the variables they need and keep them alive.
fn makeCounter(start) {
  let n = start;
  return fn() {
    n = n + 1;
    return n;
  };
}

let next = makeCounter(10);
print(next());   // 11
print(next());   // 12

// First-class functions, arrays and maps.
fn map(xs, f) {
  let out = [];
  for (let i = 0; i < len(xs); i = i + 1) { push(out, f(xs[i])); }
  return out;
}

print(map([1, 2, 3, 4], fn(x) { return x * x; }));   // [1, 4, 9, 16]

let user = { name: "Ada", born: 1815 };
print(user.name + " (" + str(user.born) + ")");       // Ada (1815)
```

## Run it

Quill needs only Node 20+ — nothing to install.

```bash
# Run a program
node bin/quill.js examples.ql

# Run a one-liner
node bin/quill.js -e 'fn fib(n){ if(n<2){return n;} return fib(n-1)+fib(n-2);} print(fib(20));'
# => 6765

# Start the REPL (definitions persist; bare expressions echo their value)
node bin/quill.js
quill> let x = 21
quill> x * 2
=> 42

# See the bytecode the compiler emits (add --no-optimize to see it unfolded)
node bin/quill.js disasm program.ql
```

Or embed it:

```js
import { interpret } from "./lib/index.js";

const { output, value } = interpret(`print("hello"); 2 + 40;`);
console.log(output); // ["hello"]
console.log(value);  // 42
```

## The language

| Feature | Example |
| --- | --- |
| Variables | `let x = 10;` |
| Functions & recursion | `fn fib(n) { ... }` |
| Function expressions / closures | `let f = fn(x) { return x + 1; };` |
| Conditionals | `if (a > b) { ... } else { ... }` |
| Loops | `while (c) { ... }`  ·  `for (let i = 0; i < n; i = i + 1) { ... }` |
| Early exit | `break;`  ·  `continue;` (unwind locals and close captured variables correctly) |
| Arithmetic & comparison | `+ - * / %`  ·  `== != < <= > >=` |
| Short-circuit logic | `a and b`  ·  `a or b`  ·  `not a` |
| Strings | `"hello " + name` |
| Arrays | `let xs = [1, 2, 3]; xs[0];` |
| Maps | `let m = { key: value }; m.key;  m["key"];` |

Built-in functions include `print`, `str`, `num`, `type`, `len`, `push`, `pop`,
`keys`, `values`, `has`, `delete`, `floor`, `abs`, `sqrt`, `min`, `max`,
`substr`, `upper`, `lower`, `split`, `join` and `clock`.

## How it works

The implementation is split into stages you can read independently:

| File | Stage | What it does |
| --- | --- | --- |
| [`lib/lexer.js`](lib/lexer.js) | **Lexer** | Scans source text into tokens; tracks line numbers; handles strings, numbers, comments. |
| [`lib/parser.js`](lib/parser.js) | **Parser** | Recursive descent with **Pratt-style precedence climbing** for expressions; builds an AST. |
| [`lib/optimize.js`](lib/optimize.js) | **Optimizer** | A **constant-folding** pass over the AST: `2 + 3 * 4` becomes the literal `14` before a single byte is emitted. On by default; behaviour-preserving. |
| [`lib/compiler.js`](lib/compiler.js) | **Compiler** | A **single pass** over the AST that emits bytecode and resolves every variable to a stack slot, an upvalue, or a global — in the style of *Crafting Interpreters*' "clox". |
| [`lib/vm.js`](lib/vm.js) | **VM** | A **stack machine** that executes the bytecode, with call frames, upvalues, and a step budget so runaway loops terminate. |
| [`lib/disasm.js`](lib/disasm.js) | **Disassembler** | Renders a compiled function's bytecode so you can see exactly what runs. |

Two details worth calling out, because they are what separate a tree-walker
from a real bytecode language:

- **Closures via upvalues.** When a nested function refers to a variable in an
  enclosing scope, the compiler records an *upvalue*. At runtime that upvalue
  first points at a live stack slot; when the slot goes out of scope it is
  *closed* — copied to the heap — so the returned function keeps working. This
  is how `makeCounter` above keeps counting.

- **Jumps are patched.** `if`, `while`, `for`, `break`/`continue` and
  short-circuit `and`/`or` all compile to conditional jumps whose offsets are
  *back-patched* once the compiler knows how far to jump. The disassembler shows
  the resolved targets.

- **Constants are folded.** Before compiling, an optimizer pass evaluates
  expressions whose operands are already known — `2 * 3.14159 * 10` compiles
  straight to `62.8318`, `"a" + "b"` to `"ab"` — and simplifies short-circuit
  logic. It is careful never to change behaviour: it won't fold `10 / 0`
  (so the runtime error is preserved) or mixed-type operations the VM handles
  specially. Toggle **Optimize** in the playground, or pass `--no-optimize` to
  the CLI, to watch the bytecode grow back.

## Tests

```bash
node --test
```

The suite runs real programs end to end — arithmetic and precedence, scoping,
recursion (`fib(20) == 6765`), four kinds of closure, control flow at exact
iteration counts, `break`/`continue` (including the stack unwinding when a
closure has captured a loop-body variable), data structures, runtime-error
reporting, the infinite-loop step budget, and the optimizer (that folded and
unfolded programs print identically, and that it never folds a division by zero) — plus the REPL's last-expression value and
persistent globals. Every feature in the table above is exercised by a program
that must produce the right answer.

## License

[MIT](LICENSE)
