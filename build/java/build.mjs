// Compiles the applet for Java 5, packages it and signs it with the kit's self-signed key: plugins/clipboard-kit.jar.
// Needs a JDK 8 (javac still targets Java 5 there): JAVA8_HOME, else what /usr/libexec/java_home reports for 1.8.
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const OUT = join(ROOT, 'plugins', 'clipboard-kit.jar');
const KEYSTORE_DIR = join(HERE, 'keystore');
const KEYSTORE = join(KEYSTORE_DIR, 'clipboard-kit.jks');
const PASSWORD_FILE = join(KEYSTORE_DIR, 'password');
const ALIAS = 'web-clipboard-kit';

// Since Java 7u51 a signed applet must name its permissions and where it may run; LiveConnect calls from any page need the two Allowable-Codebase entries.
const MANIFEST = [
    'Manifest-Version: 1.0',
    'Application-Name: web-clipboard-kit',
    'Permissions: all-permissions',
    'Codebase: *',
    'Caller-Allowable-Codebase: *',
    'Application-Library-Allowable-Codebase: *',
    '',
    '',
].join('\r\n');

function javaHome() {
    if (process.env.JAVA8_HOME) return process.env.JAVA8_HOME;

    return execFileSync('/usr/libexec/java_home', ['-v', '1.8'], {encoding: 'utf8'}).trim();
}

const bin = (tool) => join(javaHome(), 'bin', tool);
const run = (tool, args) => execFileSync(bin(tool), args, {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});

function password() {
    if (existsSync(PASSWORD_FILE)) return readFileSync(PASSWORD_FILE, 'utf8').trim();

    mkdirSync(KEYSTORE_DIR, {recursive: true});

    const created = randomBytes(24).toString('hex');

    writeFileSync(PASSWORD_FILE, created + '\n', {mode: 0o600});

    return created;
}

function keystore(secret) {
    if (existsSync(KEYSTORE)) return;

    run('keytool', ['-genkeypair', '-alias', ALIAS, '-keyalg', 'RSA', '-keysize', '2048', '-validity', '3650',
        '-dname', 'CN=web-clipboard-kit', '-keystore', KEYSTORE, '-storetype', 'JKS', '-storepass', secret, '-keypass', secret]);
}

const work = mkdtempSync(join(tmpdir(), 'clipboard-kit-jar-'));

try {
    const classes = join(work, 'classes');
    const manifest = join(work, 'MANIFEST.MF');
    const unsigned = join(work, 'unsigned.jar');
    const secret = password();

    mkdirSync(classes);
    writeFileSync(manifest, MANIFEST);
    keystore(secret);

    run('javac', ['-source', '1.5', '-target', '1.5', '-Xlint:-options', '-nowarn', '-encoding', 'UTF-8', '-d', classes, join(HERE, 'WebClipboardKitApplet.java')]);
    run('jar', ['cfm', unsigned, manifest, '-C', classes, '.']);

    mkdirSync(dirname(OUT), {recursive: true});
    run('jarsigner', ['-keystore', KEYSTORE, '-storepass', secret, '-sigalg', 'SHA256withRSA', '-digestalg', 'SHA-256', '-signedjar', OUT, unsigned, ALIAS]);

    const verified = run('jarsigner', ['-verify', OUT]);

    if (!/jar verified/.test(verified)) throw new Error('The signed jar does not verify:\n' + verified);

    console.log('wrote ' + OUT);
} finally {
    rmSync(work, {recursive: true, force: true});
}
