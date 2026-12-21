// AVM2 assembler. Jump offsets, max_stack, local_count and the local scope depth are computed
// by walking every path as avmplus's Verifier.cpp does, never counted by hand:
// - a branch target must be reached with the same stack and scope depth on every edge;
// - a backward branch must land on `label`;
// - a catch handler starts with the thrown value alone on the stack and an empty local scope;
// - no path may run off the end of the code, and no instruction may be unreachable.
import { Bytes } from './bytes.mjs';

const BRANCH = 's24';

// [opcode, operand kinds, stack effect, flow, safe]; effect(operands, abc) -> { pop, push, scope }.
// `safe` marks the ops Ruffle's verify.rs (op_can_throw_error) never routes to a catch handler;
// every other op is taken to throw.
const OPS = {
    label: [0x09, [], () => fx(0, 0), null, true],
    jump: [0x10, [BRANCH], () => fx(0, 0), 'goto', true],
    iftrue: [0x11, [BRANCH], () => fx(1, 0), 'branch', true],
    iffalse: [0x12, [BRANCH], () => fx(1, 0), 'branch', true],
    iflt: [0x15, [BRANCH], () => fx(2, 0), 'branch', false],
    ifstricteq: [0x19, [BRANCH], () => fx(2, 0), 'branch', true],
    ifstrictne: [0x1a, [BRANCH], () => fx(2, 0), 'branch', true],
    popscope: [0x1d, [], () => fx(0, 0, -1), null, true],
    pushnull: [0x20, [], () => fx(0, 1), null, true],
    pushbyte: [0x24, ['s8'], () => fx(0, 1), null, true],
    pushtrue: [0x26, [], () => fx(0, 1), null, true],
    pushfalse: [0x27, [], () => fx(0, 1), null, true],
    pop: [0x29, [], () => fx(1, 0), null, true],
    pushstring: [0x2c, ['u30'], () => fx(0, 1), null, true],
    pushint: [0x2d, ['u30'], () => fx(0, 1), null, true],
    pushscope: [0x30, [], () => fx(1, 0, 1), null, false],
    callproperty: [0x46, ['mn', 'u30'], ([mn, argc], abc) => fx(argc + 1 + abc.runtimeParts(mn), 1), null, false],
    returnvoid: [0x47, [], () => fx(0, 0), 'return', true],
    returnvalue: [0x48, [], () => fx(1, 0), 'return', false],
    constructsuper: [0x49, ['u30'], ([argc]) => fx(argc + 1, 0), null, false],
    constructprop: [0x4a, ['mn', 'u30'], ([mn, argc], abc) => fx(argc + 1 + abc.runtimeParts(mn), 1), null, false],
    callpropvoid: [0x4f, ['mn', 'u30'], ([mn, argc], abc) => fx(argc + 1 + abc.runtimeParts(mn), 0), null, false],
    newarray: [0x56, ['u30'], ([count]) => fx(count, 1), null, false],
    newclass: [0x58, ['u30'], () => fx(1, 1), null, false],
    findpropstrict: [0x5d, ['mn'], ([mn], abc) => fx(abc.runtimeParts(mn), 1), null, false],
    getlex: [0x60, ['qname'], () => fx(0, 1), null, false],
    setproperty: [0x61, ['mn'], ([mn], abc) => fx(2 + abc.runtimeParts(mn), 0), null, false],
    getlocal: [0x62, ['reg'], () => fx(0, 1), null, true],
    setlocal: [0x63, ['reg'], () => fx(1, 0), null, true],
    getscopeobject: [0x65, ['u8'], () => fx(0, 1), null, true],
    getproperty: [0x66, ['mn'], ([mn], abc) => fx(1 + abc.runtimeParts(mn), 1), null, false],
    initproperty: [0x68, ['mn'], ([mn], abc) => fx(2 + abc.runtimeParts(mn), 0), null, false],
    convert_s: [0x70, [], () => fx(1, 1), null, false],
    convert_b: [0x76, [], () => fx(1, 1), null, false],
    increment: [0x91, [], () => fx(1, 1), null, false],
    strictequals: [0xac, [], () => fx(2, 1), null, false],
    istypelate: [0xb3, [], () => fx(2, 1), null, false],
};

// getlocal_0..3 and setlocal_0..3 (AVM2 overview, section 5).
const SHORT_GETLOCAL = 0xd0;
const SHORT_SETLOCAL = 0xd4;

function fx(pop, push, scope = 0) {
    return { pop, push, scope };
}

export class Label {
    constructor() {
        this.index = undefined;
    }
}

export class Assembler {
    constructor(abc, method) {
        this.abc = abc;
        this.method = method;
        this.code = [];
        this.tries = [];
    }

    op(name, ...operands) {
        const spec = OPS[name];
        if (!spec) throw new Error(`unknown op ${name}`);
        const [opcode, kinds, effect, flow, safe] = spec;
        if (operands.length !== kinds.length) throw new Error(`${name} takes ${kinds.length} operands`);
        kinds.forEach((kind, i) => checkOperand(this.abc, name, kind, operands[i]));
        this.code.push({ name, opcode, kinds, operands, flow, safe, effect: effect(operands, this.abc) });
        return this;
    }

    getlocal(register) {
        return this.op('getlocal', register);
    }

    setlocal(register) {
        return this.op('setlocal', register);
    }

    label() {
        return new Label();
    }

    // Binds a label to the next instruction.
    place(label) {
        if (label.index !== undefined) throw new Error('label placed twice');
        label.index = this.code.length;
        return this;
    }

    // A backward branch target: avmplus requires an OP_label there.
    loop(label) {
        this.place(label);
        return this.op('label');
    }

    // Wraps the code `body` emits in a catch-all handler that `handler` emits after it; `after`
    // (placed past the handler) is where the body may branch to leave the try.
    // The handler starts with the thrown value on the stack and an empty local scope stack.
    tryCatch(body, handler, after = this.label()) {
        const entry = { from: this.code.length, to: undefined, target: undefined };
        body();
        entry.to = this.code.length;
        const last = this.code[this.code.length - 1];
        if (!last || !['goto', 'return'].includes(last.flow)) this.op('jump', after);
        entry.target = this.code.length;
        handler();
        this.place(after);
        this.tries.push(entry);
        return this;
    }

    // Verifies every path and writes the method body into the ABC.
    finish({ initScopeDepth = 1 } = {}) {
        const { maxStack, maxScope, maxRegister } = this.verify();
        const { code, offsets } = this.encode();
        const at = (index) => (index === this.code.length ? code.length : offsets[index]);
        const exceptions = this.tries.map((t) => ({ from: at(t.from), to: at(t.to), target: at(t.target) }));
        this.abc.body(this.method, {
            code,
            maxStack,
            localCount: Math.max(this.abc.paramCount(this.method) + 1, maxRegister + 1),
            initScopeDepth,
            maxScopeDepth: initScopeDepth + maxScope,
            exceptions,
        });
    }

    verify() {
        const count = this.code.length;
        if (!count) throw new Error('empty method body');
        const states = new Array(count);
        const work = [];
        let maxStack = 0;
        let maxScope = 0;
        let maxRegister = 0;

        const reach = (index, state, from) => {
            if (index >= count) throw new Error(`${this.where(from)} runs past the end of the code`);
            const known = states[index];
            if (known) {
                if (known.stack !== state.stack || known.scope !== state.scope) {
                    throw new Error(`${this.where(index)} reached with stack ${state.stack}/scope ${state.scope} `
                        + `from ${this.where(from)}, but stack ${known.stack}/scope ${known.scope} before`);
                }
                return;
            }
            states[index] = state;
            maxStack = Math.max(maxStack, state.stack);
            work.push(index);
        };

        const handlerEntries = this.tries.map((t) => {
            if (t.target < t.to) throw new Error('a handler must come after its try range');
            const throwing = this.code.slice(t.from, t.to).some((insn) => !insn.safe);
            if (!throwing) throw new Error(`try at ${this.where(t.from)} holds nothing that can throw`);
            return t;
        });

        reach(0, { stack: 0, scope: 0 }, -1);
        while (work.length) {
            const index = work.pop();
            const insn = this.code[index];
            const { stack, scope } = states[index];
            const { pop, push, scope: scopeDelta } = insn.effect;

            if (stack < pop) throw new Error(`${this.where(index)} pops ${pop} from a stack of ${stack}`);
            if (scope + scopeDelta < 0) throw new Error(`${this.where(index)} pops an empty scope stack`);
            if (insn.name === 'getscopeobject' && insn.operands[0] >= scope) {
                throw new Error(`${this.where(index)} reads scope ${insn.operands[0]} of ${scope}`);
            }
            if (insn.name === 'getlocal' || insn.name === 'setlocal') maxRegister = Math.max(maxRegister, insn.operands[0]);
            if (insn.flow === 'return' && stack !== pop) throw new Error(`${this.where(index)} leaves ${stack - pop} on the stack`);

            const next = { stack: stack - pop + push, scope: scope + scopeDelta };
            maxStack = Math.max(maxStack, next.stack);
            maxScope = Math.max(maxScope, next.scope);

            if (!insn.safe) {
                for (const t of handlerEntries) {
                    if (index >= t.from && index < t.to) {
                        maxStack = Math.max(maxStack, 1);
                        reach(t.target, { stack: 1, scope: 0 }, index);
                    }
                }
            }

            if (insn.flow === 'goto' || insn.flow === 'branch') {
                const target = insn.operands[0].index;
                if (target === undefined) throw new Error(`${this.where(index)} jumps to an unplaced label`);
                if (target <= index && this.code[target].name !== 'label') {
                    throw new Error(`${this.where(index)} jumps back to ${this.where(target)}, which is not a label`);
                }
                reach(target, next, index);
            }
            if (insn.flow !== 'goto' && insn.flow !== 'return') reach(index + 1, next, index);
        }

        const dead = states.findIndex((state) => !state);
        if (dead !== -1) throw new Error(`${this.where(dead)} is unreachable`);
        return { maxStack, maxScope, maxRegister };
    }

    encode() {
        const offsets = [];
        let position = 0;
        for (const insn of this.code) {
            offsets.push(position);
            position += this.size(insn);
        }
        const out = new Bytes();
        this.code.forEach((insn, index) => {
            const register = insn.operands[0];
            if ((insn.name === 'getlocal' || insn.name === 'setlocal') && register <= 3) {
                out.u8((insn.name === 'getlocal' ? SHORT_GETLOCAL : SHORT_SETLOCAL) + register);
                return;
            }
            out.u8(insn.opcode);
            insn.kinds.forEach((kind, i) => {
                const operand = insn.operands[i];
                if (kind === BRANCH) {
                    // Relative to the end of the 4-byte branch instruction.
                    const end = offsets[index] + 4;
                    const target = operand.index === this.code.length ? position : offsets[operand.index];
                    out.s24(target - end);
                } else if (kind === 'u8' || kind === 's8') {
                    out.u8(operand);
                } else {
                    out.u30(operand);
                }
            });
        });
        const code = out.toBuffer();
        if (code.length !== position) throw new Error('instruction sizes disagree with the encoding');
        return { code, offsets };
    }

    size(insn) {
        if ((insn.name === 'getlocal' || insn.name === 'setlocal') && insn.operands[0] <= 3) return 1;
        let size = 1;
        insn.kinds.forEach((kind, i) => {
            if (kind === BRANCH) size += 3;
            else if (kind === 'u8' || kind === 's8') size += 1;
            else size += new Bytes().u30(insn.operands[i]).length;
        });
        return size;
    }

    where(index) {
        if (index < 0) return 'method entry';
        return `#${index} ${this.code[index]?.name ?? 'end'} (method ${this.method})`;
    }
}

function checkOperand(abc, name, kind, value) {
    if (kind === BRANCH) {
        if (!(value instanceof Label)) throw new Error(`${name} needs a Label`);
        return;
    }
    if (!Number.isInteger(value) || value < 0) throw new Error(`${name} operand ${value} is not an index`);
    if (kind === 'u8' && value > 0xff) throw new Error(`${name} operand ${value} exceeds a byte`);
    // pushbyte's operand is read sign-extended.
    if (kind === 's8' && value > 0x7f) throw new Error(`${name} operand ${value} exceeds a signed byte`);
    if (kind === 'qname' && !abc.isQName(value)) throw new Error(`${name} needs a QName`);
    if (kind === 'mn' || kind === 'qname') abc.runtimeParts(value);
}
