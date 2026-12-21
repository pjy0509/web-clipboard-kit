import packageJSON from "./package.json" with {type: 'json'};
import EventKit from 'web-event-kit';
import {ClipboardConfig, config, configure} from "./utils/config";
import {ClipboardData, ClipboardFormat, ClipboardInput, formatsOf, isEmpty, NormalizedData, normalize} from "./utils/data";
import {getDocument, selectContents, selectedText} from "./utils/dom";
import {ClipboardEventCallback, ClipboardEventInfo, ClipboardEventType, subscribe, SubscribeOptions} from "./utils/events";
import {getGlobal, GlobalLike} from "./utils/get-global";
import {asyncCarries, asyncRead, asyncWrite, canAsyncRead, canAsyncWrite} from "./utils/methods/async-api";
import {canExecCopy, canExecPaste, execRead, execWrite} from "./utils/methods/exec";
import {canLegacyData, legacyRead, legacyWrite} from "./utils/methods/ie";
import {nativeBridge, nativeRead, nativeWrite} from "./utils/methods/native";
import {canXpcom, xpcomRead, xpcomWrite} from "./utils/methods/xpcom";
import {PluginKind} from "./utils/plugins/embed";
import {forget, OverlayClient, PluginInstance, whenPluginReady} from "./utils/plugins/host";
import {canJava, javaRead, javaWrite, prepareJava} from "./utils/plugins/java";
import {activate, canFlash, canSilverlight, flashWriteText, OverlayKind, overlayFor, overlayInstance} from "./utils/plugins/overlay";
import {createTask, rejectedTask} from "./utils/task";

export type {ClipboardConfig, ClipboardData, ClipboardFormat, ClipboardInput, ClipboardEventCallback, ClipboardEventInfo, ClipboardEventType, SubscribeOptions};

/**
 * How the clipboard was reached: an app shell's own clipboard (`native`), `navigator.clipboard` (`async`), the copy or
 * paste command (`exec`), IE's `window.clipboardData` (`legacy`), Firefox's privileged XPCOM (`xpcom`), a plugin
 * (`flash`, `silverlight`, `java`), or the text shown for the user to copy (`prompt`).
 */
export declare type ClipboardMethod = 'native' | 'async' | 'exec' | 'legacy' | 'xpcom' | 'flash' | 'silverlight' | 'java' | 'prompt';

/**
 * Why nothing worked: `no-data` (nothing to write), `unsupported` (no way to reach the clipboard here), `not-allowed`
 * (every way tried was refused: no user gesture, a permission denied), `failed` (any other failure).
 */
export declare type ClipboardErrorCode = 'no-data' | 'unsupported' | 'not-allowed' | 'failed';

export declare type ClipboardAction = 'copy' | 'paste';

export declare interface ClipboardAttempt {
    readonly method: ClipboardMethod;
    readonly error: string;
}

export declare interface ClipboardError extends Error {
    readonly code: ClipboardErrorCode;
    /** Every way tried, in order, with what it failed with. */
    readonly attempted: ClipboardAttempt[];
}

export declare interface WriteResult {
    readonly method: ClipboardMethod;
    /** What was written; an image the way taken cannot carry is left out. */
    readonly formats: ClipboardFormat[];
}

export declare interface ReadResult {
    readonly method: ClipboardMethod;
    readonly formats: ClipboardFormat[];
    readonly text: string | null;
    readonly html: string | null;
    readonly image: Blob | null;
}

export declare interface ClipboardSupport {
    /** The ways a write can take here now, in the order they are tried; a plugin's only once it can load. */
    readonly write: ClipboardMethod[];
    readonly read: ClipboardMethod[];
}

export declare interface BindOptions {
    /** `copy` (the default) or `paste`. */
    action?: ClipboardAction;
    /** What a copy writes, or a function answering it at the click (synchronously: a plugin asks for it inside the click). */
    data?: ClipboardInput | ((target: HTMLElement) => ClipboardInput);

    onCopy?(result: WriteResult): void;

    onPaste?(result: ReadResult): void;

    onError?(error: ClipboardError): void;
}

export declare type ReleaseBinding = () => void;

interface Step<T> {
    readonly method: ClipboardMethod;

    run(): T | PromiseLike<T>;
}

/**
 * Copies to and reads from the system clipboard in every browser since IE 9, with plain text, HTML and images,
 * and reads copy, cut and paste events the same way everywhere.
 *
 * @remarks
 * Each write and read tries every way the browser has, in order, and stops at the first that works: an app
 * shell's clipboard (Capacitor, Cordova, Electron, NW.js), `navigator.clipboard`, the copy or paste command,
 * IE's `window.clipboardData`, old Firefox's XPCOM, then the plugins (Flash, Silverlight, a signed Java applet)
 * and, when turned on, a prompt showing the text. The browser's own ways run synchronously inside the call, so a
 * call made in a click handler keeps the user's gesture.
 *
 * @example
 * ```ts
 * button.addEventListener('click', function () {
 *   ClipboardKit.write({text: 'Hello', html: '<b>Hello</b>'}).then(function (result) {
 *     console.log('copied by', result.method);
 *   });
 * });
 * ```
 */
export interface ClipboardKitInstance {
    /** The installed package version. */
    readonly version: string;

    /** The ways a write and a read can take here now, in the order they are tried. */
    get supported(): ClipboardSupport;

    /** How the plugins may be used; change it with {@link ClipboardKitInstance.configure}. */
    get config(): Readonly<ClipboardConfig>;

    /**
     * Writes text, HTML and an image (each optional; a string is text) to the clipboard.
     *
     * @returns A promise of how it was written; rejected with a {@link ClipboardError}. Where the engine has no
     * `Promise`, a thenable with `then`, `catch` and `finally`.
     *
     * @remarks
     * Call it in a user's click or key handler: every way but the plugins and the app shells needs that gesture.
     * HTML with no text is given its text. HTML put in the page for the copy command is parsed where nothing runs
     * and stripped of scripts, handlers and frames first.
     */
    write(data: ClipboardInput): Promise<WriteResult>;

    /**
     * Reads the clipboard: text, HTML and an image, each null where it holds none or the way taken cannot read it.
     *
     * @remarks
     * Browsers ask the user first or allow it only in a user's gesture; IE asks too. Flash cannot read, and
     * Silverlight only by a click on it, through {@link ClipboardKitInstance.bind}.
     */
    read(): Promise<ReadResult>;

    /** Reads the clipboard's plain text, asking for no other kind (one permission, where a browser asks). */
    readText(): Promise<string>;

    /**
     * Makes an element copy or paste when clicked: by its own click where the browser can, else by a transparent
     * Flash or Silverlight movie laid over it while the pointer is on it.
     *
     * @returns The release, which also takes any plugin off the element.
     *
     * @remarks
     * While a plugin is over the element, it gets the classes `clipboard-kit-hover` and `clipboard-kit-active` for
     * the hover and pressed styles the plugin would otherwise take from it.
     */
    bind(target: HTMLElement, options?: BindOptions): ReleaseBinding;

    /**
     * Listens for copy, cut or paste on the document or an element, and hands each over read the same way:
     * text, HTML and an image of a paste, and `setData` to change what a copy or cut copies.
     *
     * @returns The release.
     */
    subscribe(type: ClipboardEventType, callback: ClipboardEventCallback, options?: SubscribeOptions): () => void;

    /**
     * Sets how the plugins may be used; returns the whole configuration.
     *
     * @remarks
     * The plugins are loaded from beside the kit's own script, or, for a module bundled into an app or the kit taken
     * from an npm CDN, this version's copy on jsDelivr (Flash, Silverlight) and unpkg (Java).
     */
    configure(options: Partial<ClipboardConfig>): Readonly<ClipboardConfig>;

    /**
     * Loads now the plugins this browser will need (they take a moment to start), so the first click finds them ready.
     *
     * @returns A promise of the plugins that loaded.
     */
    prepare(): Promise<Array<Extract<ClipboardMethod, PluginKind>>>;

    /** Selects an element's content as the user would (a field's text, on iOS too) and returns the selected text. */
    select(target: Element): string;
}

const GLOBAL: GlobalLike = getGlobal();
const NOOP: () => void = function (): void {
};

function message(error: unknown): string {
    if (error === null || typeof error === 'undefined') return 'unknown error';
    if (typeof error === 'string') return error;

    const value: { name?: string; message?: string } = error as { name?: string; message?: string };

    return (value.name && value.name !== 'Error' ? value.name + ': ' : '') + (value.message || String(error));
}

function isRefusal(text: string): boolean {
    return /NotAllowedError|SecurityError|SecurityException|denied|refused|not allowed|permission/i.test(text);
}

function createError(code: ClipboardErrorCode, text: string, attempted: ClipboardAttempt[]): ClipboardError {
    const error: ClipboardError = new Error(text) as ClipboardError;
    const holder: Record<string, unknown> = error as unknown as Record<string, unknown>;

    holder['code'] = code;
    holder['attempted'] = attempted;

    return error;
}

function failure(action: string, attempted: ClipboardAttempt[]): ClipboardError {
    if (attempted.length === 0) return createError('unsupported', 'No way to ' + action + ' the clipboard is available here.', attempted);

    let refused: boolean = true;
    const lines: string[] = [];

    for (let i: number = 0; i < attempted.length; i++) {
        lines.push(attempted[i].method + ': ' + attempted[i].error);

        if (!isRefusal(attempted[i].error)) refused = false;
    }

    return createError(refused ? 'not-allowed' : 'failed', 'Could not ' + action + ' the clipboard (' + lines.join('; ') + ').', attempted);
}

/** Runs the steps in order, each after the last failed: those that answer at once run inside the caller's call. */
function runSteps<T>(steps: Array<Step<T>>, action: string): Promise<{ method: ClipboardMethod; value: T }> {
    return createTask<{ method: ClipboardMethod; value: T }>(function (resolve: (value: { method: ClipboardMethod; value: T }) => void, reject: (reason: unknown) => void): void {
        const attempted: ClipboardAttempt[] = [];

        function next(index: number): void {
            for (let i: number = index; i < steps.length; i++) {
                let outcome: T | PromiseLike<T>;

                try {
                    outcome = steps[i].run();
                } catch (error: unknown) {
                    attempted.push({method: steps[i].method, error: message(error)});
                    continue;
                }

                if (outcome !== null && typeof outcome === 'object' && typeof (outcome as PromiseLike<T>).then === 'function') {
                    const method: ClipboardMethod = steps[i].method;

                    (outcome as PromiseLike<T>).then(function (value: T): void {
                        resolve({method: method, value: value});
                    }, function (error: unknown): void {
                        attempted.push({method: method, error: message(error)});
                        next(i + 1);
                    });

                    return;
                }

                resolve({method: steps[i].method, value: outcome as T});

                return;
            }

            reject(failure(action, attempted));
        }

        next(0);
    });
}

function showPrompt(text: string): ClipboardFormat[] {
    if (typeof GLOBAL.prompt !== 'function') throw new Error('window.prompt is not available');

    GLOBAL.prompt(typeof config.prompt === 'string' ? config.prompt : 'Copy to clipboard: Ctrl+C (\u2318C), Enter', text);

    return ['text'];
}

function writeSteps(data: NormalizedData): Array<Step<ClipboardFormat[]>> {
    const steps: Array<Step<ClipboardFormat[]>> = [];
    const hasText: boolean = data.text !== null || data.html !== null;
    const plainText: boolean = data.text !== null && data.html === null;
    // Without ClipboardItem (Firefox before 127) the asynchronous clipboard writes text alone: the copy command, which keeps HTML, goes first.
    const asyncWhole: boolean = canAsyncWrite() && asyncCarries(data);

    if (nativeBridge() !== null) steps.push({method: 'native', run: function (): ClipboardFormat[] | Promise<ClipboardFormat[]> {
            return nativeWrite(data);
        }});

    if (asyncWhole) steps.push({method: 'async', run: function (): Promise<ClipboardFormat[]> {
            return asyncWrite(data, false);
        }});

    // IE writes plain text directly; HTML goes through the copy command, which copies it rendered.
    if (plainText && canLegacyData()) steps.push({method: 'legacy', run: function (): ClipboardFormat[] {
            return legacyWrite(data);
        }});

    if (hasText && canExecCopy()) steps.push({method: 'exec', run: function (): ClipboardFormat[] {
            return execWrite(data);
        }});

    if (!plainText && data.text !== null && canLegacyData()) steps.push({method: 'legacy', run: function (): ClipboardFormat[] {
            return legacyWrite(data);
        }});

    if (hasText && canXpcom()) steps.push({method: 'xpcom', run: function (): ClipboardFormat[] {
            return xpcomWrite(data);
        }});

    if (!asyncWhole && data.text !== null && canAsyncWrite()) steps.push({method: 'async', run: function (): Promise<ClipboardFormat[]> {
            return asyncWrite(data, true);
        }});

    if (data.text !== null && canFlash()) steps.push({method: 'flash', run: function (): ClipboardFormat[] {
            if (!flashWriteText(data.text!)) throw new Error('Flash writes without a click only in Flash Player 9, once loaded');

            return ['text'];
        }});

    if (canJava()) steps.push({method: 'java', run: function (): Promise<ClipboardFormat[]> {
            return javaWrite(data);
        }});

    if (config.prompt !== false && data.text !== null) steps.push({method: 'prompt', run: function (): ClipboardFormat[] {
            return showPrompt(data.text!);
        }});

    return steps;
}

function readSteps(textOnly: boolean): Array<Step<NormalizedData>> {
    const steps: Array<Step<NormalizedData>> = [];

    if (nativeBridge() !== null) steps.push({method: 'native', run: nativeRead});

    if (canAsyncRead()) steps.push({method: 'async', run: function (): Promise<NormalizedData> {
            if (!textOnly) return asyncRead();

            const clipboard: { readText?(): Promise<string> } = GLOBAL.navigator!.clipboard;

            if (typeof clipboard.readText !== 'function') return asyncRead();

            return clipboard.readText().then(function (text: string): NormalizedData {
                return {text: text, html: null, image: null};
            });
        }});

    if (canExecPaste()) steps.push({method: 'exec', run: execRead});
    if (canLegacyData()) steps.push({method: 'legacy', run: legacyRead});
    if (canXpcom()) steps.push({method: 'xpcom', run: xpcomRead});
    if (canJava()) steps.push({method: 'java', run: javaRead});

    return steps;
}

function readResult(method: ClipboardMethod, data: NormalizedData): ReadResult {
    return {method: method, formats: formatsOf(data), text: data.text, html: data.html, image: data.image};
}

function write(input: ClipboardInput): Promise<WriteResult> {
    const data: NormalizedData = normalize(input);

    if (isEmpty(data)) return rejectedTask(createError('no-data', 'Nothing to write: give text, HTML or an image.', []));

    return runSteps(writeSteps(data), 'write to').then(function (done: { method: ClipboardMethod; value: ClipboardFormat[] }): WriteResult {
        return {method: done.method, formats: done.value};
    });
}

function read(): Promise<ReadResult> {
    return runSteps(readSteps(false), 'read').then(function (done: { method: ClipboardMethod; value: NormalizedData }): ReadResult {
        return readResult(done.method, done.value);
    });
}

/** Whether the browser's own ways reach the clipboard here, so a click on the element itself is enough. */
function clickIsEnough(action: ClipboardAction): boolean {
    if (nativeBridge() !== null) return true;
    if (action === 'copy') return canAsyncWrite() || canExecCopy() || canLegacyData();

    return canAsyncRead() || canExecPaste() || canLegacyData();
}

function bind(target: HTMLElement, options?: BindOptions): ReleaseBinding {
    if (target === null || typeof target !== 'object' || typeof target.nodeType !== 'number') return NOOP;

    const settings: BindOptions = options || {};
    const action: ClipboardAction = settings.action === 'paste' ? 'paste' : 'copy';
    const plugin: OverlayKind | null = clickIsEnough(action) ? null : overlayFor(action);
    let pending: NormalizedData | null = null;

    function dataNow(): NormalizedData {
        const source: BindOptions['data'] = settings.data;

        return normalize(typeof source === 'function' ? source(target) : typeof source === 'undefined' ? '' : source);
    }

    function copied(result: WriteResult): void {
        if (typeof settings.onCopy === 'function') settings.onCopy(result);
    }

    function pasted(result: ReadResult): void {
        if (typeof settings.onPaste === 'function') settings.onPaste(result);
    }

    function failed(error: unknown): void {
        if (typeof settings.onError === 'function') settings.onError(error as ClipboardError);
    }

    const client: OverlayClient = {
        element: target,
        click(): string {
            if (action === 'paste') return 'paste';

            pending = dataNow();

            if (pending.text === null) {
                failed(createError(isEmpty(pending) ? 'no-data' : 'unsupported', isEmpty(pending) ? 'Nothing to write.' : 'A plugin writes text and HTML only.', []));

                return 'ignore';
            }

            return 'copy';
        },
        text(): string | null {
            return pending !== null ? pending.text : null;
        },
        html(): string | null {
            return pending !== null ? pending.html : null;
        },
        copied(kind: PluginKind, ok: boolean, error: string): void {
            const html: boolean = pending !== null && pending.html !== null;

            pending = null;

            if (!ok) return failed(failure('write to', [{method: kind, error: error || 'failed'}]));

            const instance: PluginInstance | null = overlayInstance(kind as OverlayKind);
            const formats: ClipboardFormat[] = html && instance !== null && instance.formats.indexOf('html') >= 0 ? ['text', 'html'] : ['text'];

            copied({method: kind, formats: formats});
        },
        pasted(kind: PluginKind, ok: boolean, text: string | null, error: string): void {
            if (!ok) return failed(failure('read', [{method: kind, error: error || 'failed'}]));

            pasted(readResult(kind, {text: text, html: null, image: null}));
        },
    };

    const releases: Array<() => void> = [];

    releases.push(EventKit.add(target, 'click', function (): void {
        if (action === 'paste') {
            read().then(pasted, failed);

            return;
        }

        write(dataNow()).then(copied, failed);
    }));

    if (plugin !== null) {
        // Loaded now, so the movie is ready when the pointer arrives; until it is, the element's own click is used.
        const instance: PluginInstance | null = overlayInstance(plugin);

        if (instance !== null) {
            releases.push(EventKit.add(target, 'mouseover', function (): void {
                if (instance.ready) activate(instance, client);
            }));
        }
    }

    let released: boolean = false;

    return function (): void {
        if (released) return;

        released = true;
        forget(client);

        for (let i: number = 0; i < releases.length; i++) releases[i]();
    };
}

function prepare(): Promise<Array<Extract<ClipboardMethod, PluginKind>>> {
    const ready: Array<Extract<ClipboardMethod, PluginKind>> = [];
    const waits: Array<PromiseLike<void>> = [];

    function wait(kind: OverlayKind): void {
        const instance: PluginInstance | null = overlayInstance(kind);

        if (instance === null) return;

        waits.push(whenPluginReady(instance, config.timeout).then(function (loaded: boolean): void {
            if (loaded) ready.push(kind);
        }));
    }

    if (!clickIsEnough('copy') && canFlash()) wait('flash');
    if ((!clickIsEnough('copy') && !canFlash() || !clickIsEnough('paste')) && canSilverlight()) wait('silverlight');

    if (canJava() && !(clickIsEnough('copy') && clickIsEnough('paste'))) {
        waits.push(prepareJava().then(function (loaded: boolean): void {
            if (loaded) ready.push('java');
        }));
    }

    return createTask<Array<Extract<ClipboardMethod, PluginKind>>>(function (resolve: (value: Array<Extract<ClipboardMethod, PluginKind>>) => void): void {
        let left: number = waits.length;

        if (left === 0) return resolve(ready);

        for (let i: number = 0; i < waits.length; i++) {
            waits[i].then(function (): void {
                if (--left === 0) resolve(ready);
            });
        }
    });
}

function methodsOf<T>(steps: Array<Step<T>>): ClipboardMethod[] {
    const methods: ClipboardMethod[] = [];

    for (let i: number = 0; i < steps.length; i++) {
        if (methods.indexOf(steps[i].method) < 0) methods.push(steps[i].method);
    }

    return methods;
}

const ClipboardKit: ClipboardKitInstance = {
    version: packageJSON.version,

    get supported(): ClipboardSupport {
        const write: ClipboardMethod[] = methodsOf(writeSteps({text: '', html: '', image: null}));
        const read: ClipboardMethod[] = methodsOf(readSteps(false));

        // A plugin laid over a bound element is a way too, where the element's own click is not enough.
        if (!clickIsEnough('copy')) {
            const plugin: OverlayKind | null = overlayFor('copy');

            if (plugin !== null && write.indexOf(plugin) < 0) write.push(plugin);
        }

        if (!clickIsEnough('paste') && overlayFor('paste') !== null && read.indexOf('silverlight') < 0) read.push('silverlight');

        return {write: write, read: read};
    },

    get config(): Readonly<ClipboardConfig> {
        return config;
    },

    write: write,

    read: read,

    readText(): Promise<string> {
        return runSteps(readSteps(true), 'read').then(function (done: { method: ClipboardMethod; value: NormalizedData }): string {
            return done.value.text !== null ? done.value.text : '';
        });
    },

    bind: bind,

    subscribe: subscribe,

    configure(options: Partial<ClipboardConfig>): Readonly<ClipboardConfig> {
        return configure(options);
    },

    prepare: prepare,

    select(target: Element): string {
        if (getDocument() === null || target === null || typeof target !== 'object') return '';

        selectContents(target);

        return selectedText();
    },
};

if (typeof Object.freeze === 'function') Object.freeze(ClipboardKit);

export default ClipboardKit;
