// The compiler: walks the AST once and emits bytecode for the VM.
//
// It resolves every variable at compile time — to a stack slot (local), an
// upvalue (a variable captured from an enclosing function, the mechanism behind
// closures), or a named global. This is a single-pass compiler in the style of
// Crafting Interpreters' "clox", written from scratch in JavaScript.

import { OP } from "./opcodes.js";

export class CompileError extends Error {}

// A compiled function: its bytecode chunk, how many arguments it takes, its
// name (for stack traces / disassembly) and how many upvalues it closes over.
function makeFunction(name) {
  return {
    name,
    arity: 0,
    upvalueCount: 0,
    chunk: { code: [], constants: [], lines: [] },
  };
}

export function compile(ast, opts = {}) {
  // In REPL mode, a trailing bare expression becomes the script's return
  // value (so the prompt can echo it) instead of being discarded.
  const replMode = opts.repl === true;
  // A per-function compilation context.
  function newCompiler(enclosing, name) {
    const c = {
      enclosing,
      fn: makeFunction(name),
      locals: [],
      upvalues: [], // { index, isLocal }
      scopeDepth: 0,
      loops: [], // stack of enclosing loops, for break/continue
    };
    // Slot 0 is reserved for the called function/closure itself.
    c.locals.push({ name: "", depth: 0, isCaptured: false });
    return c;
  }

  let current = newCompiler(null, "<script>");

  const chunk = () => current.fn.chunk;
  const emit = (byte) => {
    chunk().code.push(byte & 0xff);
    chunk().lines.push(0);
  };
  const emit2 = (a, b) => {
    emit(a);
    emit(b);
  };
  const here = () => chunk().code.length;

  function makeConstant(value) {
    const consts = chunk().constants;
    // Deduplicate simple constants to keep the pool small.
    for (let i = 0; i < consts.length; i++) {
      if (consts[i] === value) return i;
    }
    consts.push(value);
    if (consts.length > 256) {
      throw new CompileError("too many constants in one function (max 256)");
    }
    return consts.length - 1;
  }
  const emitConstant = (value) => emit2(OP.CONSTANT, makeConstant(value));

  function emitJump(op) {
    emit(op);
    emit(0xff);
    emit(0xff);
    return here() - 2; // index of the two-byte placeholder
  }
  function patchJump(at) {
    const offset = here() - at - 2;
    if (offset > 0xffff) throw new CompileError("jump too large");
    chunk().code[at] = (offset >> 8) & 0xff;
    chunk().code[at + 1] = offset & 0xff;
  }
  function emitLoop(loopStart) {
    emit(OP.LOOP);
    const offset = here() - loopStart + 2;
    if (offset > 0xffff) throw new CompileError("loop body too large");
    emit((offset >> 8) & 0xff);
    emit(offset & 0xff);
  }
  function emitU16(op, value) {
    emit(op);
    emit((value >> 8) & 0xff);
    emit(value & 0xff);
  }

  // --- scopes and variable resolution ----------------------------------------

  const beginScope = () => current.scopeDepth++;
  function endScope() {
    current.scopeDepth--;
    const locals = current.locals;
    while (
      locals.length > 0 &&
      locals[locals.length - 1].depth > current.scopeDepth
    ) {
      emit(locals[locals.length - 1].isCaptured ? OP.CLOSE_UPVALUE : OP.POP);
      locals.pop();
    }
  }

  // Emit the pops needed to discard every local declared deeper than `depth`
  // WITHOUT removing them from the compiler's list — used by break/continue,
  // which jump out of scopes the enclosing endScope() will still close on the
  // normal path. A captured local is closed (its upvalue copied to the heap).
  function discardLocalsDeeperThan(depth) {
    const locals = current.locals;
    for (let i = locals.length - 1; i >= 0; i--) {
      if (locals[i].depth > depth) {
        emit(locals[i].isCaptured ? OP.CLOSE_UPVALUE : OP.POP);
      } else break;
    }
  }

  function declareLocal(name) {
    // Guard against two declarations of the same name in the same scope.
    for (let i = current.locals.length - 1; i >= 0; i--) {
      const l = current.locals[i];
      if (l.depth !== -1 && l.depth < current.scopeDepth) break;
      if (l.name === name) {
        throw new CompileError(`'${name}' is already declared in this scope`);
      }
    }
    current.locals.push({ name, depth: -1, isCaptured: false }); // -1 = uninitialized
  }
  const markInitialized = () => {
    if (current.scopeDepth === 0) return;
    current.locals[current.locals.length - 1].depth = current.scopeDepth;
  };

  function resolveLocal(comp, name) {
    for (let i = comp.locals.length - 1; i >= 0; i--) {
      if (comp.locals[i].name === name) {
        if (comp.locals[i].depth === -1) {
          throw new CompileError(
            `cannot read local '${name}' in its own initializer`,
          );
        }
        return i;
      }
    }
    return -1;
  }
  function addUpvalue(comp, index, isLocal) {
    for (let i = 0; i < comp.upvalues.length; i++) {
      const u = comp.upvalues[i];
      if (u.index === index && u.isLocal === isLocal) return i;
    }
    comp.upvalues.push({ index, isLocal });
    comp.fn.upvalueCount = comp.upvalues.length;
    return comp.upvalues.length - 1;
  }
  function resolveUpvalue(comp, name) {
    if (!comp.enclosing) return -1;
    const local = resolveLocal(comp.enclosing, name);
    if (local !== -1) {
      comp.enclosing.locals[local].isCaptured = true;
      return addUpvalue(comp, local, true);
    }
    const up = resolveUpvalue(comp.enclosing, name);
    if (up !== -1) return addUpvalue(comp, up, false);
    return -1;
  }

  // --- statements ------------------------------------------------------------

  function declaration(node) {
    switch (node.type) {
      case "Let":
        return letDecl(node);
      case "Fn":
        return fnDecl(node);
      default:
        return statement(node);
    }
  }

  function letDecl(node) {
    if (current.scopeDepth === 0) {
      if (node.init) expr(node.init);
      else emit(OP.NIL);
      emit2(OP.DEFINE_GLOBAL, makeConstant(node.name));
    } else {
      declareLocal(node.name);
      if (node.init) expr(node.init);
      else emit(OP.NIL);
      markInitialized();
    }
  }

  function fnDecl(node) {
    if (current.scopeDepth === 0) {
      functionBody(node, node.name);
      emit2(OP.DEFINE_GLOBAL, makeConstant(node.name));
    } else {
      declareLocal(node.name);
      markInitialized(); // visible inside its own body, for recursion
      functionBody(node, node.name);
    }
  }

  function functionBody(node, name) {
    const compiler = newCompiler(current, name);
    current = compiler;
    current.fn.arity = node.params.length;
    beginScope();
    for (const p of node.params) {
      declareLocal(p);
      markInitialized();
    }
    for (const stmt of node.body) declaration(stmt);
    // implicit "return nil"
    emit(OP.NIL);
    emit(OP.RETURN);

    const compiled = current.fn;
    const upvalues = current.upvalues;
    current = current.enclosing;

    emit2(OP.CLOSURE, makeConstant(compiled));
    for (const u of upvalues) {
      emit(u.isLocal ? 1 : 0);
      emit(u.index);
    }
  }

  function statement(node) {
    switch (node.type) {
      case "ExprStmt":
        expr(node.expr);
        emit(OP.POP);
        return;
      case "Block":
        beginScope();
        for (const s of node.body) declaration(s);
        endScope();
        return;
      case "If":
        return ifStmt(node);
      case "While":
        return whileStmt(node);
      case "For":
        return forStmt(node);
      case "Return":
        if (node.value) expr(node.value);
        else emit(OP.NIL);
        emit(OP.RETURN);
        return;
      case "Break": {
        if (current.loops.length === 0)
          throw new CompileError("'break' outside a loop");
        const loop = current.loops[current.loops.length - 1];
        discardLocalsDeeperThan(loop.breakBaseDepth);
        loop.breakJumps.push(emitJump(OP.JUMP)); // patched past the loop
        return;
      }
      case "Continue": {
        if (current.loops.length === 0)
          throw new CompileError("'continue' outside a loop");
        const loop = current.loops[current.loops.length - 1];
        discardLocalsDeeperThan(loop.continueBaseDepth);
        emitLoop(loop.continueTarget); // back to the condition (for) or increment
        return;
      }
      default:
        throw new CompileError(`unknown statement ${node.type}`);
    }
  }

  function ifStmt(node) {
    expr(node.cond);
    const elseJump = emitJump(OP.JUMP_IF_FALSE);
    emit(OP.POP);
    statement(node.then);
    const endJump = emitJump(OP.JUMP);
    patchJump(elseJump);
    emit(OP.POP);
    if (node.else) statement(node.else);
    patchJump(endJump);
  }

  function whileStmt(node) {
    const loopStart = here();
    // continue re-tests the condition; break lands after the exit POP. No loop
    // variable lives in its own scope, so both unwind to the entry depth.
    const loop = {
      continueTarget: loopStart,
      continueBaseDepth: current.scopeDepth,
      breakBaseDepth: current.scopeDepth,
      breakJumps: [],
    };
    current.loops.push(loop);
    expr(node.cond);
    const exitJump = emitJump(OP.JUMP_IF_FALSE);
    emit(OP.POP);
    statement(node.body);
    emitLoop(loopStart);
    patchJump(exitJump);
    emit(OP.POP);
    current.loops.pop();
    for (const j of loop.breakJumps) patchJump(j); // → here, after the POP
  }

  function forStmt(node) {
    beginScope();
    const forScope = current.scopeDepth; // the loop variable lives here
    if (node.init) declaration(node.init);
    let loopStart = here();
    let exitJump = -1;
    if (node.cond) {
      expr(node.cond);
      exitJump = emitJump(OP.JUMP_IF_FALSE);
      emit(OP.POP);
    }
    if (node.incr) {
      const bodyJump = emitJump(OP.JUMP);
      const incrStart = here();
      expr(node.incr);
      emit(OP.POP);
      emitLoop(loopStart);
      loopStart = incrStart;
      patchJump(bodyJump);
    }
    // continue jumps to the increment (so it still runs) and keeps the loop
    // variable; break unwinds past the loop variable too and lands after the
    // scope is closed, so it must not double-pop what endScope() already pops.
    const loop = {
      continueTarget: loopStart,
      continueBaseDepth: forScope,
      breakBaseDepth: forScope - 1,
      breakJumps: [],
    };
    current.loops.push(loop);
    statement(node.body);
    emitLoop(loopStart);
    if (exitJump !== -1) {
      patchJump(exitJump);
      emit(OP.POP);
    }
    endScope();
    current.loops.pop();
    for (const j of loop.breakJumps) patchJump(j); // → here, after endScope
  }

  // --- expressions -----------------------------------------------------------

  function expr(node) {
    switch (node.type) {
      case "Number":
      case "String":
        return emitConstant(node.value);
      case "Bool":
        return emit(node.value ? OP.TRUE : OP.FALSE);
      case "Nil":
        return emit(OP.NIL);
      case "Var":
        return namedVariable(node.name, false);
      case "Assign":
        return assign(node);
      case "Unary":
        expr(node.operand);
        return emit(node.op === "not" ? OP.NOT : OP.NEGATE);
      case "Binary":
        return binary(node);
      case "Logical":
        return logical(node);
      case "Call":
        expr(node.callee);
        for (const a of node.args) expr(a);
        return emit2(OP.CALL, node.args.length);
      case "Index":
        expr(node.object);
        expr(node.index);
        return emit(OP.INDEX_GET);
      case "Array":
        for (const e of node.elements) expr(e);
        return emitU16(OP.ARRAY, node.elements.length);
      case "Map":
        for (const { key, value } of node.entries) {
          expr(key);
          expr(value);
        }
        return emitU16(OP.MAP, node.entries.length);
      case "FnExpr":
        return functionBody(node, "<fn>");
      default:
        throw new CompileError(`unknown expression ${node.type}`);
    }
  }

  function namedVariable(name, isSet) {
    let getOp, setOp, arg;
    const local = resolveLocal(current, name);
    if (local !== -1) {
      arg = local;
      getOp = OP.GET_LOCAL;
      setOp = OP.SET_LOCAL;
    } else {
      const up = resolveUpvalue(current, name);
      if (up !== -1) {
        arg = up;
        getOp = OP.GET_UPVALUE;
        setOp = OP.SET_UPVALUE;
      } else {
        arg = makeConstant(name);
        getOp = OP.GET_GLOBAL;
        setOp = OP.SET_GLOBAL;
      }
    }
    emit2(isSet ? setOp : getOp, arg);
  }

  function assign(node) {
    if (node.target.type === "Var") {
      expr(node.value);
      namedVariable(node.target.name, true);
    } else {
      // Index assignment: obj[key] = value
      expr(node.target.object);
      expr(node.target.index);
      expr(node.value);
      emit(OP.INDEX_SET);
    }
  }

  function binary(node) {
    expr(node.left);
    expr(node.right);
    switch (node.op) {
      case "+": return emit(OP.ADD);
      case "-": return emit(OP.SUB);
      case "*": return emit(OP.MUL);
      case "/": return emit(OP.DIV);
      case "%": return emit(OP.MOD);
      case "==": return emit(OP.EQUAL);
      case "!=": return emit2(OP.EQUAL, OP.NOT);
      case "<": return emit(OP.LESS);
      case ">": return emit(OP.GREATER);
      case "<=": return emit2(OP.GREATER, OP.NOT);
      case ">=": return emit2(OP.LESS, OP.NOT);
      default:
        throw new CompileError(`unknown operator ${node.op}`);
    }
  }

  function logical(node) {
    if (node.op === "and") {
      expr(node.left);
      const endJump = emitJump(OP.JUMP_IF_FALSE);
      emit(OP.POP);
      expr(node.right);
      patchJump(endJump);
    } else {
      expr(node.left);
      const elseJump = emitJump(OP.JUMP_IF_FALSE);
      const endJump = emitJump(OP.JUMP);
      patchJump(elseJump);
      emit(OP.POP);
      expr(node.right);
      patchJump(endJump);
    }
  }

  // --- drive -----------------------------------------------------------------
  const body = ast.body;
  for (let i = 0; i < body.length; i++) {
    const node = body[i];
    const isLast = i === body.length - 1;
    if (replMode && isLast && node.type === "ExprStmt") {
      expr(node.expr); // leave the value on the stack …
      emit(OP.RETURN); // … and hand it back as the result
      return current.fn;
    }
    declaration(node);
  }
  emit(OP.NIL);
  emit(OP.RETURN);
  return current.fn;
}
