// The applet against the real system clipboard under JDK 8: called from code holding no permission (as a
// page's script), inside appletviewer beside another applet, and refused where it is not trusted.
// Run: npm run test:java. The clipboard's text is put back afterwards; anything else on it is lost.
import {execFileSync, spawn} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const JAR = join(ROOT, 'plugins', 'clipboard-kit.jar');
const JAVA_HOME = process.env.JAVA8_HOME || execFileSync('/usr/libexec/java_home', ['-v', '1.8'], {encoding: 'utf8'}).trim();
const TEXT = 'héllo 클립보드 🙂 "quoted"';
const VIEWER_TEXT = 'héllo 클립보드 🙂';
const HTML = '<p><b>bold</b> <i>클립</i></p>';
// A 2×1 PNG, red then blue.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAADklEQVR4nGP4z8AAQv8BD/kD/YURmXYAAAAASUVORK5CYII=';
// pbcopy and pbpaste read and write the locale's encoding.
const UTF8 = {...process.env, LANG: 'en_US.UTF-8'};

let failures = 0;

function check(name, ok, detail) {
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + detail));
    if (!ok) failures++;
}

const tool = (name) => join(JAVA_HOME, 'bin', name);
const pbpaste = () => execFileSync('pbpaste', {encoding: 'utf8', env: UTF8});
const clipboardHtml = () => {
    try {
        const hex = execFileSync('osascript', ['-e', 'the clipboard as «class HTML»'], {encoding: 'utf8'}).trim().replace(/^«data HTML|»$/g, '');

        return Buffer.from(hex, 'hex').toString('utf8');
    } catch {
        return '';
    }
};
const clipboardInfo = () => execFileSync('osascript', ['-e', 'clipboard info'], {encoding: 'utf8'});

if (!existsSync(JAR)) execFileSync('node', [join(ROOT, 'build', 'java', 'build.mjs')], {stdio: 'inherit'});

// An ASCII folder, so the policy's code bases match the class loaders' URLs exactly.
const work = mkdtempSync(join(tmpdir(), 'clipboard-kit-java-'));
const saved = pbpaste();

try {
    const harness = join(work, 'harness');
    const jar = join(work, 'clipboard-kit.jar');
    const policy = join(work, 'harness.policy');

    mkdirSync(harness);
    copyFileSync(JAR, jar);
    execFileSync(tool('javac'), ['-source', '1.5', '-target', '1.5', '-Xlint:-options', '-nowarn', '-encoding', 'UTF-8', '-cp', jar, '-d', harness,
        join(ROOT, 'test', 'java', 'AppletHarness.java'), join(ROOT, 'test', 'java', 'DriverApplet.java')]);
    writeFileSync(policy, [
        `grant codeBase "file:${jar}" { permission java.security.AllPermission; };`,
        `grant codeBase "file:${harness}/" { permission java.lang.RuntimePermission "exitVM.*"; };`,
    ].join('\n'));

    const call = (...args) => {
        const out = execFileSync(tool('java'), ['-Djava.security.manager', '-Djava.security.policy==' + policy, '-cp', harness + ':' + jar, 'harness.AppletHarness', ...args],
            {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']});

        return out.trim();
    };

    check('a caller with no permission is refused the clipboard', call('unprivileged') === 'refused', 'the harness reached the clipboard itself');

    check('writeText answers ""', call('write-text', TEXT) === '[]', 'answered ' + call('write-text', TEXT));
    check('the text is on the system clipboard', pbpaste() === TEXT, JSON.stringify(pbpaste()));
    check('readText reads it back', call('read-text') === '[' + TEXT + ']', call('read-text'));

    const writtenHtml = call('write-html', HTML, 'bold 클립');

    check('writeHtml answers ""', writtenHtml === '[]', writtenHtml);
    check('the HTML is on the system clipboard', clipboardHtml().includes(HTML), JSON.stringify(clipboardHtml()));
    check('its plain text beside it', pbpaste() === 'bold 클립', JSON.stringify(pbpaste()));
    check('readHtml reads the HTML back', call('read-html').includes(HTML), call('read-html'));

    const writtenImage = call('write-image', PNG);

    check('writeImage answers ""', writtenImage === '[]', writtenImage);
    check('an image is on the system clipboard', /PNGf|TIFF/.test(clipboardInfo()), clipboardInfo());

    const image = call('read-image');
    const bytes = Buffer.from(image.replace(/^\[|\]$/g, ''), 'base64');

    check('readImage reads a 2×1 PNG back', bytes.subarray(1, 4).toString() === 'PNG' && bytes.readUInt32BE(16) === 2 && bytes.readUInt32BE(20) === 1, image.slice(0, 40));
    check('writeImage refuses what is no image', call('write-image', 'bm90IGFuIGltYWdl') === '[Not an image]', 'accepted it');

    // appletviewer: the applet's own lifecycle and parameters, called by another applet in the same page.
    copyFileSync(jar, join(harness, 'clipboard-kit.jar'));
    writeFileSync(join(harness, 'page.html'), [
        '<applet code="WebClipboardKitApplet" archive="clipboard-kit.jar" name="kit" width="1" height="1"><param name="id" value="viewer-1"></applet>',
        `<applet code="harness.DriverApplet" name="driver" width="1" height="1"><param name="text" value="appletviewer ${VIEWER_TEXT}"></applet>`,
    ].join('\n'));
    writeFileSync(join(work, 'viewer.policy'), `grant codeBase "file:${harness}/clipboard-kit.jar" { permission java.security.AllPermission; };\n`);

    const line = await new Promise((resolve) => {
        const viewer = spawn(tool('appletviewer'), ['-J-Djava.security.policy=' + join(work, 'viewer.policy'), 'page.html'], {cwd: harness});
        let output = '';
        const timer = setTimeout(() => finish('timed out: ' + output), 60000);

        function finish(result) {
            clearTimeout(timer);
            viewer.kill();
            resolve(result);
        }

        viewer.stdout.on('data', (chunk) => {
            output += chunk;

            const match = /appletviewer (written|failed).*/.exec(output);

            if (match) finish(match[0]);
        });
        viewer.stderr.on('data', (chunk) => { output += chunk; });
    });

    check('inside appletviewer, written and read back', line === `appletviewer written=[] read=[appletviewer ${VIEWER_TEXT}]`, line);
    check('appletviewer left the text on the system clipboard', pbpaste() === 'appletviewer ' + VIEWER_TEXT, JSON.stringify(pbpaste()));
} finally {
    execFileSync('pbcopy', {input: saved, env: UTF8});
    rmSync(work, {recursive: true, force: true});
}

process.exitCode = failures === 0 ? 0 : 1;
