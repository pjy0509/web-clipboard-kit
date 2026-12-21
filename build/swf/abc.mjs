// ABC (AVM2 bytecode) file writer, laid out as Adobe's AVM2 overview chapter 4 and
// HaxeFoundation/format's format/abc/Writer.hx write it.
import { Bytes } from './bytes.mjs';

export const NamespaceKind = Object.freeze({
    private: 0x05,
    namespace: 0x08,
    package: 0x16,
});

const QNAME = 0x07;
const MULTINAME = 0x09;
const MULTINAME_L = 0x1b;

const TRAIT_SLOT = 0;
const TRAIT_METHOD = 1;
const TRAIT_CLASS = 4;

const METHOD_HAS_OPTIONAL = 0x08;
const CONSTANT_NULL = 0x0c;

export const ClassFlag = Object.freeze({ sealed: 0x01 });

export class Abc {
    constructor() {
        this.ints = new Pool();
        this.strings = new Pool();
        this.namespaces = new Pool();
        this.nssets = new Pool();
        this.multinames = new Pool();
        this.methods = [];
        this.classes = [];
        this.scripts = [];
        this.bodies = [];
    }

    int(value) {
        return this.ints.index(String(value), () => value);
    }

    string(text) {
        return this.strings.index(text, () => text);
    }

    namespace(kind, name) {
        const nameIndex = this.string(name);
        return this.namespaces.index(`${kind}:${nameIndex}`, () => ({ kind, name: nameIndex }));
    }

    nsset(namespaces) {
        return this.nssets.index(namespaces.join(','), () => [...namespaces]);
    }

    qname(namespace, name) {
        const nameIndex = this.string(name);
        return this.multinames.index(`q:${namespace}:${nameIndex}`, () => ({ kind: QNAME, namespace, name: nameIndex }));
    }

    multiname(name, nsset) {
        const nameIndex = this.string(name);
        return this.multinames.index(`m:${nsset}:${nameIndex}`, () => ({ kind: MULTINAME, nsset, name: nameIndex }));
    }

    multinameL(nsset) {
        return this.multinames.index(`l:${nsset}`, () => ({ kind: MULTINAME_L, nsset }));
    }

    // Stack values a property op pops for this multiname's runtime parts.
    runtimeParts(multiname) {
        const entry = this.multinames.get(multiname);
        return entry.kind === MULTINAME_L ? 1 : 0;
    }

    isQName(multiname) {
        return this.multinames.get(multiname).kind === QNAME;
    }

    // Every parameter and the return are `*`; `optionalNull` makes the last parameters default to null.
    method({ params = 0, optionalNull = 0 } = {}) {
        if (optionalNull > params) throw new Error('more optional parameters than parameters');
        this.methods.push({ params, optionalNull });
        return this.methods.length - 1;
    }

    paramCount(method) {
        return this.methods[method].params;
    }

    body(method, { code, maxStack, localCount, initScopeDepth, maxScopeDepth, exceptions }) {
        if (this.bodies.some((body) => body.method === method)) throw new Error(`method ${method} has a body already`);
        if (maxScopeDepth < initScopeDepth) throw new Error('max_scope_depth below init_scope_depth');
        if (localCount < this.methods[method].params + 1) throw new Error('local_count below the parameters');
        this.bodies.push({ method, code, maxStack, localCount, initScopeDepth, maxScopeDepth, exceptions });
    }

    klass({ name, superName, flags, iinit, instanceTraits, cinit, classTraits }) {
        this.classes.push({ name, superName, flags, iinit, instanceTraits, cinit, classTraits });
        return this.classes.length - 1;
    }

    script({ init, traits }) {
        this.scripts.push({ init, traits });
    }

    toBuffer() {
        const out = new Bytes();
        out.u16(16).u16(46);

        writePool(out, this.ints.values, (value) => out.s32(value));
        writePool(out, [], () => {});
        writePool(out, [], () => {});
        writePool(out, this.strings.values, (text) => out.u30(Buffer.byteLength(text, 'utf8')).utf8(text));
        writePool(out, this.namespaces.values, (ns) => out.u8(ns.kind).u30(ns.name));
        writePool(out, this.nssets.values, (set) => {
            out.u30(set.length);
            for (const ns of set) out.u30(ns);
        });
        writePool(out, this.multinames.values, (mn) => {
            out.u8(mn.kind);
            if (mn.kind === QNAME) out.u30(mn.namespace).u30(mn.name);
            else if (mn.kind === MULTINAME) out.u30(mn.name).u30(mn.nsset);
            else out.u30(mn.nsset);
        });

        out.u30(this.methods.length);
        for (const method of this.methods) {
            out.u30(method.params).u30(0);
            for (let i = 0; i < method.params; i++) out.u30(0);
            out.u30(0).u8(method.optionalNull ? METHOD_HAS_OPTIONAL : 0);
            if (method.optionalNull) {
                out.u30(method.optionalNull);
                // format's writeValue(VNull) writes the kind twice: the index of a null default is unused.
                for (let i = 0; i < method.optionalNull; i++) out.u30(CONSTANT_NULL).u8(CONSTANT_NULL);
            }
        }

        out.u30(0);

        out.u30(this.classes.length);
        for (const cls of this.classes) {
            out.u30(cls.name).u30(cls.superName).u8(cls.flags).u30(0).u30(cls.iinit);
            writeTraits(out, cls.instanceTraits);
        }
        for (const cls of this.classes) {
            out.u30(cls.cinit);
            writeTraits(out, cls.classTraits);
        }

        out.u30(this.scripts.length);
        for (const script of this.scripts) {
            out.u30(script.init);
            writeTraits(out, script.traits);
        }

        const withCode = new Set(this.bodies.map((body) => body.method));
        this.methods.forEach((_, index) => {
            if (!withCode.has(index)) throw new Error(`method ${index} has no body`);
        });
        out.u30(this.bodies.length);
        for (const body of this.bodies) {
            out.u30(body.method).u30(body.maxStack).u30(body.localCount)
                .u30(body.initScopeDepth).u30(body.maxScopeDepth)
                .u30(body.code.length).bytes(body.code);
            out.u30(body.exceptions.length);
            for (const e of body.exceptions) out.u30(e.from).u30(e.to).u30(e.target).u30(0).u30(0);
            out.u30(0);
        }

        return out.toBuffer();
    }
}

export const Trait = Object.freeze({
    slot: (name) => ({ kind: TRAIT_SLOT, name }),
    method: (name, method) => ({ kind: TRAIT_METHOD, name, method }),
    class: (name, classIndex) => ({ kind: TRAIT_CLASS, name, classIndex }),
});

// Slot and dispatch ids are 0 so the VM assigns them, as genswf9 does for instance fields.
function writeTraits(out, traits) {
    out.u30(traits.length);
    for (const trait of traits) {
        out.u30(trait.name).u8(trait.kind);
        if (trait.kind === TRAIT_SLOT) out.u30(0).u30(0).u30(0);
        else if (trait.kind === TRAIT_METHOD) out.u30(0).u30(trait.method);
        else out.u30(0).u30(trait.classIndex);
    }
}

// A pool's count is its entries plus the implicit entry 0, or 0 when it has none.
function writePool(out, values, write) {
    out.u30(values.length ? values.length + 1 : 0);
    for (const value of values) write(value);
}

class Pool {
    constructor() {
        this.values = [];
        this.keys = new Map();
    }

    index(key, make) {
        let index = this.keys.get(key);
        if (index === undefined) {
            this.values.push(make());
            index = this.values.length;
            this.keys.set(key, index);
        }
        return index;
    }

    get(index) {
        const value = this.values[index - 1];
        if (value === undefined) throw new Error(`no pool entry ${index}`);
        return value;
    }
}
