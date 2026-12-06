// The instruction set of the Quill virtual machine. Each opcode is one byte;
// some are followed by operand bytes (a constant index, a stack slot, a 16-bit
// jump offset, ...). Keeping the set small keeps the VM's dispatch loop simple.

export const OP = {
  CONSTANT: 0, // push constants[byte]
  NIL: 1,
  TRUE: 2,
  FALSE: 3,
  POP: 4,
  GET_LOCAL: 5, // push stack[frame.base + byte]
  SET_LOCAL: 6,
  GET_GLOBAL: 7, // push globals[constants[byte]]
  DEFINE_GLOBAL: 8,
  SET_GLOBAL: 9,
  GET_UPVALUE: 10,
  SET_UPVALUE: 11,
  EQUAL: 12,
  GREATER: 13,
  LESS: 14,
  ADD: 15,
  SUB: 16,
  MUL: 17,
  DIV: 18,
  MOD: 19,
  NOT: 20,
  NEGATE: 21,
  JUMP: 22, // ip += u16
  JUMP_IF_FALSE: 23, // ip += u16 if falsey (leaves condition on stack)
  LOOP: 24, // ip -= u16
  CALL: 25, // call stack[top-byte] with byte args
  CLOSURE: 26, // wrap constants[byte] (a function) with upvalues
  CLOSE_UPVALUE: 27,
  RETURN: 28,
  ARRAY: 29, // build an array from the top u16 values
  MAP: 30, // build a map from the top (2 * u16) values
  INDEX_GET: 31, // obj, key -> obj[key]
  INDEX_SET: 32, // obj, key, value -> value (obj[key] = value)
};

// Reverse lookup, for the disassembler.
export const OP_NAME = Object.fromEntries(
  Object.entries(OP).map(([name, code]) => [code, name]),
);
