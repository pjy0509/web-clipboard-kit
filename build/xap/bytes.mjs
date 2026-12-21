// A growable little-endian byte buffer, shared by the metadata, IL, PE and ZIP writers.
export class Bytes {
    constructor() {
        this.buffer = new Uint8Array(256);
        this.length = 0;
    }

    reserve(n) {
        if (this.length + n <= this.buffer.length) return;
        let size = this.buffer.length * 2;
        while (size < this.length + n) size *= 2;
        const next = new Uint8Array(size);
        next.set(this.buffer.subarray(0, this.length));
        this.buffer = next;
    }

    u8(value) {
        this.reserve(1);
        this.buffer[this.length++] = value & 0xff;
        return this;
    }

    u16(value) {
        return this.u8(value).u8(value >>> 8);
    }

    u32(value) {
        return this.u16(value & 0xffff).u16(value >>> 16);
    }

    // Values below 2^53 only; enough for the table heap's 64-bit masks.
    u64(value) {
        return this.u32(value % 0x100000000).u32(Math.floor(value / 0x100000000));
    }

    bytes(data) {
        this.reserve(data.length);
        this.buffer.set(data, this.length);
        this.length += data.length;
        return this;
    }

    zeros(n) {
        this.reserve(n);
        this.buffer.fill(0, this.length, this.length + n);
        this.length += n;
        return this;
    }

    align(n) {
        return this.zeros((n - (this.length % n)) % n);
    }

    ascii(text) {
        for (let i = 0; i < text.length; i++) this.u8(text.charCodeAt(i));
        return this;
    }

    // ECMA-335 II.23.2: compressed unsigned integer, big-endian.
    compressed(value) {
        if (value < 0x80) return this.u8(value);
        if (value < 0x4000) return this.u8(0x80 | (value >>> 8)).u8(value);
        if (value < 0x20000000) return this.u8(0xc0 | (value >>> 24)).u8(value >>> 16).u8(value >>> 8).u8(value);
        throw new RangeError('compressed integer out of range: ' + value);
    }

    toBytes() {
        return this.buffer.slice(0, this.length);
    }
}

export function utf8(text) {
    return new TextEncoder().encode(text);
}
