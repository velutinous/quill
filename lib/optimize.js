// A constant-folding optimizer: an AST → AST pass run before compilation.
//
// It evaluates expressions whose operands are already known constants, so the
// compiler emits the answer directly. `2 + 3 * 4` becomes the literal `14`;
// `"a" + "b"` becomes `"ab"`; `true and x` becomes `x`. The transform is
// written to be behaviour-preserving: it never folds a case the VM would treat
// differently (mixed-type arithmetic, division by zero, comparing unlike
// types), so an optimized program prints exactly what the unoptimized one does.
//
// It is a pure function — it returns a new tree and never mutates the input.

export function optimize(ast) {
  return { ...ast, body: ast.body.map(stmt) };
}

// --- statements --------------------------------------------------------------

function stmt(node) {
  switch (node.type) {
    case "Let":
      return { ...node, init: node.init ? expr(node.init) : null };
    case "Fn":
      return { ...node, body: node.body.map(stmt) };
    case "Block":
      return { ...node, body: node.body.map(stmt) };
    case "If":
      return {
        ...node,
        cond: expr(node.cond),
        then: stmt(node.then),
        else: node.else ? stmt(node.else) : null,
      };
    case "While":
      return { ...node, cond: expr(node.cond), body: stmt(node.body) };
    case "For":
      return {
        ...node,
        init: node.init ? stmt(node.init) : null,
        cond: node.cond ? expr(node.cond) : null,
        incr: node.incr ? expr(node.incr) : null,
        body: stmt(node.body),
      };
    case "Return":
      return { ...node, value: node.value ? expr(node.value) : null };
    case "ExprStmt":
      return { ...node, expr: expr(node.expr) };
    case "Break":
    case "Continue":
      return node;
    default:
      return node;
  }
}

// --- expressions -------------------------------------------------------------

const isLiteral = (n) =>
  n.type === "Number" ||
  n.type === "String" ||
  n.type === "Bool" ||
  n.type === "Nil";

const litValue = (n) => (n.type === "Nil" ? null : n.value);
const isFalsey = (v) => v === null || v === undefined || v === false;

// Wrap a plain JS value back into a literal AST node.
function literal(v) {
  if (v === null || v === undefined) return { type: "Nil" };
  if (typeof v === "number") return { type: "Number", value: v };
  if (typeof v === "string") return { type: "String", value: v };
  if (typeof v === "boolean") return { type: "Bool", value: v };
  return null; // not representable as a literal — leave the node alone
}

function expr(node) {
  switch (node.type) {
    case "Number":
    case "String":
    case "Bool":
    case "Nil":
    case "Var":
      return node;
    case "Assign":
      return { ...node, target: expr(node.target), value: expr(node.value) };
    case "Unary":
      return foldUnary({ ...node, operand: expr(node.operand) });
    case "Binary":
      return foldBinary({ ...node, left: expr(node.left), right: expr(node.right) });
    case "Logical":
      return foldLogical({ ...node, left: expr(node.left), right: expr(node.right) });
    case "Call":
      return { ...node, callee: expr(node.callee), args: node.args.map(expr) };
    case "Index":
      return { ...node, object: expr(node.object), index: expr(node.index) };
    case "Array":
      return { ...node, elements: node.elements.map(expr) };
    case "Map":
      return {
        ...node,
        entries: node.entries.map((e) => ({ key: expr(e.key), value: expr(e.value) })),
      };
    case "FnExpr":
      return { ...node, body: node.body.map(stmt) };
    default:
      return node;
  }
}

function foldUnary(node) {
  const o = node.operand;
  if (node.op === "not" && isLiteral(o)) return { type: "Bool", value: isFalsey(litValue(o)) };
  if (node.op === "-" && o.type === "Number") return { type: "Number", value: -o.value };
  return node;
}

// Matches the VM's valuesEqual: nil==nil, else different types are unequal,
// else strict compare. Only called with two literal operands.
function valuesEqual(a, b) {
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  if (typeof a !== typeof b) return false;
  return a === b;
}

function foldBinary(node) {
  const { op, left: l, right: r } = node;
  if (!isLiteral(l) || !isLiteral(r)) return node;
  const a = litValue(l);
  const b = litValue(r);

  // Equality works across any literal operands (matches the VM exactly).
  if (op === "==") return { type: "Bool", value: valuesEqual(a, b) };
  if (op === "!=") return { type: "Bool", value: !valuesEqual(a, b) };

  const bothNum = l.type === "Number" && r.type === "Number";
  const bothStr = l.type === "String" && r.type === "String";

  if (bothNum) {
    switch (op) {
      case "+": return { type: "Number", value: a + b };
      case "-": return { type: "Number", value: a - b };
      case "*": return { type: "Number", value: a * b };
      case "/": return b === 0 ? node : { type: "Number", value: a / b }; // keep /0 for the runtime error
      case "%": return b === 0 ? node : { type: "Number", value: a % b };
      case "<": return { type: "Bool", value: a < b };
      case ">": return { type: "Bool", value: a > b };
      case "<=": return { type: "Bool", value: a <= b };
      case ">=": return { type: "Bool", value: a >= b };
    }
  }
  if (bothStr) {
    switch (op) {
      case "+": return { type: "String", value: a + b };
      case "<": return { type: "Bool", value: a < b };
      case ">": return { type: "Bool", value: a > b };
      case "<=": return { type: "Bool", value: a <= b };
      case ">=": return { type: "Bool", value: a >= b };
    }
  }
  // Mixed types (e.g. number < string, or "x" + 1): leave to the VM, whose
  // rules — a runtime error, or quillStr concatenation — we won't second-guess.
  return node;
}

function foldLogical(node) {
  const l = node.left;
  if (!isLiteral(l)) return node;
  // `a and b` is `a` when a is falsey, else `b`; `a or b` is `a` when truthy,
  // else `b`. With a known-constant left operand we can pick the surviving side.
  if (node.op === "and") return isFalsey(litValue(l)) ? l : node.right;
  return isFalsey(litValue(l)) ? node.right : l; // "or"
}
