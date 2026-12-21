// SWF container writer (SWF file format specification v19; tag ids as HaxeFoundation/format's
// format/swf/Constants.hx).
import { deflateSync } from 'node:zlib';
import { Bytes } from './bytes.mjs';

const TWIPS = 20;

const END = 0;
const SHOW_FRAME = 1;
const SET_BACKGROUND_COLOR = 9;
const FILE_ATTRIBUTES = 69;
const SYMBOL_CLASS = 76;
const DO_ABC = 82;

// FileAttributes bits, high to low: reserved, UseDirectBlit, UseGPU, HasMetadata,
// ActionScript3, reserved x2, UseNetwork.
const ACTION_SCRIPT_3 = 0x08;
const USE_NETWORK = 0x01;

// DoABC flags: kDoAbcLazyInitializeFlag, as Flex and Haxe write it.
const LAZY_INITIALIZE = 1;

// A one-frame AS3 movie whose frame runs `abc` and binds its root to `documentClass`.
export function movie({ version, width, height, fps, background, abc, documentClass }) {
    const body = new Bytes();
    rect(body, width * TWIPS, height * TWIPS);
    // Frame rate is 8.8 fixed point.
    body.u16(Math.round(fps * 256)).u16(1);

    tag(body, FILE_ATTRIBUTES, new Bytes().u8(ACTION_SCRIPT_3 | USE_NETWORK).u8(0).u8(0).u8(0));
    tag(body, SET_BACKGROUND_COLOR, new Bytes().u8((background >>> 16) & 0xff).u8((background >>> 8) & 0xff).u8(background & 0xff));
    tag(body, DO_ABC, new Bytes().u32(LAZY_INITIALIZE).cstring('').bytes(abc));
    tag(body, SYMBOL_CLASS, new Bytes().u16(1).u16(0).cstring(documentClass));
    tag(body, SHOW_FRAME, new Bytes());
    tag(body, END, new Bytes());

    const uncompressed = body.toBuffer();
    const header = new Bytes().utf8('CWS').u8(version).u32(8 + uncompressed.length);
    return Buffer.concat([header.toBuffer(), deflateSync(uncompressed, { level: 9 })]);
}

// RECORDHEADER: short form below 63 bytes, else the 0x3F marker and a 32-bit length.
function tag(out, code, data) {
    const payload = data.toBuffer();
    if (payload.length < 0x3f) out.u16((code << 6) | payload.length);
    else out.u16((code << 6) | 0x3f).u32(payload.length);
    out.bytes(payload);
}

// RECT: Nbits (5 bits) then Xmin, Xmax, Ymin, Ymax as signed Nbits fields, padded to a byte.
function rect(out, xMax, yMax) {
    const values = [0, xMax, 0, yMax];
    const nbits = Math.max(...values.map((v) => v.toString(2).length)) + 1;
    const fields = [[5, nbits], ...values.map((v) => [nbits, v])];
    let bits = '';
    for (const [width, value] of fields) bits += value.toString(2).padStart(width, '0');
    bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, '0');
    for (let i = 0; i < bits.length; i += 8) out.u8(parseInt(bits.slice(i, i + 8), 2));
}
