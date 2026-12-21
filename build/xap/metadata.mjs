// ECMA-335 Partition II §22-24: metadata heaps, tables, coded indexes and signatures.
import {Bytes, utf8} from './bytes.mjs';

// Table numbers (II.22): the tables written here and those the coded indexes below name.
export const Table = {
    Module: 0x00, TypeRef: 0x01, TypeDef: 0x02, Field: 0x04, MethodDef: 0x06, Param: 0x08,
    InterfaceImpl: 0x09, MemberRef: 0x0a, CustomAttribute: 0x0c, DeclSecurity: 0x0e,
    StandAloneSig: 0x11, Event: 0x14, Property: 0x17, ModuleRef: 0x1a, TypeSpec: 0x1b,
    Assembly: 0x20, AssemblyRef: 0x23, File: 0x26, ExportedType: 0x27, ManifestResource: 0x28,
    GenericParam: 0x2a, MethodSpec: 0x2b, GenericParamConstraint: 0x2c,
};

// II.24.2.6: each coded index's tables in tag order; null marks an unused tag.
const T = Table;
const Coded = {
    TypeDefOrRef: [T.TypeDef, T.TypeRef, T.TypeSpec],
    ResolutionScope: [T.Module, T.ModuleRef, T.AssemblyRef, T.TypeRef],
    MemberRefParent: [T.TypeDef, T.TypeRef, T.ModuleRef, T.MethodDef, T.TypeSpec],
    HasCustomAttribute: [
        T.MethodDef, T.Field, T.TypeRef, T.TypeDef, T.Param, T.InterfaceImpl, T.MemberRef, T.Module,
        T.DeclSecurity, T.Property, T.Event, T.StandAloneSig, T.ModuleRef, T.TypeSpec, T.Assembly,
        T.AssemblyRef, T.File, T.ExportedType, T.ManifestResource, T.GenericParam,
        T.GenericParamConstraint, T.MethodSpec,
    ],
    CustomAttributeType: [null, null, T.MethodDef, T.MemberRef, null],
};

// II.22: the columns of the tables this writer emits.
const index = (table) => ({index: table});
const coded = (kind) => ({coded: kind});
const SCHEMA = {
    [T.Module]: ['u16', 'string', 'guid', 'guid', 'guid'],
    [T.TypeRef]: [coded(Coded.ResolutionScope), 'string', 'string'],
    [T.TypeDef]: ['u32', 'string', 'string', coded(Coded.TypeDefOrRef), index(T.Field), index(T.MethodDef)],
    [T.Field]: ['u16', 'string', 'blob'],
    [T.MethodDef]: ['u32', 'u16', 'u16', 'string', 'blob', index(T.Param)],
    [T.Param]: ['u16', 'u16', 'string'],
    [T.MemberRef]: [coded(Coded.MemberRefParent), 'string', 'blob'],
    [T.CustomAttribute]: [coded(Coded.HasCustomAttribute), coded(Coded.CustomAttributeType), 'blob'],
    [T.StandAloneSig]: ['blob'],
    [T.Assembly]: ['u32', 'u16', 'u16', 'u16', 'u16', 'u32', 'blob', 'string', 'string'],
    [T.AssemblyRef]: ['u16', 'u16', 'u16', 'u16', 'u32', 'blob', 'string', 'string', 'blob'],
};

// II.22: sorted tables and the column each is sorted by (only CustomAttribute is emitted here).
const SORTED_BY = {[T.CustomAttribute]: 0};

// II.24.2.6 "Sorted": the bit of every table the specification keeps sorted.
const SORTED_MASK = 0x000016003301fa00;

// A reference to a row, for coded index columns and signatures.
export const ref = (table, row) => ({table, row});

export class Metadata {
    constructor() {
        this.strings = new Bytes().u8(0);
        this.stringOffsets = new Map();
        this.userStrings = new Bytes().u8(0);
        this.userStringOffsets = new Map();
        this.blobs = new Bytes().u8(0);
        this.blobOffsets = new Map();
        this.guids = new Bytes();
        this.tables = new Map();
    }

    // II.24.2.3: UTF-8, zero-terminated; offset 0 is the empty string.
    string(text) {
        if (text === '') return 0;
        let offset = this.stringOffsets.get(text);
        if (offset === undefined) {
            offset = this.strings.length;
            this.strings.bytes(utf8(text)).u8(0);
            this.stringOffsets.set(text, offset);
        }
        return offset;
    }

    // II.24.2.4: returns the ldstr token (0x70 | offset).
    userString(text) {
        let offset = this.userStringOffsets.get(text);
        if (offset === undefined) {
            offset = this.userStrings.length;
            this.userStrings.compressed(text.length * 2 + 1);
            let special = 0;
            for (let i = 0; i < text.length; i++) {
                const c = text.charCodeAt(i);
                this.userStrings.u16(c);
                const low = c & 0xff;
                if (c > 0xff || (low >= 0x01 && low <= 0x08) || (low >= 0x0e && low <= 0x1f) || low === 0x27 || low === 0x2d || low === 0x7f)
                    special = 1;
            }
            this.userStrings.u8(special);
            this.userStringOffsets.set(text, offset);
        }
        return 0x70000000 | offset;
    }

    // II.24.2.4: length-prefixed; offset 0 is the empty blob.
    blob(data) {
        if (data.length === 0) return 0;
        const key = Buffer.from(data).toString('hex');
        let offset = this.blobOffsets.get(key);
        if (offset === undefined) {
            offset = this.blobs.length;
            this.blobs.compressed(data.length).bytes(data);
            this.blobOffsets.set(key, offset);
        }
        return offset;
    }

    // II.24.2.5: 1-based index of a 16-byte GUID.
    guid(data) {
        this.guids.bytes(data);
        return this.guids.length / 16;
    }

    // Returns the new row's 1-based number.
    add(table, values) {
        const schema = SCHEMA[table];
        if (!schema) throw new Error('table 0x' + table.toString(16) + ' is not supported');
        if (values.length !== schema.length) throw new Error('table 0x' + table.toString(16) + ' takes ' + schema.length + ' columns');
        let rows = this.tables.get(table);
        if (!rows) this.tables.set(table, rows = []);
        rows.push(values);
        return rows.length;
    }

    count(table) {
        return this.tables.get(table)?.length ?? 0;
    }

    // II.24.2.6: a coded index is 2 bytes while every table it names fits in 16 - tag bits.
    codedSize(kind) {
        const bits = Math.ceil(Math.log2(kind.length));
        const most = Math.max(...kind.map((table) => (table === null ? 0 : this.count(table))));
        return most < 1 << (16 - bits) ? 2 : 4;
    }

    // A null value is the nil index.
    encodeCoded(kind, value) {
        if (value === null) return 0;
        const tag = kind.indexOf(value.table);
        if (tag < 0) throw new Error('table 0x' + value.table.toString(16) + ' is not in this coded index');
        return (value.row << Math.ceil(Math.log2(kind.length))) | tag;
    }

    // II.24.2.6: the #~ stream.
    tableStream() {
        const large = {
            string: this.strings.length >= 0x10000,
            guid: this.guids.length / 16 >= 0x10000,
            blob: this.blobs.length >= 0x10000,
        };
        for (const [table, column] of Object.entries(SORTED_BY)) {
            const rows = this.tables.get(Number(table));
            const kind = SCHEMA[table][column].coded;
            rows?.sort((a, b) => this.encodeCoded(kind, a[column]) - this.encodeCoded(kind, b[column]));
        }
        const present = [...this.tables.keys()].filter((table) => this.count(table) > 0).sort((a, b) => a - b);
        let valid = 0;
        for (const table of present) valid += 2 ** table;

        const out = new Bytes();
        out.u32(0).u8(2).u8(0);
        out.u8((large.string ? 0x01 : 0) | (large.guid ? 0x02 : 0) | (large.blob ? 0x04 : 0));
        out.u8(1);
        out.u64(valid).u64(SORTED_MASK);
        for (const table of present) out.u32(this.count(table));

        const sized = (size, value) => (size === 4 ? out.u32(value) : out.u16(value));
        for (const table of present) {
            for (const row of this.tables.get(table)) {
                SCHEMA[table].forEach((column, i) => {
                    const value = row[i];
                    if (column === 'u16') out.u16(value);
                    else if (column === 'u32') out.u32(value);
                    else if (column === 'string') sized(large.string ? 4 : 2, value);
                    else if (column === 'guid') sized(large.guid ? 4 : 2, value);
                    else if (column === 'blob') sized(large.blob ? 4 : 2, value);
                    else if (column.index !== undefined) sized(this.count(column.index) >= 0x10000 ? 4 : 2, value);
                    else sized(this.codedSize(column.coded), this.encodeCoded(column.coded, value));
                });
            }
        }
        return out.align(4).toBytes();
    }

    // II.24.2.1-2: the metadata root with its stream headers and streams. `guidOffset` is
    // where the #GUID stream starts within the returned bytes.
    serialize(version) {
        const streams = [
            ['#~', this.tableStream()],
            ['#Strings', this.strings.align(4).toBytes()],
            ['#US', this.userStrings.align(4).toBytes()],
            ['#GUID', this.guids.toBytes()],
            ['#Blob', this.blobs.align(4).toBytes()],
        ];
        const versionLength = (version.length + 1 + 3) & ~3;
        const headerLength = streams.reduce((n, [name]) => n + 8 + ((name.length + 1 + 3) & ~3), 20 + versionLength);

        const out = new Bytes();
        out.u32(0x424a5342).u16(1).u16(1).u32(0);
        out.u32(versionLength).ascii(version).zeros(versionLength - version.length);
        out.u16(0).u16(streams.length);
        let offset = headerLength;
        let guidOffset = 0;
        for (const [name, data] of streams) {
            if (name === '#GUID') guidOffset = offset;
            out.u32(offset).u32(data.length).ascii(name).u8(0).align(4);
            offset += data.length;
        }
        for (const [, data] of streams) out.bytes(data);
        return {bytes: out.toBytes(), guidOffset};
    }
}

// II.23.1.16 element types and the type shapes a signature is written from.
export const Type = {
    void: {code: 0x01},
    bool: {code: 0x02},
    string: {code: 0x0e},
    nativeInt: {code: 0x18},
    object: {code: 0x1c},
    class: (reference) => ({code: 0x12, reference}),
    valueType: (reference) => ({code: 0x11, reference}),
    array: (element) => ({code: 0x1d, element}),
};

// II.23.2.8: TypeDefOrRefOrSpecEncoded.
function writeType(out, type) {
    out.u8(type.code);
    if (type.reference) out.compressed((type.reference.row << 2) | Coded.TypeDefOrRef.indexOf(type.reference.table));
    if (type.element) writeType(out, type.element);
}

// II.23.2.1: MethodDefSig / MethodRefSig with DEFAULT calling convention.
export function methodSignature({instance, returns, parameters}) {
    const out = new Bytes().u8(instance ? 0x20 : 0x00).compressed(parameters.length);
    writeType(out, returns);
    for (const parameter of parameters) writeType(out, parameter);
    return out.toBytes();
}

// II.23.2.4: FieldSig.
export function fieldSignature(type) {
    const out = new Bytes().u8(0x06);
    writeType(out, type);
    return out.toBytes();
}

// II.23.2.6: LocalVarSig.
export function localsSignature(types) {
    const out = new Bytes().u8(0x07).compressed(types.length);
    for (const type of types) writeType(out, type);
    return out.toBytes();
}
