// A deterministic ZIP (APPNOTE 6.3.x) for the XAP. Entries are method 8 (Deflate), which the
// Silverlight docs name for application packages, written as stored blocks (RFC 1951 §3.2.4)
// so the bytes never depend on the zlib build; every timestamp is 1980-01-01 00:00.
import {Bytes} from './bytes.mjs';

const CRC_TABLE = Array.from({length: 256}, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
});

function crc32(data) {
    let crc = 0xffffffff;
    for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
}

function deflateStored(data) {
    const out = new Bytes();
    let offset = 0;
    do {
        const length = Math.min(0xffff, data.length - offset);
        const final = offset + length === data.length;
        out.u8(final ? 1 : 0).u16(length).u16(~length & 0xffff);
        out.bytes(data.subarray(offset, offset + length));
        offset += length;
    } while (offset < data.length);
    return out.toBytes();
}

const VERSION = 20; // 2.0: Deflate
const DEFLATE = 8;
const DOS_TIME = 0x0000;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;

// `entries`: [{name, data}] in the order they are stored; names are ASCII.
export function zip(entries) {
    const out = new Bytes();
    const central = new Bytes();
    for (const {name, data} of entries) {
        const compressed = deflateStored(data);
        const crc = crc32(data);
        const offset = out.length;

        out.u32(0x04034b50).u16(VERSION).u16(0).u16(DEFLATE).u16(DOS_TIME).u16(DOS_DATE);
        out.u32(crc).u32(compressed.length).u32(data.length).u16(name.length).u16(0).ascii(name);
        out.bytes(compressed);

        central.u32(0x02014b50).u16(VERSION).u16(VERSION).u16(0).u16(DEFLATE).u16(DOS_TIME).u16(DOS_DATE);
        central.u32(crc).u32(compressed.length).u32(data.length).u16(name.length).u16(0).u16(0);
        central.u16(0).u16(0).u32(0).u32(offset).ascii(name);
    }
    const centralOffset = out.length;
    out.bytes(central.toBytes());
    out.u32(0x06054b50).u16(0).u16(0).u16(entries.length).u16(entries.length);
    out.u32(central.length).u32(centralOffset).u16(0);
    return out.toBytes();
}
