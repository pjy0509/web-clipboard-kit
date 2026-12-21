// dist/clipboard-kit.swf against the plugin bridge, run in Ruffle (self-hosted, from node_modules)
// inside Playwright's Chromium. Run with `node --test test/flash.test.mjs`.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { buildMovie } from '../build/swf/movie.mjs';
import { SWF_PATH } from '../build/swf/build.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PAGE = '/flash-test-page.html';
const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.wasm': 'application/wasm',
    '.swf': 'application/x-shockwave-flash',
    '.map': 'application/json',
};

// The page records every call into the entry point; `answers[event]` is the value (or a
// function of the call) it returns.
const PAGE_HTML = `<!doctype html>
<html><head><meta charset="utf-8"><title>flash</title>
<style>html, body { margin: 0; } .movie { position: absolute; left: 200px; display: block; }</style>
<script>
window.calls = [];
window.answers = {};
window.__webClipboardKit = function (event, id) {
    var call = Array.prototype.slice.call(arguments);
    window.calls.push(call);
    var answer = window.answers[event];
    return typeof answer === 'function' ? answer.apply(null, call) : answer === undefined ? null : answer;
};
// The canvas renderer: on a CPU adapter (headless Chromium) Ruffle's WebGL renderer opens its
// "enable hardware acceleration" dialog over the movie at the first mouseover.
window.RufflePlayer = { config: {
    autoplay: 'on', unmuteOverlay: 'hidden', splashScreen: false, contextMenu: 'off',
    letterbox: 'off', warnOnUnsupportedContent: false, openUrlMode: 'deny', preferredRenderer: 'canvas',
    logLevel: 'warn'
} };
window.embed = function (element, flashvars, top, width, height) {
    var holder = document.createElement('div');
    holder.innerHTML = '<object class="movie" type="application/x-shockwave-flash" data="/dist/clipboard-kit.swf">'
        + '<param name="movie" value="/dist/clipboard-kit.swf">'
        + '<param name="allowScriptAccess" value="always">'
        + '<param name="wmode" value="transparent">'
        + '<param name="flashvars"></object>';
    var object = holder.firstChild;
    object.id = element;
    object.style.top = top + 'px';
    object.width = String(width);
    object.height = String(height);
    object.style.width = width + 'px';
    object.style.height = height + 'px';
    object.querySelector('param[name=flashvars]').value = flashvars;
    document.body.appendChild(object);
};
</script>
<script src="/node_modules/@ruffle-rs/ruffle/ruffle.js"></script>
</head><body></body></html>`;

let server;
let origin;
let browser;
let swf;

before(async () => {
    swf = buildMovie();
    assert.deepEqual(buildMovie(), swf, 'the generator is not deterministic');
    const onDisk = await readFile(SWF_PATH).catch(() => null);
    assert.ok(onDisk, `${SWF_PATH} is missing: run node build/swf/build.mjs`);
    assert.ok(onDisk.equals(swf), `${SWF_PATH} is stale: run node build/swf/build.mjs`);

    server = createServer(async (request, response) => {
        const path = decodeURIComponent(new URL(request.url, 'http://x').pathname);
        if (path === PAGE) return send(response, 200, TYPES['.html'], PAGE_HTML);
        const file = normalize(join(ROOT, path));
        if (!file.startsWith(ROOT)) return send(response, 403, 'text/plain', 'outside the kit');
        try {
            send(response, 200, TYPES[extname(file)] ?? 'application/octet-stream', await readFile(file));
        } catch {
            send(response, 404, 'text/plain', 'not found');
        }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${server.address().port}`;
    browser = await chromium.launch();
});

after(async () => {
    await browser?.close();
    await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
});

function send(response, status, type, body) {
    response.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
    response.end(body);
}

// A fresh page; Ruffle's console output is kept, and any AVM2 error fails the test.
// The movies stand off the page's corner: Ruffle hit-tests only after the canvas's own
// pointerenter, which a pointer already resting where the canvas appears never sends.
async function open(t) {
    const context = await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin });
    const page = await context.newPage();
    const log = [];
    page.on('console', (message) => log.push(`${message.type()}: ${message.text()}`));
    page.on('pageerror', (error) => log.push(`pageerror: ${error.message}`));
    await page.goto(origin + PAGE);
    t.after(async () => {
        const failures = log.filter((line) => /^(error|pageerror):|\bERROR\b|VerifyError|Error #\d+|panic/i.test(line));
        await context.close();
        assert.deepEqual(failures, [], `Ruffle reported errors:\n${log.join('\n')}`);
    });
    return { page, log };
}

async function embed(page, element, flashvars, { top = 0, width = 100, height = 100 } = {}) {
    await page.evaluate(([e, f, y, w, h]) => window.embed(e, f, y, w, h), [element, flashvars, top, width, height]);
    await page.waitForFunction((e) => {
        const player = document.getElementById(e);
        return player && player.tagName === 'RUFFLE-OBJECT' && player.readyState === 2;
    }, element, { timeout: 30000 });
}

const calls = (page) => page.evaluate(() => window.calls);
const callsOf = async (page, id) => (await calls(page)).filter((call) => call[1] === id);
const events = async (page, id) => (await callsOf(page, id)).map((call) => call[0]);

async function waitForCall(page, id, event) {
    await page.waitForFunction(([i, e]) => window.calls.some((c) => c[1] === i && c[0] === e), [id, event], { timeout: 30000 });
}

async function answer(page, answers) {
    await page.evaluate((source) => {
        window.answers = {};
        for (const [event, value] of Object.entries(source)) {
            window.answers[event] = typeof value === 'string' && value.startsWith('fn:') ? new Function(value.slice(3)) : value;
        }
    }, answers);
}

async function clickAt(page, element, x, y) {
    const box = await page.locator(`#${element}`).boundingBox();
    await page.mouse.move(box.x + x, box.y + y);
    await page.mouse.down();
    await page.mouse.up();
}

async function clickAndSettle(page, id, element, x = 50, y = 50, last = 'click') {
    const before = (await callsOf(page, id)).length;
    await clickAt(page, element, x, y);
    await page.waitForFunction(([i, n, e]) => window.calls.filter((c) => c[1] === i).slice(n).some((c) => c[0] === e),
        [id, before, last], { timeout: 10000 });
    return (await callsOf(page, id)).slice(before);
}

const readClipboard = (page) => page.evaluate(() => navigator.clipboard.readText());
const writeClipboard = (page, text) => page.evaluate((value) => navigator.clipboard.writeText(value), text);

test('ready carries the player version and what it can write', async (t) => {
    const { page } = await open(t);
    await embed(page, 'm', 'id=kit-1&domains=example.com,*.example.org,bad domain,a"b,[::1]:8080');
    await waitForCall(page, 'kit-1', 'ready');
    const ready = (await callsOf(page, 'kit-1')).filter((call) => call[0] === 'ready');
    assert.equal(ready.length, 1);
    const [, , version, formats, ...rest] = ready[0];
    assert.match(version, /^[A-Z]{3} \d+,\d+,\d+,\d+$/);
    assert.equal(formats, 'text,html', 'Ruffle defines flash.desktop.Clipboard');
    assert.deepEqual(rest, []);
});

test('a click copies: events in the protocol order, the text on the clipboard', async (t) => {
    const { page } = await open(t);
    await embed(page, 'm', 'id=kit-1');
    await waitForCall(page, 'kit-1', 'ready');
    await answer(page, { click: 'copy', text: 'copied by flash ✓', html: '<b>copied by flash</b>' });
    await writeClipboard(page, 'before');

    const sequence = await clickAndSettle(page, 'kit-1', 'm', 50, 50, 'copied');
    assert.deepEqual(sequence.map((call) => call[0]), ['mouseover', 'mousedown', 'mouseup', 'click', 'text', 'html', 'copied']);
    for (const call of sequence.slice(0, 6)) assert.equal(call.length, 2, `${call[0]} carries the id alone`);
    assert.deepEqual(sequence[6], ['copied', 'kit-1', true, '']);
    await page.waitForFunction(() => navigator.clipboard.readText().then((v) => v !== 'before'), null, { timeout: 5000 });
    assert.equal(await readClipboard(page), 'copied by flash ✓');

    await page.mouse.move(5, 5);
    await waitForCall(page, 'kit-1', 'mouseout');
});

test('a paste click answers unsupported and asks for nothing', async (t) => {
    const { page } = await open(t);
    await embed(page, 'm', 'id=kit-1');
    await waitForCall(page, 'kit-1', 'ready');
    await answer(page, { click: 'paste', text: 'never asked' });
    const sequence = await clickAndSettle(page, 'kit-1', 'm', 50, 50, 'pasted');
    assert.deepEqual(sequence.map((call) => call[0]), ['mouseover', 'mousedown', 'mouseup', 'click', 'pasted']);
    assert.deepEqual(sequence[4], ['pasted', 'kit-1', false, null, 'unsupported']);
});

test('a click the page ignores does nothing more', async (t) => {
    const { page } = await open(t);
    await embed(page, 'm', 'id=kit-1');
    await waitForCall(page, 'kit-1', 'ready');
    await answer(page, { click: 'cut' });
    await clickAndSettle(page, 'kit-1', 'm');
    await answer(page, { click: 'copy', text: 'next' });
    const sequence = await clickAndSettle(page, 'kit-1', 'm', 50, 50, 'copied');
    assert.deepEqual(sequence.map((call) => call[0]), ['mousedown', 'mouseup', 'click', 'text', 'html', 'copied']);
});

test('a page that throws, returns null or has no entry point does not break the movie', async (t) => {
    const { page } = await open(t);
    await answer(page, { ready: 'fn:throw new Error("page ready")' });
    await embed(page, 'm', 'id=kit-1');
    await waitForCall(page, 'kit-1', 'ready');

    await answer(page, Object.fromEntries(['mouseover', 'mousedown', 'mouseup', 'click'].map((e) => [e, 'fn:throw new Error("page")'])));
    const thrown = await clickAndSettle(page, 'kit-1', 'm');
    assert.deepEqual(thrown.map((call) => call[0]), ['mouseover', 'mousedown', 'mouseup', 'click']);

    await answer(page, { click: 'copy', text: null, html: null });
    let sequence = await clickAndSettle(page, 'kit-1', 'm', 50, 50, 'copied');
    assert.deepEqual(sequence.slice(-1)[0], ['copied', 'kit-1', false, 'empty']);

    await answer(page, { click: 'copy', text: 42, html: { not: 'a string' } });
    sequence = await clickAndSettle(page, 'kit-1', 'm', 50, 50, 'copied');
    assert.deepEqual(sequence.slice(-1)[0], ['copied', 'kit-1', false, 'empty']);

    await answer(page, { click: 'copy', text: 'fn:throw new Error("text")', html: 'fn:throw new Error("html")' });
    sequence = await clickAndSettle(page, 'kit-1', 'm', 50, 50, 'copied');
    assert.deepEqual(sequence.slice(-3).map((call) => call[0]), ['text', 'html', 'copied']);
    assert.deepEqual(sequence.slice(-1)[0], ['copied', 'kit-1', false, 'empty']);

    // Ruffle's Clipboard.setData writes "air:text" alone, so HTML without text is not written there.
    await answer(page, { click: 'copy', text: null, html: '<i>only html</i>' });
    sequence = await clickAndSettle(page, 'kit-1', 'm', 50, 50, 'copied');
    assert.deepEqual(sequence.slice(-1)[0], ['copied', 'kit-1', false, 'not written']);

    const entry = await page.evaluate(() => {
        const kept = window.__webClipboardKit;
        delete window.__webClipboardKit;
        return typeof kept;
    });
    assert.equal(entry, 'function');
    const box = await page.locator('#m').boundingBox();
    await page.mouse.click(box.x + 50, box.y + 50);
    await page.waitForTimeout(500);
    await page.evaluate(() => {
        window.__webClipboardKit = function (event, id) {
            var call = Array.prototype.slice.call(arguments);
            window.calls.push(call);
            var answer = window.answers[event];
            return typeof answer === 'function' ? answer.apply(null, call) : answer === undefined ? null : answer;
        };
    });
    await answer(page, { click: 'copy', text: 'after all that' });
    sequence = await clickAndSettle(page, 'kit-1', 'm', 50, 50, 'copied');
    assert.deepEqual(sequence.map((call) => call[0]), ['mousedown', 'mouseup', 'click', 'text', 'html', 'copied']);
    assert.deepEqual(sequence.slice(-1)[0], ['copied', 'kit-1', true, '']);
    assert.equal(await readClipboard(page), 'after all that');
});

test('an invalid id makes the movie call nothing', async (t) => {
    const { page } = await open(t);
    const invalid = ['', 'a b', 'a"b', 'a%5Cb', 'x'.repeat(65), 'abc%0A', '%0Aabc', 'abc%00', 'é'];
    let top = 0;
    for (const [index, id] of invalid.entries()) {
        await embed(page, `bad${index}`, `id=${id}`, { top });
        top += 110;
    }
    await embed(page, 'none', 'domains=example.com', { top });
    top += 110;
    await page.waitForTimeout(1000);
    for (let index = 0; index < invalid.length; index++) await clickAt(page, `bad${index}`, 50, 50);
    await clickAt(page, 'none', 50, 50);
    await page.waitForTimeout(1000);
    assert.deepEqual(await calls(page), []);

    // The same page answers a valid movie, so the silence above is the movie's own.
    await embed(page, 'good', 'id=kit-2', { top });
    await waitForCall(page, 'kit-2', 'ready');
    assert.deepEqual((await calls(page)).map((call) => call[1]), ['kit-2']);
});

test('the writeText callback writes at once and refuses what is not a string', async (t) => {
    const { page } = await open(t);
    await embed(page, 'm', 'id=kit-1');
    await waitForCall(page, 'kit-1', 'ready');
    assert.equal(await page.evaluate(() => typeof document.getElementById('m').writeText), 'function');
    assert.equal(await page.evaluate(() => document.getElementById('m').writeText('from the callback')), true);
    await page.waitForFunction(() => navigator.clipboard.readText().then((v) => v === 'from the callback'), null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => document.getElementById('m').writeText(7)), false);
    assert.equal(await page.evaluate(() => document.getElementById('m').writeText()), false);
    assert.equal(await readClipboard(page), 'from the callback');
});

test('the hit area follows the stage and shows the hand cursor', async (t) => {
    const { page } = await open(t);
    await embed(page, 'm', 'id=kit-1');
    await waitForCall(page, 'kit-1', 'ready');
    await answer(page, { click: 'copy', text: 'small' });
    await clickAndSettle(page, 'kit-1', 'm', 90, 90, 'copied');

    await page.evaluate(() => {
        const player = document.getElementById('m');
        player.style.width = '300px';
        player.style.height = '150px';
    });
    await page.waitForFunction(() => document.getElementById('m').getBoundingClientRect().width === 300);
    await page.waitForTimeout(300);
    await answer(page, { click: 'copy', text: 'resized' });
    const sequence = await clickAndSettle(page, 'kit-1', 'm', 280, 140, 'copied');
    assert.deepEqual(sequence.slice(-1)[0], ['copied', 'kit-1', true, '']);
    assert.equal(await readClipboard(page), 'resized');

    // Ruffle shows the movie's cursor as the inline style of its canvas (web/src/ui.rs).
    const cursor = () => page.evaluate(() => document.getElementById('m').shadowRoot.querySelector('canvas').style.cursor);
    assert.equal(await cursor(), 'pointer');
    await page.mouse.move(5, 5);
    await waitForCall(page, 'kit-1', 'mouseout');
    assert.equal(await cursor(), 'auto');
});
