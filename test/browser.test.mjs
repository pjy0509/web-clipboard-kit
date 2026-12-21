// The built UMD bundle in Playwright's Chromium: each way the kit writes, reads and reads events, through real
// user gestures (clicks and keys), with the browser's own clipboard. Run: `node --test test/browser.test.mjs`.
import {after, before, test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname, join, normalize} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PAGE = '/test/browser/page.html';
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.map': 'application/json'};
// What a page without the asynchronous clipboard, or without the copy command too, looks like.
const NO_ASYNC = `Object.defineProperty(Navigator.prototype, 'clipboard', {get: function () { return undefined; }, configurable: true});`;
const NO_EXEC = `Document.prototype.execCommand = undefined; Document.prototype.queryCommandSupported = function () { return false; };`;
// Chrome 76–97's ClipboardItem, which takes a Blob and no pending value (MDN's browser-compat-data).
const BLOB_ONLY_ITEM = `(function () {
    var Real = window.ClipboardItem;
    window.ClipboardItem = function (items) {
        for (var type in items) if (items[type] && typeof items[type].then === 'function') throw new TypeError('ClipboardItem takes a Blob');
        return new Real(items);
    };
})();`;
const NO_PROMISE = `window.__NativePromise = window.Promise; delete window.Promise;`;
const PNG_IN_PAGE = `(function (type) {
    var canvas = document.createElement('canvas');
    canvas.width = 2; canvas.height = 1;
    var context = canvas.getContext('2d');
    context.fillStyle = '#f00'; context.fillRect(0, 0, 1, 1);
    context.fillStyle = '#00f'; context.fillRect(1, 0, 1, 1);
    return new Promise(function (resolve) { canvas.toBlob(resolve, type); });
})`;

let server;
let browser;
let context;
let address;

before(async () => {
    server = createServer(async (request, response) => {
        const path = normalize(decodeURIComponent(new URL(request.url, 'http://localhost').pathname));
        const file = join(ROOT, path);

        if (!file.startsWith(ROOT)) return response.writeHead(403).end();

        try {
            const body = await readFile(file);

            response.writeHead(200, {'Content-Type': TYPES[extname(file)] || 'application/octet-stream'}).end(body);
        } catch {
            response.writeHead(404).end();
        }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    address = 'http://127.0.0.1:' + server.address().port;
    browser = await chromium.launch();
    context = await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write'], {origin: address});
});

after(async () => {
    await browser?.close();
    server?.close();
});

async function open(...initScripts) {
    return openIn(context, ...initScripts);
}

async function openIn(where, ...initScripts) {
    const page = await where.newPage();

    for (const script of initScripts) await page.addInitScript(script);

    await page.goto(address + PAGE);

    return page;
}

/** Runs `task` (a page function's source returning a thenable) in a click, and waits for how it settled. */
async function inClick(page, task, by = 'click') {
    await page.evaluate(`window.task = ${task}; window.outcome = null;`);

    if (by === 'click') await page.click('#act');
    else await page.keyboard.press('F2');

    // Polled from here: Playwright's own waiting needs the page's Promise, which one test takes away.
    for (let i = 0; i < 200; i++) {
        const outcome = await page.evaluate('window.outcome');

        if (outcome !== null) return outcome;

        await new Promise((resolve) => setTimeout(resolve, 50));
    }

    throw new Error('The task did not settle');
}

const clipboardText = (page) => page.evaluate(() => navigator.clipboard.readText());

async function clipboardHtml(page) {
    return page.evaluate(async () => {
        const items = await navigator.clipboard.read();

        for (const item of items) if (item.types.includes('text/html')) return (await item.getType('text/html')).text();

        return null;
    });
}

test('writes text through navigator.clipboard', async () => {
    const page = await open();
    const outcome = await inClick(page, `function () { return Kit.write('héllo 클립 🙂'); }`);

    assert.deepEqual(outcome, {ok: true, value: {method: 'async', formats: ['text']}});
    assert.equal(await clipboardText(page), 'héllo 클립 🙂');
    await page.close();
});

test('writes HTML with its text, and reads both back', async () => {
    const page = await open();
    const written = await inClick(page, `function () { return Kit.write({html: '<p><b>bold</b> and <i>more</i></p>\\n  <p>next</p><div>a</div><div>b<br>c</div><table><tr><td>1</td><td>2</td></tr></table>'}); }`);
    const text = 'bold and more\n\nnext\n\na\nb\nc\n1\t2';

    assert.deepEqual(written.value, {method: 'async', formats: ['text', 'html']});
    // innerText's reading of the same markup, which the kit's own reading follows.
    assert.equal(await page.evaluate(() => {
        const holder = document.createElement('div');

        holder.innerHTML = '<p><b>bold</b> and <i>more</i></p>\n  <p>next</p><div>a</div><div>b<br>c</div><table><tr><td>1</td><td>2</td></tr></table>';
        document.body.appendChild(holder);

        const shown = holder.innerText;

        holder.remove();

        return shown;
    }), text);
    assert.equal(await clipboardText(page), text);

    const read = await inClick(page, `function () { return Kit.read().then(function (r) { return {method: r.method, formats: r.formats, text: r.text, html: r.html}; }); }`);

    assert.equal(read.value.method, 'async');
    assert.equal(read.value.text, text);
    assert.match(read.value.html, /<b>bold<\/b> and <i>more<\/i>/);
    assert.deepEqual(read.value.formats, ['text', 'html']);
    await page.close();
});

test('writes a PNG, and a JPEG as PNG, and reads the image back', async () => {
    const page = await open();

    for (const type of ['image/png', 'image/jpeg']) {
        const written = await inClick(page, `function () { return ${PNG_IN_PAGE}('${type}').then(function (blob) { return Kit.write({image: blob}); }); }`);

        // The JPEG is converted while the write is pending; the gesture was used when the item was handed over.
        assert.deepEqual(written.value, {method: 'async', formats: ['image']}, type);

        const read = await inClick(page, `function () { return Kit.read().then(function (r) { return {type: r.image && r.image.type, size: r.image && r.image.size, formats: r.formats}; }); }`);

        assert.equal(read.value.type, 'image/png', type);
        assert.ok(read.value.size > 50, type);
        assert.deepEqual(read.value.formats, ['image'], type);
    }

    await page.close();
});

test('where ClipboardItem takes no pending value, a JPEG is converted before the write', async () => {
    const page = await open(BLOB_ONLY_ITEM);
    const written = await inClick(page, `function () { return ${PNG_IN_PAGE}('image/jpeg').then(function (blob) { return Kit.write({image: blob}); }); }`);

    assert.deepEqual(written, {ok: true, value: {method: 'async', formats: ['image']}});

    const read = await inClick(page, `function () { return Kit.read().then(function (r) { return r.image && r.image.type; }); }`);

    assert.equal(read.value, 'image/png');
    await page.close();
});

test('readText asks for text alone', async () => {
    const page = await open();

    await inClick(page, `function () { return Kit.write('only text'); }`);
    assert.deepEqual(await inClick(page, `function () { return Kit.readText(); }`), {ok: true, value: 'only text'});
    await page.close();
});

test('without navigator.clipboard, copies through the copy command and leaves focus and selection as they were', async () => {
    const page = await open(NO_ASYNC);
    const reader = await open();

    await page.evaluate(() => {
        const field = document.getElementById('field');

        field.value = 'abcdef';
        field.focus();
        field.setSelectionRange(1, 4);
    });

    const outcome = await inClick(page, `function () { return Kit.write({text: 'exec text', html: '<i>exec</i> html'}); }`, 'key');

    assert.deepEqual(outcome, {ok: true, value: {method: 'exec', formats: ['text', 'html']}});
    assert.equal(await clipboardText(reader), 'exec text');
    assert.match(await clipboardHtml(reader), /<i>exec<\/i> html/);
    assert.deepEqual(await page.evaluate(() => {
        const field = document.activeElement;

        return [field.id, field.selectionStart, field.selectionEnd, document.querySelectorAll('[aria-hidden]').length];
    }), ['field', 1, 4, 0]);
    await page.close();
    await reader.close();
});

test('without ClipboardItem, HTML goes through the copy command, and text still through navigator.clipboard', async () => {
    const page = await open(`delete window.ClipboardItem;`);
    const reader = await open();

    assert.deepEqual(await inClick(page, `function () { return Kit.write({html: '<s>struck</s>'}); }`), {ok: true, value: {method: 'exec', formats: ['text', 'html']}});
    assert.match(await clipboardHtml(reader), /<s>struck<\/s>/);
    assert.deepEqual(await inClick(page, `function () { return Kit.write('plain'); }`), {ok: true, value: {method: 'async', formats: ['text']}});
    await page.close();
    await reader.close();
});

test('HTML put in the page for the copy command runs nothing', async () => {
    const page = await open(NO_ASYNC);
    const reader = await open();
    const html = '<img src="x" onerror="window.pwned = 1"><script>window.pwned = 2</script><a href="javascript:window.pwned=3">a</a><b>safe</b>';
    const outcome = await inClick(page, `function () { return Kit.write({html: ${JSON.stringify(html)}}); }`);

    assert.equal(outcome.ok, true);
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.pwned), undefined);
    assert.equal(await clipboardText(reader), 'asafe');
    await page.close();
    await reader.close();
});

test('runs where the engine has no Promise, with a thenable in its place', async () => {
    const page = await open(NO_ASYNC, NO_PROMISE);
    const reader = await open();

    assert.equal(await page.evaluate(() => typeof window.Promise), 'undefined');

    const outcome = await inClick(page, `function () { return Kit.write('no promise').then(function (r) { return r.method; }).then(function (m) { return m + '!'; }); }`);

    assert.deepEqual(outcome, {ok: true, value: 'exec!'});
    assert.equal(await clipboardText(reader), 'no promise');

    const failed = await inClick(page, `function () { return Kit.write({}).then(null, function (e) { throw e; }); }`);

    assert.equal(failed.code, 'no-data');
    await page.close();
    await reader.close();
});

test('names what failed: no data, no way, and a refusal', async () => {
    // A context with no clipboard permission, and no copy command: Playwright's Chromium runs that one without a gesture.
    const plain = await browser.newContext();
    const page = await openIn(plain, NO_EXEC);
    const refused = await page.evaluate(() => Kit.write('no gesture').then(() => null, (error) => ({code: error.code, attempted: error.attempted})));

    assert.equal(refused.code, 'not-allowed');
    assert.deepEqual(refused.attempted.map((attempt) => attempt.method), ['async']);
    assert.match(refused.attempted[0].error, /^NotAllowedError: /);
    assert.equal((await inClick(page, `function () { return Kit.write({}); }`)).code, 'no-data');

    const bare = await open(NO_ASYNC, NO_EXEC);

    assert.deepEqual(await inClick(bare, `function () { return Kit.write('x').then(null, function (e) { throw e; }); }`), {
        ok: false, code: 'unsupported', message: 'No way to write to the clipboard is available here.', attempted: [],
    });
    await plain.close();
    await bare.close();
});

test('a copy event: the selection read, and what is copied replaced', async () => {
    const page = await open();

    await page.evaluate(() => {
        window.release = Kit.subscribe('copy', function (info) {
            window.events.push({type: info.type, selected: info.selectedText()});
            info.setData({text: 'replaced', html: '<u>replaced</u>'});
        });
        Kit.select(document.getElementById('source'));
    });
    await page.keyboard.press('ControlOrMeta+C');

    assert.deepEqual(await page.evaluate(() => window.events), [{type: 'copy', selected: 'Selected source text'}]);
    assert.equal(await clipboardText(page), 'replaced');
    assert.match(await clipboardHtml(page), /<u>replaced<\/u>/);

    await page.evaluate(() => window.release());
    await page.keyboard.press('ControlOrMeta+C');
    assert.equal(await page.evaluate(() => window.events.length), 1);
    await page.close();
});

test('a paste event: its text, HTML and image', async () => {
    const page = await open();

    await page.evaluate(() => Kit.subscribe('paste', function (info) {
        window.events.push({formats: info.formats, text: info.getText(), html: info.getHtml(), image: info.getImage() && info.getImage().type});
    }, {target: document.getElementById('editable')}));

    await inClick(page, `function () { return Kit.write({text: 'pasted', html: '<b>pasted</b>'}); }`);
    await page.focus('#editable');
    await page.keyboard.press('ControlOrMeta+V');

    const [first] = await page.evaluate(() => window.events);

    assert.deepEqual(first.formats, ['text', 'html']);
    assert.equal(first.text, 'pasted');
    assert.match(first.html, /<b>pasted<\/b>/);
    assert.equal(first.image, null);

    await inClick(page, `function () { return ${PNG_IN_PAGE}('image/png').then(function (blob) { return Kit.write({image: blob}); }); }`);
    await page.focus('#editable');
    await page.keyboard.press('ControlOrMeta+V');

    const second = (await page.evaluate(() => window.events))[1];

    assert.ok(second.formats.includes('image'));
    assert.equal(second.image, 'image/png');
    await page.close();
});

test('a bound element copies and pastes by its own click where the browser can', async () => {
    const page = await open();

    await page.evaluate(() => {
        window.release = Kit.bind(document.getElementById('bound'), {
            data: function (target) { return 'from ' + target.id; },
            onCopy: function (result) { window.events.push(['copy', result.method, result.formats]); },
            onError: function (error) { window.events.push(['error', error.code]); },
        });
    });
    await page.click('#bound');
    await page.waitForFunction(() => window.events.length === 1);
    assert.deepEqual(await page.evaluate(() => window.events), [['copy', 'async', ['text']]]);
    assert.equal(await clipboardText(page), 'from bound');

    await page.evaluate(() => {
        window.release();
        window.release = Kit.bind(document.getElementById('bound'), {
            action: 'paste',
            onPaste: function (result) { window.events.push(['paste', result.method, result.text]); },
        });
    });
    await page.click('#bound');
    await page.waitForFunction(() => window.events.length === 2);
    assert.deepEqual((await page.evaluate(() => window.events))[1], ['paste', 'async', 'from bound']);
    await page.close();
});

test('supported lists the ways in the order they are tried', async () => {
    const page = await open();

    assert.deepEqual(await page.evaluate(() => Kit.supported), {write: ['async', 'exec'], read: ['async']});

    const legacy = await open(NO_ASYNC);

    assert.deepEqual(await legacy.evaluate(() => Kit.supported), {write: ['exec'], read: []});
    assert.equal(await legacy.evaluate(() => Kit.config.java), false);
    await page.close();
    await legacy.close();
});
