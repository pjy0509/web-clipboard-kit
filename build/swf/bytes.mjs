// Little-endian byte writer with the AVM2 and SWF integer encodings.
export class Bytes {
    constructor() {
        this.chunks = [];
        this.length = 0;
    }

    u8(value) {
        assertInteger(value, 0, 0xff, 'u8');
        this.push([value]);
        return this;
    }

    u16(value) {
        assertInteger(value, 0, 0xffff, 'u16');
        this.push([value & 0xff, value >>> 8]);
        return this;
    }

    u32(value) {
        assertInteger(value, 0, 0xffffffff, 'u32');
        this.push([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, value >>> 24]);
        return this;
    }

    // AVM2 overview 4.1: 7 bits a byte, low first, at most 5 bytes.
    u30(value) {
        assertInteger(value, 0, 0x3fffffff, 'u30');
        return this.varint(value);
    }

    // AVM2 overview 4.1: an s32 is written as its 32-bit pattern in the u32 encoding.
    s32(value) {
        assertInteger(value, -0x80000000, 0x7fffffff, 's32');
        return this.varint(value >>> 0);
    }

    s24(value) {
        assertInteger(value, -0x800000, 0x7fffff, 's24');
        const bits = value & 0xffffff;
        this.push([bits & 0xff, (bits >>> 8) & 0xff, bits >>> 16]);
        return this;
    }

    utf8(text) {
        return this.bytes(Buffer.from(text, 'utf8'));
    }

    // SWF STRING: UTF-8 ended by a NUL, which the text may not hold.
    cstring(text) {
        if (text.includes('\0')) throw new Error(`NUL inside SWF string ${JSON.stringify(text)}`);
        return this.utf8(text).u8(0);
    }

    bytes(data) {
        this.push(data);
        return this;
    }

    varint(value) {
        const out = [];
        let rest = value;
        do {
            const low = rest & 0x7f;
            rest = Math.floor(rest / 128);
            out.push(rest ? low | 0x80 : low);
        } while (rest);
        this.push(out);
        return this;
    }

    push(data) {
        const buffer = Buffer.from(data);
        this.chunks.push(buffer);
        this.length += buffer.length;
    }

    toBuffer() {
        return Buffer.concat(this.chunks, this.length);
    }
}

function assertInteger(value, min, max, kind) {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(`${kind} out of range: ${value}`);
    }
}
