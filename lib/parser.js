// The parser: turns the token stream into an abstract syntax tree.
//
// Statements are parsed by straightforward recursive descent. Expressions use
// precedence climbing (a Pratt-style scheme): each binary operator sits at a
// precedence level, and each level parses the one above it, so `1 + 2 * 3`
// groups as `1 + (2 * 3)` without a mountain of grammar rules.

import { T } from "./lexer.js";

export class ParseError extends Error {}

export function parse(tokens) {
  let pos = 0;

  const peek = () => tokens[pos];
  const prev = () => tokens[pos - 1];
  const atEnd = () => peek().type === T.EOF;
  const check = (type) => peek().type === type;
  const advance = () => tokens[pos++];
  const match = (...types) => {
    if (types.includes(peek().type)) return advance();
    return null;
  };
  const expect = (type, msg) => {
    if (check(type)) return advance();
    const t = peek();
    throw new ParseError(`${msg} (got ${t.type} on line ${t.line})`);
  };

  // --- statements ------------------------------------------------------------

  function program() {
    const body = [];
    while (!atEnd()) body.push(declaration());
    return { type: "Program", body };
  }

  function declaration() {
    if (match(T.LET)) return letDecl();
    if (check(T.FN) && tokens[pos + 1]?.type === T.IDENT) {
      advance();
      return fnDecl();
    }
    return statement();
  }

  function letDecl() {
    const name = expect(T.IDENT, "expected a variable name after 'let'").value;
    let init = null;
    if (match(T.ASSIGN)) init = expression();
    expect(T.SEMI, "expected ';' after a let declaration");
    return { type: "Let", name, init };
  }

  function fnDecl() {
    const name = expect(T.IDENT, "expected a function name").value;
    const params = paramList();
    const body = block().body;
    return { type: "Fn", name, params, body };
  }

  function paramList() {
    expect(T.LPAREN, "expected '(' for parameters");
    const params = [];
    if (!check(T.RPAREN)) {
      do {
        params.push(expect(T.IDENT, "expected a parameter name").value);
      } while (match(T.COMMA));
    }
    expect(T.RPAREN, "expected ')' after parameters");
    return params;
  }

  function statement() {
    if (check(T.LBRACE)) return block();
    if (match(T.IF)) return ifStmt();
    if (match(T.WHILE)) return whileStmt();
    if (match(T.FOR)) return forStmt();
    if (match(T.BREAK)) {
      expect(T.SEMI, "expected ';' after 'break'");
      return { type: "Break" };
    }
    if (match(T.CONTINUE)) {
      expect(T.SEMI, "expected ';' after 'continue'");
      return { type: "Continue" };
    }
    if (match(T.RETURN)) return returnStmt();
    const expr = expression();
    expect(T.SEMI, "expected ';' after an expression statement");
    return { type: "ExprStmt", expr };
  }

  function block() {
    expect(T.LBRACE, "expected '{'");
    const body = [];
    while (!check(T.RBRACE) && !atEnd()) body.push(declaration());
    expect(T.RBRACE, "expected '}' to close a block");
    return { type: "Block", body };
  }

  function ifStmt() {
    expect(T.LPAREN, "expected '(' after 'if'");
    const cond = expression();
    expect(T.RPAREN, "expected ')' after the condition");
    const then = statement();
    let alt = null;
    if (match(T.ELSE)) alt = statement();
    return { type: "If", cond, then, else: alt };
  }

  function whileStmt() {
    expect(T.LPAREN, "expected '(' after 'while'");
    const cond = expression();
    expect(T.RPAREN, "expected ')' after the condition");
    const body = statement();
    return { type: "While", cond, body };
  }

  // C-style: for (init; cond; incr) body
  function forStmt() {
    expect(T.LPAREN, "expected '(' after 'for'");
    let init = null;
    if (match(T.SEMI)) init = null;
    else if (match(T.LET)) init = letDecl();
    else {
      const e = expression();
      expect(T.SEMI, "expected ';' after the for-initializer");
      init = { type: "ExprStmt", expr: e };
    }
    let cond = null;
    if (!check(T.SEMI)) cond = expression();
    expect(T.SEMI, "expected ';' after the for-condition");
    let incr = null;
    if (!check(T.RPAREN)) incr = expression();
    expect(T.RPAREN, "expected ')' after the for-clauses");
    const body = statement();
    return { type: "For", init, cond, incr, body };
  }

  function returnStmt() {
    let value = null;
    if (!check(T.SEMI)) value = expression();
    expect(T.SEMI, "expected ';' after return");
    return { type: "Return", value };
  }

  // --- expressions (precedence climbing) -------------------------------------

  function expression() {
    return assignment();
  }

  function assignment() {
    const left = or_();
    if (match(T.ASSIGN)) {
      const value = assignment(); // right-associative
      if (left.type === "Var" || left.type === "Index") {
        return { type: "Assign", target: left, value };
      }
      throw new ParseError("invalid assignment target");
    }
    return left;
  }

  function or_() {
    let left = and_();
    while (match(T.OR)) {
      const right = and_();
      left = { type: "Logical", op: "or", left, right };
    }
    return left;
  }

  function and_() {
    let left = equality();
    while (match(T.AND)) {
      const right = equality();
      left = { type: "Logical", op: "and", left, right };
    }
    return left;
  }

  function equality() {
    let left = comparison();
    while (match(T.EQ, T.NEQ)) {
      const op = prev().type === T.EQ ? "==" : "!=";
      left = { type: "Binary", op, left, right: comparison() };
    }
    return left;
  }

  function comparison() {
    let left = term();
    while (match(T.LT, T.LTE, T.GT, T.GTE)) {
      const op = { [T.LT]: "<", [T.LTE]: "<=", [T.GT]: ">", [T.GTE]: ">=" }[
        prev().type
      ];
      left = { type: "Binary", op, left, right: term() };
    }
    return left;
  }

  function term() {
    let left = factor();
    while (match(T.PLUS, T.MINUS)) {
      const op = prev().type === T.PLUS ? "+" : "-";
      left = { type: "Binary", op, left, right: factor() };
    }
    return left;
  }

  function factor() {
    let left = unary();
    while (match(T.STAR, T.SLASH, T.PERCENT)) {
      const op = { [T.STAR]: "*", [T.SLASH]: "/", [T.PERCENT]: "%" }[prev().type];
      left = { type: "Binary", op, left, right: unary() };
    }
    return left;
  }

  function unary() {
    if (match(T.NOT, T.MINUS)) {
      const op = prev().type === T.NOT ? "not" : "-";
      return { type: "Unary", op, operand: unary() };
    }
    return callChain();
  }

  // postfix: calls, indexing, and `.name` property access
  function callChain() {
    let expr = primary();
    for (;;) {
      if (match(T.LPAREN)) {
        const args = [];
        if (!check(T.RPAREN)) {
          do {
            args.push(expression());
          } while (match(T.COMMA));
        }
        expect(T.RPAREN, "expected ')' after arguments");
        expr = { type: "Call", callee: expr, args };
      } else if (match(T.LBRACKET)) {
        const index = expression();
        expect(T.RBRACKET, "expected ']' after an index");
        expr = { type: "Index", object: expr, index };
      } else if (match(T.DOT)) {
        const name = expect(T.IDENT, "expected a property name after '.'").value;
        expr = {
          type: "Index",
          object: expr,
          index: { type: "String", value: name },
        };
      } else break;
    }
    return expr;
  }

  function primary() {
    if (match(T.NUMBER)) return { type: "Number", value: prev().value };
    if (match(T.STRING)) return { type: "String", value: prev().value };
    if (match(T.TRUE)) return { type: "Bool", value: true };
    if (match(T.FALSE)) return { type: "Bool", value: false };
    if (match(T.NIL)) return { type: "Nil" };
    if (match(T.IDENT)) return { type: "Var", name: prev().value };
    if (match(T.FN)) {
      const params = paramList();
      const body = block().body;
      return { type: "FnExpr", params, body };
    }
    if (match(T.LPAREN)) {
      const e = expression();
      expect(T.RPAREN, "expected ')'");
      return e;
    }
    if (match(T.LBRACKET)) {
      const elements = [];
      if (!check(T.RBRACKET)) {
        do {
          elements.push(expression());
        } while (match(T.COMMA));
      }
      expect(T.RBRACKET, "expected ']' to close an array");
      return { type: "Array", elements };
    }
    if (match(T.LBRACE)) {
      const entries = [];
      if (!check(T.RBRACE)) {
        do {
          let key;
          if (match(T.STRING)) key = { type: "String", value: prev().value };
          else {
            const name = expect(T.IDENT, "expected a map key").value;
            key = { type: "String", value: name };
          }
          expect(T.COLON, "expected ':' after a map key");
          entries.push({ key, value: expression() });
        } while (match(T.COMMA));
      }
      expect(T.RBRACE, "expected '}' to close a map");
      return { type: "Map", entries };
    }
    const t = peek();
    throw new ParseError(`unexpected ${t.type} on line ${t.line}`);
  }

  return program();
}
