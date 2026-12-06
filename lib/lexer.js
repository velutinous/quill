// The lexer (scanner): turns Quill source text into a flat list of tokens.
// It is hand-written — one pass over the characters, no regular-expression
// engine — so the whole front end is transparent and dependency-free.

export const T = {
  // literals
  NUMBER: "NUMBER",
  STRING: "STRING",
  IDENT: "IDENT",
  // keywords
  LET: "LET",
  FN: "FN",
  IF: "IF",
  ELSE: "ELSE",
  WHILE: "WHILE",
  FOR: "FOR",
  BREAK: "BREAK",
  CONTINUE: "CONTINUE",
  RETURN: "RETURN",
  TRUE: "TRUE",
  FALSE: "FALSE",
  NIL: "NIL",
  AND: "AND",
  OR: "OR",
  NOT: "NOT",
  // one- or two-character tokens
  PLUS: "PLUS",
  MINUS: "MINUS",
  STAR: "STAR",
  SLASH: "SLASH",
  PERCENT: "PERCENT",
  ASSIGN: "ASSIGN",
  EQ: "EQ",
  NEQ: "NEQ",
  LT: "LT",
  LTE: "LTE",
  GT: "GT",
  GTE: "GTE",
  LPAREN: "LPAREN",
  RPAREN: "RPAREN",
  LBRACE: "LBRACE",
  RBRACE: "RBRACE",
  LBRACKET: "LBRACKET",
  RBRACKET: "RBRACKET",
  COMMA: "COMMA",
  SEMI: "SEMI",
  DOT: "DOT",
  COLON: "COLON",
  EOF: "EOF",
};

const KEYWORDS = {
  let: T.LET,
  fn: T.FN,
  if: T.IF,
  else: T.ELSE,
  while: T.WHILE,
  for: T.FOR,
  break: T.BREAK,
  continue: T.CONTINUE,
  return: T.RETURN,
  true: T.TRUE,
  false: T.FALSE,
  nil: T.NIL,
  and: T.AND,
  or: T.OR,
  not: T.NOT,
};

export class LexError extends Error {}

const isDigit = (c) => c >= "0" && c <= "9";
const isAlpha = (c) =>
  (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_";
const isAlphaNum = (c) => isAlpha(c) || isDigit(c);

export function tokenize(source) {
  const tokens = [];
  let i = 0;
  let line = 1;
  const n = source.length;

  const push = (type, value) => tokens.push({ type, value, line });
  const peek = (k = 0) => source[i + k];

  while (i < n) {
    const c = source[i];

    // whitespace
    if (c === " " || c === "\t" || c === "\r") {
      i++;
      continue;
    }
    if (c === "\n") {
      line++;
      i++;
      continue;
    }

    // comments
    if (c === "/" && peek(1) === "/") {
      while (i < n && source[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && peek(1) === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && peek(1) === "/")) {
        if (source[i] === "\n") line++;
        i++;
      }
      if (i >= n) throw new LexError(`unterminated block comment (line ${line})`);
      i += 2;
      continue;
    }

    // numbers
    if (isDigit(c)) {
      let start = i;
      while (i < n && isDigit(source[i])) i++;
      if (source[i] === "." && isDigit(peek(1))) {
        i++;
        while (i < n && isDigit(source[i])) i++;
      }
      push(T.NUMBER, Number(source.slice(start, i)));
      continue;
    }

    // identifiers / keywords
    if (isAlpha(c)) {
      let start = i;
      while (i < n && isAlphaNum(source[i])) i++;
      const text = source.slice(start, i);
      const kw = KEYWORDS[text];
      if (kw) push(kw, text);
      else push(T.IDENT, text);
      continue;
    }

    // strings
    if (c === '"') {
      i++;
      let out = "";
      while (i < n && source[i] !== '"') {
        let ch = source[i];
        if (ch === "\n") line++;
        if (ch === "\\") {
          i++;
          const e = source[i];
          if (e === "n") out += "\n";
          else if (e === "t") out += "\t";
          else if (e === "r") out += "\r";
          else if (e === '"') out += '"';
          else if (e === "\\") out += "\\";
          else if (e === "0") out += "\0";
          else out += e;
          i++;
          continue;
        }
        out += ch;
        i++;
      }
      if (i >= n) throw new LexError(`unterminated string (line ${line})`);
      i++; // closing quote
      push(T.STRING, out);
      continue;
    }

    // operators and punctuation
    const two = c + (peek(1) || "");
    if (two === "==") { push(T.EQ); i += 2; continue; }
    if (two === "!=") { push(T.NEQ); i += 2; continue; }
    if (two === "<=") { push(T.LTE); i += 2; continue; }
    if (two === ">=") { push(T.GTE); i += 2; continue; }

    switch (c) {
      case "+": push(T.PLUS); break;
      case "-": push(T.MINUS); break;
      case "*": push(T.STAR); break;
      case "/": push(T.SLASH); break;
      case "%": push(T.PERCENT); break;
      case "=": push(T.ASSIGN); break;
      case "<": push(T.LT); break;
      case ">": push(T.GT); break;
      case "(": push(T.LPAREN); break;
      case ")": push(T.RPAREN); break;
      case "{": push(T.LBRACE); break;
      case "}": push(T.RBRACE); break;
      case "[": push(T.LBRACKET); break;
      case "]": push(T.RBRACKET); break;
      case ",": push(T.COMMA); break;
      case ";": push(T.SEMI); break;
      case ".": push(T.DOT); break;
      case ":": push(T.COLON); break;
      default:
        throw new LexError(`unexpected character ${JSON.stringify(c)} (line ${line})`);
    }
    i++;
  }

  tokens.push({ type: T.EOF, value: null, line });
  return tokens;
}
