// CIL with labels, catch blocks and a computed max stack (ECMA-335 Partition III), encoded
// as a tiny or fat method body (II.25.4).

// name: [opcode bytes, operand kind, pops, pushes]; null counts come from the operand.
const OPCODES = {
    'ldarg.0': [[0x02], 'none', 0, 1],
    'ldarg.1': [[0x03], 'none', 0, 1],
    'ldloc.0': [[0x06], 'none', 0, 1],
    'ldloc.1': [[0x07], 'none', 0, 1],
    'ldloc.2': [[0x08], 'none', 0, 1],
    'stloc.0': [[0x0a], 'none', 1, 0],
    'stloc.1': [[0x0b], 'none', 1, 0],
    'stloc.2': [[0x0c], 'none', 1, 0],
    'ldnull': [[0x14], 'none', 0, 1],
    'ldc.i4.0': [[0x16], 'none', 0, 1],
    'ldc.i4.1': [[0x17], 'none', 0, 1],
    'ldc.i4.2': [[0x18], 'none', 0, 1],
    'ldc.i4.3': [[0x19], 'none', 0, 1],
    'ldc.i4.4': [[0x1a], 'none', 0, 1],
    'ldc.i4.5': [[0x1b], 'none', 0, 1],
    'dup': [[0x25], 'none', 1, 2],
    'pop': [[0x26], 'none', 1, 0],
    'call': [[0x28], 'method', null, null],
    'ret': [[0x2a], 'none', null, 0],
    'brfalse.s': [[0x2c], 'branch', 1, 0],
    'callvirt': [[0x6f], 'method', null, null],
    'ldstr': [[0x72], 'token', 0, 1],
    'newobj': [[0x73], 'method', null, 1],
    'isinst': [[0x75], 'token', 1, 1],
    'ldfld': [[0x7b], 'token', 1, 1],
    'stfld': [[0x7d], 'token', 2, 0],
    'box': [[0x8c], 'token', 1, 1],
    'newarr': [[0x8d], 'token', 1, 1],
    'stelem.ref': [[0xa2], 'none', 3, 0],
    'leave.s': [[0xde], 'branch', 0, 0],
    'ldftn': [[0xfe, 0x06], 'method', 0, 1],
};

// Instructions after which control does not fall through (III.1.7.5).
const ENDS_FLOW = new Set(['ret', 'leave.s']);

const OPERAND_SIZE = {none: 0, token: 4, method: 4, branch: 1};

class Label {}

// A method operand: its token and the shape the stack sees (III.3.19, III.4.21).
export function method(token, {instance, parameters, returns}) {
    return {token, instance, parameters, returns};
}

export class IL {
    // `returns`: whether this method's own return leaves a value for `ret` to pop.
    constructor({returns}) {
        this.returns = returns;
        this.items = [];
        this.clauses = [];
    }

    emit(name, operand) {
        const opcode = OPCODES[name];
        if (!opcode) throw new Error('unknown opcode ' + name);
        if (opcode[1] !== 'none' && operand === undefined) throw new Error(name + ' needs an operand');
        this.items.push({name, operand});
        return this;
    }

    label() {
        return new Label();
    }

    mark(label) {
        this.items.push({label});
        return this;
    }

    // A try block and one catch handler (II.19). Both end in `leave.s` to the code after them,
    // and the handler starts with the exception object on the stack.
    protect(body, catchType, handler) {
        const tryStart = this.label();
        const handlerStart = this.label();
        const end = this.label();
        this.mark(tryStart);
        body();
        this.emit('leave.s', end);
        this.mark(handlerStart);
        handler();
        this.emit('leave.s', end);
        this.mark(end);
        this.clauses.push({tryStart, handlerStart, end, catchType});
        return this;
    }

    // Offsets of every instruction and label.
    layout() {
        const offsets = new Map();
        const instructions = [];
        let offset = 0;
        for (const item of this.items) {
            if (item.label) {
                offsets.set(item.label, offset);
                continue;
            }
            const [code, kind] = OPCODES[item.name];
            instructions.push({...item, offset, size: code.length + OPERAND_SIZE[kind]});
            offset += code.length + OPERAND_SIZE[kind];
        }
        for (const instruction of instructions) {
            if (OPCODES[instruction.name][1] === 'branch' && !offsets.has(instruction.operand))
                throw new Error(instruction.name + ' to a label never marked');
        }
        return {offsets, instructions, size: offset};
    }

    effect(instruction) {
        const [, kind, pops, pushes] = OPCODES[instruction.name];
        if (instruction.name === 'ret') return [this.returns ? 1 : 0, 0];
        if (kind !== 'method' || instruction.name === 'ldftn') return [pops, pushes];
        const target = instruction.operand;
        if (instruction.name === 'newobj') return [target.parameters, 1];
        return [target.parameters + (target.instance ? 1 : 0), target.returns ? 1 : 0];
    }

    // III.1.7.5: the stack depth before each instruction, following every path; a join with
    // two depths, an underflow or a try entered with a non-empty stack is an error.
    maxStack({offsets, instructions}) {
        const at = new Map(instructions.map((instruction, i) => [instruction.offset, i]));
        const depth = new Array(instructions.length).fill(undefined);
        const work = [];
        const reach = (offset, value) => {
            const i = at.get(offset);
            if (i === undefined) throw new Error('branch into the middle of an instruction at ' + offset);
            if (depth[i] === undefined) {
                depth[i] = value;
                work.push(i);
            } else if (depth[i] !== value) {
                throw new Error('stack depth ' + depth[i] + ' and ' + value + ' meet at IL_' + offset.toString(16));
            }
        };
        reach(0, 0);
        for (const clause of this.clauses) {
            reach(offsets.get(clause.tryStart), 0);
            reach(offsets.get(clause.handlerStart), 1);
        }
        let most = 0;
        while (work.length) {
            const i = work.pop();
            const instruction = instructions[i];
            const [pops, pushes] = this.effect(instruction);
            if (depth[i] < pops) throw new Error(instruction.name + ' at IL_' + instruction.offset.toString(16) + ' pops an empty stack');
            const after = depth[i] - pops + pushes;
            most = Math.max(most, depth[i], after);
            if (instruction.name === 'ret' && after !== 0) throw new Error('ret leaves ' + after + ' on the stack');
            if (OPCODES[instruction.name][1] === 'branch')
                reach(offsets.get(instruction.operand), instruction.name === 'leave.s' ? 0 : after);
            if (!ENDS_FLOW.has(instruction.name)) {
                if (i + 1 >= instructions.length) throw new Error('control falls off the end of the method');
                reach(instructions[i + 1].offset, after);
            }
        }
        return most;
    }

    // Appends the method body to `code` (whose start is 4-byte aligned) and returns its offset.
    // `localsToken` is the StandAloneSig token of the locals, or 0 for none.
    writeTo(code, localsToken) {
        const layout = this.layout();
        const maxStack = this.maxStack(layout);
        const tiny = layout.size < 64 && maxStack <= 8 && !localsToken && !this.clauses.length;
        if (!tiny) code.align(4);
        const start = code.length;
        if (tiny) {
            code.u8((layout.size << 2) | 0x2);
        } else {
            const flags = 0x3 | (this.clauses.length ? 0x8 : 0) | (localsToken ? 0x10 : 0);
            code.u16(flags | (3 << 12)).u16(maxStack).u32(layout.size).u32(localsToken);
        }
        for (const instruction of layout.instructions) {
            const [bytes, kind] = OPCODES[instruction.name];
            code.bytes(bytes);
            if (kind === 'token') code.u32(instruction.operand);
            else if (kind === 'method') code.u32(instruction.operand.token);
            else if (kind === 'branch') {
                const delta = layout.offsets.get(instruction.operand) - (instruction.offset + instruction.size);
                if (delta < -128 || delta > 127) throw new Error(instruction.name + ' at IL_' + instruction.offset.toString(16) + ' is out of short range');
                code.u8(delta);
            }
        }
        if (this.clauses.length) this.writeClauses(code, layout.offsets);
        return start;
    }

    // II.25.4.5-6: the exception handling section, small where every clause fits.
    writeClauses(code, offsets) {
        code.align(4);
        const clauses = this.clauses.map((clause) => {
            const tryOffset = offsets.get(clause.tryStart);
            const handlerOffset = offsets.get(clause.handlerStart);
            return {
                tryOffset,
                tryLength: handlerOffset - tryOffset,
                handlerOffset,
                handlerLength: offsets.get(clause.end) - handlerOffset,
                catchType: clause.catchType,
            };
        });
        const small = clauses.length * 12 + 4 <= 0xff && clauses.every((c) =>
            c.tryOffset <= 0xffff && c.tryLength <= 0xff && c.handlerOffset <= 0xffff && c.handlerLength <= 0xff);
        if (small) {
            code.u8(0x01).u8(clauses.length * 12 + 4).u16(0);
            for (const c of clauses)
                code.u16(0).u16(c.tryOffset).u8(c.tryLength).u16(c.handlerOffset).u8(c.handlerLength).u32(c.catchType);
        } else {
            const size = clauses.length * 24 + 4;
            code.u8(0x41).u8(size).u8(size >>> 8).u8(size >>> 16);
            for (const c of clauses)
                code.u32(0).u32(c.tryOffset).u32(c.tryLength).u32(c.handlerOffset).u32(c.handlerLength).u32(c.catchType);
        }
    }
}
