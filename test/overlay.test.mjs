// bind() in a browser with no way of its own: the built kit lays its Flash movie over the element, and a click on the
// element writes through the movie. The movie runs in Ruffle inside Playwright's Chromium; the browser's own clipboard
// ways are hidden from the kit alone (Ruffle writes through them). The kit is loaded three ways, each finding its
// plugins on its own: beside its script, as a module bundled into an app (this version's copy on npm CDNs), and from
// an npm CDN's address with no version (this version's copy too). The CDNs are answered from dist/, as this version
// may not be published. Run: `node --test test/overlay.test.mjs`.
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname, join, normalize} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const {name: NAME, version: VERSION} = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.wasm': 'application/wasm',
    '.swf': 'application/x-shockwave-flash',
    '.xap': 'application/x-silverlight-app',
};
const JSDELIVR = 'https://cdn.jsdelivr.net/npm/';
const UNPKG = 'https://unpkg.com/';
// The page Safari 9 or Firefox 40 would be to the kit: no navigator.clipboard and no copy command, asked from the kit's own code.
const OLD_BROWSER_FOR_THE_KIT = `(function () {
    var fromKit = function () { return /clipboard-kit\\.[\\w.]*js/.test(new Error().stack); };
    var clipboard = Object.getOwnPropertyDescriptor(Navigator.prototype, 'clipboard');
    var supported = Document.prototype.queryCommandSupported;

    Object.defineProperty(Navigator.prototype, 'clipboard', {configurable: true, get: function () { return fromKit() ? undefined : clipboard.get.call(this); }});
    Document.prototype.queryCommandSupported = function (command) { return fromKit() ? false : supported.call(this, command); };
})();`;
const KIT = {
    beside: '<script src="/dist/clipboard-kit.umd.js"></script><script>window.Kit = ClipboardKit.default;</script>',
    bundled: '<script type="module">import Kit from "/dist/clipboard-kit.mjs"; window.Kit = Kit;</script>',
    cdn: '<script src="' + JSDELIVR + NAME + '/dist/clipboard-kit.umd.js"></script><script>window.Kit = ClipboardKit.default;</script>',
};
const page = (kit) => `<!doctype html>
<html><head><meta charset="utf-8"><title>overlay</title>
<script>
// The canvas renderer: on headless Chromium's CPU adapter, Ruffle's WebGL one lays a dialog over the movie at the first mouseover.
window.RufflePlayer = {config: {autoplay: 'on', unmuteOverlay: 'hidden', splashScreen: false, contextMenu: 'off', letterbox: 'off', warnOnUnsupportedContent: false, openUrlMode: 'deny', preferredRenderer: 'canvas'}};
</script>
<script src="/node_modules/@ruffle-rs/ruffle/ruffle.js"></script>
<style>body { margin: 40px; } #bound { width: 160px; height: 48px; }</style>
</head><body>
<button id="bound" type="button">copy</button>
${kit}
<script>
window.events = [];
window.ownClicks = 0;
document.getElementById('bound').addEventListener('click', function () { window.ownClicks++; });
</script>
</body></html>`;

let server;
let browser;
let context;
let address;
const cdnAsked = [];

before(async () => {
    server = createServer(async (request, response) => {
        const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
        const kit = /^\/(\w+)\.html$/.exec(path);

        if (kit !== null && KIT[kit[1]]) return response.writeHead(200, {'Content-Type': TYPES['.html']}).end(page(KIT[kit[1]]));

        const file = join(ROOT, path);

        if (!file.startsWith(ROOT)) return response.writeHead(403).end();

        try {
            response.writeHead(200, {'Content-Type': TYPES[extname(file)] || 'application/octet-stream'}).end(await readFile(file));
        } catch {
            response.writeHead(404).end();
        }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    address = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch();
    context = await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: address});

    // The package's files on either CDN, with or without a version, from dist/; asked for cross-origin, as jsDelivr and unpkg allow.
    const fromDist = async (route) => {
        const url = route.request().url();
        const file = /\/web-clipboard-kit(?:@[^/]+)?\/(dist\/[\w.-]+)$/.exec(url);

        cdnAsked.push(url);

        if (file === null) return route.fulfill({status: 404});

        try {
            await route.fulfill({status: 200, contentType: TYPES[extname(file[1])] || 'application/octet-stream', headers: {'Access-Control-Allow-Origin': '*'}, body: await readFile(join(ROOT, file[1]))});
        } catch {
            await route.fulfill({status: 404});
        }
    };

    await context.route(JSDELIVR + '**', fromDist);
    await context.route(UNPKG + '**', fromDist);
});

after(async () => {
    await browser?.close();
    server?.close();
});

async function open(kit) {
    const tab = await context.newPage();
    const log = [];

    tab.on('console', (message) => log.push(message.type() + ': ' + message.text()));
    tab.on('pageerror', (error) => log.push('pageerror: ' + error.message));
    await tab.addInitScript(OLD_BROWSER_FOR_THE_KIT);
    await tab.goto(address + '/' + kit + '.html');
    await tab.waitForFunction(() => typeof window.Kit !== 'undefined');

    return {tab, log};
}

/** Binds the button, clicks it through the movie and answers the movie's address. */
async function copyThroughMovie(tab, log) {
    assert.deepEqual(await tab.evaluate(() => Kit.supported), {write: ['flash'], read: []});

    await tab.evaluate(() => {
        Kit.bind(document.getElementById('bound'), {
            data: function () { return {text: 'through flash', html: '<b>through</b> flash'}; },
            onCopy: function (result) { window.events.push(['copy', result.method, result.formats]); },
            onError: function (error) { window.events.push(['error', error.code, error.message]); },
        });
    });
    assert.deepEqual(await tab.evaluate(() => Kit.prepare()), ['flash']);

    const box = await tab.locator('#bound').boundingBox();

    await tab.mouse.move(box.x + box.width / 2, box.y + box.height / 2);

    // The movie now covers the element, and the element wears the hover class.
    const laid = await tab.evaluate(() => {
        const holder = document.querySelector('.clipboard-kit-flash').getBoundingClientRect();
        const button = document.getElementById('bound').getBoundingClientRect();

        return {
            same: Math.round(holder.left) === Math.round(button.left) && Math.round(holder.top) === Math.round(button.top) && Math.round(holder.width) === Math.round(button.width),
            hover: document.getElementById('bound').className,
            zIndex: getComputedStyle(document.querySelector('.clipboard-kit-flash')).zIndex,
        };
    });

    assert.equal(laid.same, true);
    assert.equal(laid.zIndex, '2147483647');
    assert.match(laid.hover, /clipboard-kit-hover/);

    // The movie reports the press on its next frame.
    await tab.mouse.down();
    await tab.waitForFunction(() => /clipboard-kit-active/.test(document.getElementById('bound').className), null, {timeout: 3000});
    await tab.mouse.up();
    await tab.waitForFunction(() => window.events.length > 0, null, {timeout: 10000});

    assert.deepEqual(await tab.evaluate(() => window.events), [['copy', 'flash', ['text', 'html']]]);
    // The click landed on the movie, not on the element.
    assert.equal(await tab.evaluate(() => window.ownClicks), 0);
    assert.equal(await tab.evaluate(() => navigator.clipboard.readText()), 'through flash');

    // Leaving takes the movie off the element and its classes with it.
    await tab.mouse.move(5, 5);
    await tab.waitForFunction(() => !/clipboard-kit-hover/.test(document.getElementById('bound').className));
    assert.ok((await tab.evaluate(() => document.querySelector('.clipboard-kit-flash').getBoundingClientRect().left)) < -1000);
    assert.deepEqual(log.filter((line) => /^(error|pageerror):|VerifyError|Error #\d+|panic/i.test(line)), [], log.join('\n'));

    return tab.evaluate(() => document.querySelector('.clipboard-kit-flash [type="application/x-shockwave-flash"]').getAttribute('data'));
}

test('beside its script: the movie is the one in the same folder', async () => {
    const {tab, log} = await open('beside');

    assert.equal(await copyThroughMovie(tab, log), address + '/dist/clipboard-kit.swf');
    await tab.close();
});

test('bundled into an app: the movie is this version\'s on jsDelivr, and copies from that other domain', async () => {
    const {tab, log} = await open('bundled');

    assert.equal(await copyThroughMovie(tab, log), JSDELIVR + NAME + '@' + VERSION + '/dist/clipboard-kit.swf');
    await tab.close();
});

test('taken from an npm CDN with no version: the plugins are this version\'s, the applet on unpkg once Java is on', async () => {
    const {tab, log} = await open('cdn');

    assert.equal(await copyThroughMovie(tab, log), JSDELIVR + NAME + '@' + VERSION + '/dist/clipboard-kit.swf');

    // Java off: nothing is loaded for it. Then a browser with Java, and Java on: the applet is laid down from unpkg.
    assert.equal(await tab.evaluate(() => Kit.config.java), false);
    await tab.evaluate(() => {
        const types = Object.create(navigator.mimeTypes);

        types['application/x-java-applet'] = {type: 'application/x-java-applet'};
        Object.defineProperty(navigator, 'mimeTypes', {configurable: true, value: types});
        Object.defineProperty(navigator, 'javaEnabled', {configurable: true, value: function () { return true; }});
    });
    assert.equal(await tab.evaluate(() => document.querySelector('applet')), null);
    await tab.evaluate(() => {
        Kit.configure({java: true, timeout: 3000});
        window.prepared = Kit.prepare();
    });
    await tab.waitForSelector('applet', {state: 'attached'});

    const applet = await tab.evaluate(() => ({codebase: document.querySelector('applet').getAttribute('codebase'), archive: document.querySelector('applet').getAttribute('archive')}));

    assert.deepEqual(applet, {codebase: UNPKG + NAME + '@' + VERSION + '/dist/', archive: 'clipboard-kit.jar'});
    // Chromium runs no applet, so it is passed over once the wait is up.
    assert.deepEqual(await tab.evaluate(() => window.prepared), ['flash']);
    assert.deepEqual(cdnAsked.filter((url) => /\.(swf|xap|jar)$/.test(url) && !url.includes('@' + VERSION + '/')), []);
    await tab.close();
});
