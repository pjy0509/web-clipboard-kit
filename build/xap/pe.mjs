// ECMA-335 Partition II §25: a PE32 image holding IL and metadata, laid out as Mono.Cecil's
// ImageWriter and Microsoft's compilers do: .text (IAT, CLI header, IL, metadata, import
// table, _CorDllMain stub) and .reloc (the stub's one fixup).
import {Bytes} from './bytes.mjs';

const IMAGE_BASE = 0x400000;
const SECTION_ALIGNMENT = 0x2000;
const FILE_ALIGNMENT = 0x200;
const TEXT_RVA = 0x2000;
const HEADERS_SIZE = 0x80 + 4 + 20 + 0xe0 + 2 * 40;

const alignUp = (value, alignment) => Math.ceil(value / alignment) * alignment;

// II.25.2.1: the MS-DOS header and stub, with e_lfanew = 0x80.
const DOS_HEADER = Uint8Array.from([
    0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00,
    0xb8, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x40, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x80, 0x00, 0x00, 0x00,
    0x0e, 0x1f, 0xba, 0x0e, 0x00, 0xb4, 0x09, 0xcd, 0x21, 0xb8, 0x01, 0x4c, 0xcd, 0x21, 0x54, 0x68,
    0x69, 0x73, 0x20, 0x70, 0x72, 0x6f, 0x67, 0x72, 0x61, 0x6d, 0x20, 0x63, 0x61, 0x6e, 0x6e, 0x6f,
    0x74, 0x20, 0x62, 0x65, 0x20, 0x72, 0x75, 0x6e, 0x20, 0x69, 0x6e, 0x20, 0x44, 0x4f, 0x53, 0x20,
    0x6d, 0x6f, 0x64, 0x65, 0x2e, 0x0d, 0x0d, 0x0a, 0x24, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

// The IL starts after the import address table and the CLI header.
export const CODE_RVA = TEXT_RVA + 8 + 0x48;

// `code`: the method bodies, laid out from CODE_RVA; `metadata`: the metadata root, with its
// #GUID stream at `guidOffset`. Returns the image and the offsets the caller patches.
export function writeImage({code, metadata, guidOffset}) {
    // .text layout (II.25.3.3, Cecil's TextMap).
    const metadataRva = alignUp(CODE_RVA + code.length, 4);
    const importRva = alignUp(metadataRva + metadata.length, 4);
    const lookupRva = importRva + 40;
    const hintNameRva = alignUp(importRva + 48, 16);
    const importSize = hintNameRva - importRva + 27;
    const stubRva = alignUp(importRva + importSize, 4) + 2;
    const textSize = stubRva + 6 - TEXT_RVA;
    const textRaw = alignUp(textSize, FILE_ALIGNMENT);
    const textFile = alignUp(HEADERS_SIZE, FILE_ALIGNMENT);
    const relocRva = TEXT_RVA + alignUp(textSize, SECTION_ALIGNMENT);
    const relocFile = textFile + textRaw;
    const fixupRva = stubRva + 2;

    const out = new Bytes();
    out.bytes(DOS_HEADER);

    // II.25.2.2: PE signature and COFF file header.
    out.ascii('PE').u16(0);
    out.u16(0x014c); // IMAGE_FILE_MACHINE_I386: PE32, runs on any CPU while ILONLY is set
    out.u16(2);
    const timestampOffset = out.length;
    out.u32(0);
    out.u32(0).u32(0);
    out.u16(0xe0);
    out.u16(0x2102); // EXECUTABLE_IMAGE | 32BIT_MACHINE | DLL

    // II.25.2.3: PE32 optional header, values as Microsoft's Silverlight 4 assemblies carry.
    out.u16(0x10b).u8(8).u8(0);
    out.u32(textRaw).u32(FILE_ALIGNMENT).u32(0);
    out.u32(stubRva).u32(TEXT_RVA).u32(relocRva);
    out.u32(IMAGE_BASE).u32(SECTION_ALIGNMENT).u32(FILE_ALIGNMENT);
    out.u16(4).u16(0).u16(0).u16(0).u16(4).u16(0).u32(0);
    out.u32(relocRva + SECTION_ALIGNMENT).u32(textFile);
    out.u32(0);
    out.u16(3); // IMAGE_SUBSYSTEM_WINDOWS_CUI
    out.u16(0x8540); // DYNAMIC_BASE | NX_COMPAT | NO_SEH | TERMINAL_SERVER_AWARE
    out.u32(0x100000).u32(0x1000).u32(0x100000).u32(0x1000);
    out.u32(0).u32(16);
    const directories = new Array(16).fill([0, 0]);
    directories[1] = [importRva, importSize];
    directories[5] = [relocRva, 12];
    directories[12] = [TEXT_RVA, 8];
    directories[14] = [TEXT_RVA + 8, 0x48];
    for (const [rva, size] of directories) out.u32(rva).u32(size);

    // II.25.3: section headers.
    out.ascii('.text').zeros(3).u32(textSize).u32(TEXT_RVA).u32(textRaw).u32(textFile);
    out.u32(0).u32(0).u16(0).u16(0).u32(0x60000020); // CODE | EXECUTE | READ
    out.ascii('.reloc').zeros(2).u32(12).u32(relocRva).u32(FILE_ALIGNMENT).u32(relocFile);
    out.u32(0).u32(0).u16(0).u16(0).u32(0x42000040); // INITIALIZED_DATA | DISCARDABLE | READ
    out.zeros(textFile - out.length);

    const at = (rva) => {
        const offset = textFile + rva - TEXT_RVA;
        if (offset < out.length) throw new Error('.text overlaps at RVA 0x' + rva.toString(16));
        out.zeros(offset - out.length);
    };

    // Import address table (II.25.3.1): _CorDllMain's hint/name entry.
    out.u32(hintNameRva).u32(0);

    // II.25.3.3: CLI header; runtime 2.5, ILONLY, no entry point (a library).
    out.u32(0x48).u16(2).u16(5);
    out.u32(metadataRva).u32(metadata.length);
    out.u32(0x00000001);
    out.u32(0);
    out.zeros(6 * 8);

    at(CODE_RVA);
    out.bytes(code);
    at(metadataRva);
    const guidFileOffset = out.length + guidOffset;
    out.bytes(metadata);

    // II.25.3.1: import directory for mscoree.dll's _CorDllMain, then the lookup table.
    at(importRva);
    out.u32(lookupRva).u32(0).u32(0).u32(hintNameRva + 14).u32(TEXT_RVA);
    out.zeros(20);
    out.u32(hintNameRva).u32(0);
    at(hintNameRva);
    out.u16(0).ascii('_CorDllMain').u8(0).ascii('mscoree.dll').u8(0).u8(0);

    // II.25.2.3.1 entry point: jmp dword ptr [IAT].
    at(stubRva);
    out.u8(0xff).u8(0x25).u32(IMAGE_BASE + TEXT_RVA);
    out.zeros(textFile + textRaw - out.length);

    // .reloc: one HIGHLOW fixup for the stub's absolute address, and a padding entry.
    const page = fixupRva & ~0xfff;
    out.u32(page).u32(12).u16(0x3000 | (fixupRva - page)).u16(0);
    out.zeros(relocFile + FILE_ALIGNMENT - out.length);

    return {bytes: out.toBytes(), timestampOffset, guidFileOffset};
}
