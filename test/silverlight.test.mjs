// The Silverlight package: builds clipboard-kit.xap, reads its ZIP and manifest by hand, then, where the .NET SDK
// is installed in ~/.dotnet, checks WebClipboardKit.dll against stubs of Silverlight's own assemblies (ILVerify, a
// System.Reflection.Metadata and MetadataLoadContext reader, ildasm). No Silverlight runtime exists to run it.
// Run: npm run test:silverlight. Writes to test/silverlight/out and the checker's bin and obj (all git-ignored).
import {spawnSync} from 'node:child_process';
import {existsSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {crc32, inflateRawSync} from 'node:zlib';
import {buildXap, XAP_PATH} from '../build/xap/build.mjs';
import {CODE_RVA} from '../build/xap/pe.mjs';

const HERE = join(dirname(fileURLToPath(import.meta.url)), 'silverlight');
const OUT = join(HERE, 'out');
const DOTNET_ROOT = process.env.DOTNET_ROOT || join(homedir(), '.dotnet');
const DOTNET = join(DOTNET_ROOT, process.platform === 'win32' ? 'dotnet.exe' : 'dotnet');
const ENV = {...process.env, DOTNET_ROOT, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_CLI_UI_LANGUAGE: 'en'};
const ILDASM_VERSION = '10.0.16';

let failures = 0;

function check(name, ok, detail) {
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : '  ' + detail));
    if (!ok) failures++;
}

function run(file, args, options = {}) {
    const result = spawnSync(file, args, {cwd: HERE, env: ENV, encoding: 'utf8', maxBuffer: 1 << 26, ...options});

    return {status: result.status, output: (result.stdout || '') + (result.stderr || '') + (result.error ? String(result.error) : '')};
}

// APPNOTE 4.3.7, 4.3.12, 4.3.16, read without the writer's code.
function unzip(data) {
    const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0 || end + 22 !== data.length) throw new Error('no end of central directory record at the end');
    const count = data.readUInt16LE(end + 10);
    const centralSize = data.readUInt32LE(end + 12);
    const centralOffset = data.readUInt32LE(end + 16);
    if (data.readUInt16LE(end + 4) !== 0 || data.readUInt16LE(end + 8) !== count || data.readUInt16LE(end + 20) !== 0) throw new Error('a multi-disk archive or a comment');
    if (centralOffset + centralSize !== end) throw new Error('central directory does not end where the record starts');
    const entries = [];
    let at = centralOffset;
    for (let i = 0; i < count; i++) {
        if (data.readUInt32LE(at) !== 0x02014b50) throw new Error('bad central header ' + i);
        const flags = data.readUInt16LE(at + 8), method = data.readUInt16LE(at + 10);
        const time = data.readUInt16LE(at + 12), date = data.readUInt16LE(at + 14);
        const crc = data.readUInt32LE(at + 16), size = data.readUInt32LE(at + 20), length = data.readUInt32LE(at + 24);
        const nameLength = data.readUInt16LE(at + 28), extra = data.readUInt16LE(at + 30), comment = data.readUInt16LE(at + 32);
        const local = data.readUInt32LE(at + 42);
        const name = data.toString('latin1', at + 46, at + 46 + nameLength);
        if (data.readUInt32LE(local) !== 0x04034b50) throw new Error('bad local header for ' + name);
        const localName = data.toString('latin1', local + 30, local + 30 + data.readUInt16LE(local + 26));
        const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
        const same = localName === name && data.readUInt16LE(local + 8) === method && data.readUInt32LE(local + 14) === crc
            && data.readUInt32LE(local + 18) === size && data.readUInt32LE(local + 22) === length;
        const stored = data.subarray(start, start + size);
        const content = method === 8 ? inflateRawSync(stored) : stored;
        entries.push({name, flags, method, time, date, crc, length, extra, comment, same, content});
        at += 46 + nameLength + extra + comment;
    }

    return entries;
}

function attribute(xml, name) {
    const match = new RegExp('\\s' + name.replace('.', '\\.') + '="([^"]*)"').exec(xml);

    return match ? match[1] : null;
}

// --- The package

const xap = Buffer.from(buildXap());
check('two builds are byte for byte the same', Buffer.from(buildXap()).equals(xap));
if (existsSync(XAP_PATH)) check('dist/clipboard-kit.xap is the current build', readFileSync(XAP_PATH).equals(xap), 'run npm run build:xap');
else console.log('SKIP dist/clipboard-kit.xap is not built');

let entries = [];
try {
    entries = unzip(xap);
    check('the XAP is a ZIP an independent reader opens', true);
} catch (error) {
    check('the XAP is a ZIP an independent reader opens', false, error.message);
}
check('entries are AppManifest.xaml, then WebClipboardKit.dll', entries.map((e) => e.name).join() === 'AppManifest.xaml,WebClipboardKit.dll', entries.map((e) => e.name).join());
for (const entry of entries) {
    check(entry.name + ': Deflate, its CRC and size', entry.method === 8 && crc32(entry.content) === entry.crc && entry.content.length === entry.length);
    check(entry.name + ': local header agrees, no flags, extra fields or comment', entry.same && entry.flags === 0 && entry.extra === 0 && entry.comment === 0);
    check(entry.name + ': dated 1980-01-01 00:00', entry.date === 0x21 && entry.time === 0);
}

const manifest = entries.find((e) => e.name === 'AppManifest.xaml');
const dll = entries.find((e) => e.name === 'WebClipboardKit.dll');
const xml = manifest ? manifest.content.toString('utf8') : '';
check('manifest is UTF-8 without a byte order mark', manifest !== undefined && manifest.content[0] === 0x3c && Buffer.from(xml, 'utf8').equals(manifest.content));
check('manifest root is <Deployment> in the deployment namespace', /^<Deployment\s/.test(xml) && attribute(xml, 'xmlns') === 'http://schemas.microsoft.com/client/2007/deployment');
check('EntryPointAssembly="WebClipboardKit"', attribute(xml, 'EntryPointAssembly') === 'WebClipboardKit');
check('EntryPointType="WebClipboardKit.App"', attribute(xml, 'EntryPointType') === 'WebClipboardKit.App');
check('RuntimeVersion="4.0.50401.0"', attribute(xml, 'RuntimeVersion') === '4.0.50401.0');
check('one AssemblyPart, WebClipboardKit.dll', (xml.match(/<AssemblyPart\s/g) || []).length === 1 && attribute(xml, 'x:Name') === 'WebClipboardKit' && attribute(xml, 'Source') === 'WebClipboardKit.dll');
check('the DLL is a PE image', dll !== undefined && dll.content.toString('latin1', 0, 2) === 'MZ' && dll.content.toString('latin1', dll.content.readUInt32LE(0x3c), dll.content.readUInt32LE(0x3c) + 4) === 'PE\0\0');

// --- .NET checks

if (!existsSync(DOTNET) || manifest === undefined || dll === undefined) {
    console.log('SKIP .NET checks: no ' + DOTNET);
} else {
    rmSync(OUT, {recursive: true, force: true});
    mkdirSync(join(OUT, 'stubs'), {recursive: true});
    mkdirSync(join(OUT, 'xap'), {recursive: true});
    const dllPath = join(OUT, 'xap', 'WebClipboardKit.dll');
    const manifestPath = join(OUT, 'xap', 'AppManifest.xaml');
    writeFileSync(dllPath, dll.content);
    writeFileSync(manifestPath, manifest.content);

    // Stubs of Silverlight's mscorlib, System.Windows and System.Windows.Browser 2.0.5.0, delay-signed with
    // Silverlight's public key (stubs/silverlight.pub, Mono's mcs/class/silverlight.pub), compiled by the SDK's Roslyn.
    const sdks = run(DOTNET, ['--list-sdks']).output.trim().split('\n').map((line) => /^(\S+) \[(.+)\]$/.exec(line.trim())).filter(Boolean);
    const sdk = sdks[sdks.length - 1];
    const csc = sdk ? join(sdk[2], sdk[1], 'Roslyn', 'bincore', 'csc.dll') : '';
    check('the SDK has Roslyn', existsSync(csc), csc);
    const stubs = [['mscorlib', []], ['System.Windows', ['mscorlib']], ['System.Windows.Browser', ['mscorlib']]];
    for (const [name, references] of stubs) {
        const compiled = run(DOTNET, ['exec', csc, '/noconfig', '/nostdlib+', '/target:library', '/deterministic+', '/nologo',
            '/nowarn:CS0660,CS0661', '/runtimemetadataversion:v2.0.50727', '/keyfile:' + join(HERE, 'stubs', 'silverlight.pub'), '/delaysign+',
            ...references.map((r) => '/reference:' + join(OUT, 'stubs', r + '.dll')),
            '/out:' + join(OUT, 'stubs', name + '.dll'), join(HERE, 'stubs', name + '.cs')]);
        check('stub ' + name + ' compiles', compiled.status === 0, compiled.output);
    }
    const stubFiles = stubs.map(([name]) => join(OUT, 'stubs', name + '.dll'));

    const restored = run(DOTNET, ['tool', 'restore']);
    check('ILVerify restores', restored.status === 0, restored.output);
    const ilverify = (path) => run(DOTNET, ['ilverify', path, '--sanity-checks', '--tokens', '--statistics', ...stubFiles.flatMap((f) => ['-r', f])]);
    const verified = ilverify(dllPath);
    console.log(verified.output.trim().replace(/^/gm, '    '));
    check('ILVerify: every method verifiable against the stubs', verified.status === 0 && /Methods verified: 9/.test(verified.output), 'exit ' + verified.status);

    const built = run(DOTNET, ['build', join(HERE, 'verify'), '-c', 'Release', '-v', 'q', '-nologo']);
    check('the metadata checker builds', built.status === 0, built.output);
    const verifier = join(HERE, 'verify', 'bin', 'Release', 'net10.0', 'Verify.dll');
    const read = run(DOTNET, [verifier, dllPath, manifestPath, join(OUT, 'stubs')]);
    console.log(read.output.trim().replace(/^/gm, '    '));
    check('metadata, references, type system and IL bodies', read.status === 0, 'exit ' + read.status);

    // The checks reject a broken assembly: the constructor's first `ldarg.0` made `ldnull`, and
    // Clipboard.SetText(string) referenced as SetText(object).
    const ctor = 0x200 + CODE_RVA - 0x2000;
    const badIl = Buffer.from(dll.content);
    const siteFound = (badIl[ctor] & 3) === 2 && badIl[ctor + 1] === 0x02;
    badIl[ctor + 1] = 0x14;
    writeFileSync(join(OUT, 'xap', 'bad-il.dll'), badIl);
    const badIlRun = ilverify(join(OUT, 'xap', 'bad-il.dll'));
    check('ILVerify rejects a constructor that never calls its base', siteFound && badIlRun.status !== 0 && /ThisUninitReturn/.test(badIlRun.output));

    const badSignature = Buffer.from(dll.content);
    const blob = Buffer.from([0x04, 0x00, 0x01, 0x01, 0x0e]);
    const at = badSignature.indexOf(blob);
    const once = at >= 0 && badSignature.indexOf(blob, at + 1) < 0;
    badSignature[at + 4] = 0x1c;
    writeFileSync(join(OUT, 'xap', 'bad-signature.dll'), badSignature);
    const badSignatureRun = run(DOTNET, [verifier, join(OUT, 'xap', 'bad-signature.dll'), manifestPath, join(OUT, 'stubs')]);
    check('the checker rejects a reference to a member Silverlight does not declare', once && badSignatureRun.status !== 0 && /Clipboard::SetText/.test(badSignatureRun.output));

    // ildasm's listing, for a reader: test/silverlight/out/WebClipboardKit.il.
    const rid = (/^\s*RID:\s*(\S+)/m.exec(run(DOTNET, ['--info']).output) || [])[1];
    const packages = process.env.NUGET_PACKAGES || join(homedir(), '.nuget', 'packages');
    const ildasm = join(packages, 'runtime.' + rid + '.microsoft.netcore.ildasm', ILDASM_VERSION, 'runtimes', rid, 'native', process.platform === 'win32' ? 'ildasm.exe' : 'ildasm');
    if (!existsSync(ildasm)) {
        check('ildasm is restored', false, ildasm);
    } else {
        const listing = join(OUT, 'WebClipboardKit.il');
        const dumped = run(ildasm, ['-utf8', '-caverbal', '-out=' + listing, dllPath]);
        const il = dumped.status === 0 ? readFileSync(listing, 'utf8') : '';
        check('ildasm disassembles it', dumped.status === 0 && /DISASSEMBLY COMPLETE/.test(il), dumped.output);
        check('ildasm: metadata version v2.0.50727', il.includes('// Metadata version: v2.0.50727'));
        for (const name of ['mscorlib', 'System.Windows', 'System.Windows.Browser'])
            check('ildasm: .assembly extern ' + name + ' 2.0.5.0, token 7CEC85D7BEA7798E', new RegExp('\\.assembly extern ' + name.replace(/\./g, '\\.') + '\\s*\\{\\s*\\.publickeytoken = \\(7C EC 85 D7 BE A7 79 8E \\)[^}]*\\.ver 2:0:5:0').test(il));
        check('ildasm: public class WebClipboardKit.App extends System.Windows.Application', /\.class public auto ansi beforefieldinit WebClipboardKit\.App\s+extends \[System\.Windows\]System\.Windows\.Application/.test(il));
        for (const method of ['.ctor()', 'OnStartup(', 'OnMouseEnter(', 'OnMouseLeave(', 'OnMouseLeftButtonDown(', 'OnMouseLeftButtonUp(', 'Copy()', 'Paste()', 'Call('])
            check('ildasm: method ' + method.replace(/[()]/g, ''), il.includes(' ' + method));
        console.log('    ' + listing);
    }
}

console.log(failures === 0 ? 'All Silverlight checks passed.' : failures + ' Silverlight check(s) failed.');
process.exit(failures === 0 ? 0 : 1);
