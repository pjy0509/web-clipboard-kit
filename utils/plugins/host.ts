import {detach, getDocument} from "../dom";
import {DocumentLike, getGlobal, GlobalLike} from "../get-global";
import {createTask} from "../task";
import {register} from "./bridge";
import {findPlugin, flashMarkup, javaMarkup, mount, PluginKind, silverlightMarkup} from "./embed";

/** What a plugin under the pointer asks of the page it is laid over. */
export interface OverlayClient {
    readonly element: HTMLElement;

    /** `copy` or `paste`, decided at the click; anything else ignores it. */
    click(kind: PluginKind): string;

    text(): string | null;

    html(): string | null;

    copied(kind: PluginKind, ok: boolean, error: string): void;

    pasted(kind: PluginKind, ok: boolean, text: string | null, error: string): void;
}

export interface PluginInstance {
    readonly kind: PluginKind;
    readonly id: string;
    readonly holder: HTMLElement;
    ready: boolean;
    failed: boolean;
    version: string;
    formats: string[];
    waiting: Array<(ready: boolean) => void>;
    client: OverlayClient | null;
}

const GLOBAL: GlobalLike = getGlobal();
const HOVER: string = 'clipboard-kit-hover';
const ACTIVE: string = 'clipboard-kit-active';
const instances: Partial<Record<PluginKind, PluginInstance>> = {};

function addClass(element: HTMLElement, name: string): void {
    if ((' ' + element.className + ' ').indexOf(' ' + name + ' ') < 0) element.className = (element.className ? element.className + ' ' : '') + name;
}

function removeClass(element: HTMLElement, name: string): void {
    element.className = (' ' + element.className + ' ').replace(' ' + name + ' ', ' ').replace(/^\s+|\s+$/g, '');
}

function settle(instance: PluginInstance, ready: boolean): void {
    instance.ready = ready;
    instance.failed = !ready;

    const waiting: Array<(ready: boolean) => void> = instance.waiting.splice(0, instance.waiting.length);

    for (let i: number = 0; i < waiting.length; i++) waiting[i](ready);
}

function park(holder: HTMLElement): void {
    const style: CSSStyleDeclaration = holder.style;

    // Off screen but laid out: a plugin hidden with display none is unloaded by Firefox and never loaded by others.
    style.left = '-10000px';
    style.top = '0';
    style.width = '1px';
    style.height = '1px';
}

function handle(instance: PluginInstance, event: string, a: unknown, b: unknown, c: unknown): unknown {
    const client: OverlayClient | null = instance.client;

    switch (event) {
        case 'ready':
            instance.version = String(a);
            instance.formats = String(b || 'text').split(',');
            settle(instance, true);

            return null;
        case 'mouseover':
            if (client !== null) addClass(client.element, HOVER);

            return null;
        case 'mouseout':
            if (client !== null) {
                removeClass(client.element, HOVER);
                removeClass(client.element, ACTIVE);
            }

            deactivate(instance.kind);

            return null;
        case 'mousedown':
            if (client !== null) addClass(client.element, ACTIVE);

            return null;
        case 'mouseup':
            if (client !== null) removeClass(client.element, ACTIVE);

            return null;
        case 'click':
            return client !== null ? client.click(instance.kind) : 'ignore';
        case 'text':
            return client !== null ? client.text() : null;
        case 'html':
            return client !== null ? client.html() : null;
        case 'copied':
            if (client !== null) client.copied(instance.kind, a === true || a === 'true', typeof b === 'string' ? b : '');

            return null;
        case 'pasted':
            if (client !== null) client.pasted(instance.kind, a === true || a === 'true', typeof b === 'string' ? b : null, typeof c === 'string' ? c : '');

            return null;
        default:
            return null;
    }
}

// The largest z-index browsers take (a signed 32-bit integer), so the layer stands over every part of the page.
const TOP: number = 2147483647;

/** The page's one instance of a plugin, embedded on first use; a failed one is not embedded again. */
export function ensurePlugin(kind: PluginKind, url: string, domains: string[]): PluginInstance | null {
    const existing: PluginInstance | undefined = instances[kind];

    if (typeof existing !== 'undefined') return existing.failed ? null : existing;

    const document: DocumentLike | null = getDocument();

    if (document === null || document.body === null) return null;

    const holder: HTMLElement = document.createElement('div');
    const style: CSSStyleDeclaration = holder.style;
    let instance: PluginInstance | null = null;
    const registration: { id: string; release(): void } = register('clipboard-kit-' + kind, function (event: string, a?: unknown, b?: unknown, c?: unknown): unknown {
        return instance !== null ? handle(instance, event, a, b, c) : null;
    });

    holder.setAttribute('aria-hidden', 'true');
    holder.className = 'clipboard-kit-' + kind;
    style.position = 'absolute';
    style.zIndex = String(TOP);
    style.overflow = 'hidden';
    style.margin = '0';
    style.padding = '0';
    style.border = '0';
    style.background = 'transparent';
    park(holder);

    instance = {kind: kind, id: registration.id, holder: holder, ready: false, failed: false, version: '', formats: [], waiting: [], client: null};
    instances[kind] = instance;
    document.body.appendChild(holder);
    mount(holder, kind === 'flash' ? flashMarkup(url, registration.id, domains) : kind === 'silverlight' ? silverlightMarkup(url, registration.id) : javaMarkup(url, registration.id));

    return instance;
}

/** Waits until the plugin said it is ready; one that does not within the timeout is taken out for good. */
export function whenPluginReady(instance: PluginInstance, timeout: number): Promise<boolean> {
    return createTask<boolean>(function (resolve: (ready: boolean) => void): void {
        if (instance.ready || instance.failed) return resolve(instance.ready);

        let done: boolean = false;
        const timer: unknown = typeof GLOBAL.setTimeout === 'function' ? GLOBAL.setTimeout(function (): void {
            if (done || instance.ready) return;

            settle(instance, false);
            detach(instance.holder);
        }, timeout) : null;

        instance.waiting.push(function (ready: boolean): void {
            done = true;

            if (timer !== null && typeof GLOBAL.clearTimeout === 'function') GLOBAL.clearTimeout(timer);

            resolve(ready);
        });
    });
}

export function pluginInstance(kind: PluginKind): PluginInstance | null {
    const instance: PluginInstance | undefined = instances[kind];

    return typeof instance === 'undefined' || instance.failed ? null : instance;
}

export function pluginElement(instance: PluginInstance): (HTMLElement & Record<string, unknown>) | null {
    return findPlugin(instance.id);
}

function pageOffset(): { left: number; top: number } {
    const document: DocumentLike | null = getDocument();
    const root: HTMLElement | null = document !== null ? document.documentElement : null;
    const global: GlobalLike & { pageXOffset?: number; pageYOffset?: number } = GLOBAL as GlobalLike & { pageXOffset?: number; pageYOffset?: number };

    return {
        left: typeof global.pageXOffset === 'number' ? global.pageXOffset : root !== null ? root.scrollLeft : 0,
        top: typeof global.pageYOffset === 'number' ? global.pageYOffset : root !== null ? root.scrollTop : 0,
    };
}

/** Lays the plugin over the element, the same size, so the user's next click lands on the plugin. */
export function activate(instance: PluginInstance, client: OverlayClient): void {
    const rect: ClientRect = client.element.getBoundingClientRect();
    const offset: { left: number; top: number } = pageOffset();
    const style: CSSStyleDeclaration = instance.holder.style;

    if (instance.client !== null && instance.client !== client) {
        removeClass(instance.client.element, HOVER);
        removeClass(instance.client.element, ACTIVE);
    }

    instance.client = client;
    style.left = (rect.left + offset.left) + 'px';
    style.top = (rect.top + offset.top) + 'px';
    style.width = Math.max(1, rect.right - rect.left) + 'px';
    style.height = Math.max(1, rect.bottom - rect.top) + 'px';
    addClass(client.element, HOVER);
}

export function deactivate(kind: PluginKind): void {
    const instance: PluginInstance | undefined = instances[kind];

    if (typeof instance === 'undefined') return;

    if (instance.client !== null) {
        removeClass(instance.client.element, HOVER);
        removeClass(instance.client.element, ACTIVE);
    }

    instance.client = null;
    park(instance.holder);
}

/** Lets go of an element that is no longer bound, wherever a plugin is laid over it. */
export function forget(client: OverlayClient): void {
    for (const kind in instances) {
        if (Object.prototype.hasOwnProperty.call(instances, kind) && instances[kind as PluginKind]!.client === client) deactivate(kind as PluginKind);
    }
}
