import {DocumentLike, getGlobal, GlobalLike} from "./get-global";
import {createTask} from "./task";

/** A kind of data on the clipboard. */
export type ClipboardFormat = 'text' | 'html' | 'image';

/** What to write: plain text, HTML and an image, each optional. HTML without text is given a text of its own. */
export interface ClipboardData {
    text?: string | null;
    html?: string | null;
    image?: Blob | null;
}

/** A string is plain text. */
export type ClipboardInput = string | ClipboardData;

export interface NormalizedData {
    text: string | null;
    html: string | null;
    image: Blob | null;
}

const GLOBAL: GlobalLike = getGlobal();
// Elements and attributes that would run, load or navigate when HTML to be copied is put in the page.
const UNSAFE_ELEMENTS: string = 'script,style,iframe,frame,frameset,object,embed,applet,link,meta,base,form,input,button,textarea,select,video,audio,source,track';
const UNSAFE_URL: RegExp = /^\s*(javascript|vbscript|data):/i;
const BLOCKS: RegExp = /^(ADDRESS|ARTICLE|ASIDE|BLOCKQUOTE|DD|DIV|DL|DT|FIELDSET|FIGCAPTION|FIGURE|FOOTER|FORM|H[1-6]|HEADER|HR|LI|MAIN|NAV|OL|P|PRE|SECTION|TABLE|TBODY|THEAD|TFOOT|TR|UL)$/;

export function isBlob(value: unknown): value is Blob {
    if (value === null || typeof value !== 'object') return false;
    if (typeof GLOBAL.Blob === 'function' && value instanceof GLOBAL.Blob) return true;

    return typeof (value as Blob).size === 'number' && typeof (value as Blob).type === 'string' && typeof (value as Blob).slice === 'function';
}

export function normalize(input: ClipboardInput | null | undefined): NormalizedData {
    if (typeof input === 'string') return {text: input, html: null, image: null};
    if (input === null || typeof input !== 'object') return {text: null, html: null, image: null};

    const html: string | null = typeof input.html === 'string' ? input.html : null;
    let text: string | null = typeof input.text === 'string' ? input.text : null;

    if (text === null && html !== null) text = htmlToText(html);

    return {text: text, html: html, image: isBlob(input.image) ? input.image : null};
}

export function formatsOf(data: NormalizedData): ClipboardFormat[] {
    const formats: ClipboardFormat[] = [];

    if (data.text !== null) formats.push('text');
    if (data.html !== null) formats.push('html');
    if (data.image !== null) formats.push('image');

    return formats;
}

export function isEmpty(data: NormalizedData): boolean {
    return data.text === null && data.html === null && data.image === null;
}

/** A document whose content runs nothing and loads nothing: IE 9+ and every engine since. */
function inertDocument(): Document | null {
    const document: DocumentLike | undefined = GLOBAL.document;

    if (typeof document === 'undefined' || document === null) return null;

    try {
        if (document.implementation && typeof document.implementation.createHTMLDocument === 'function') return document.implementation.createHTMLDocument('');
    } catch (_: unknown) {
        return null;
    }

    return null;
}

function scrub(root: Element): void {
    const unsafe: NodeListOf<Element> = root.querySelectorAll(UNSAFE_ELEMENTS);

    for (let i: number = unsafe.length - 1; i >= 0; i--) {
        if (unsafe[i].parentNode !== null) unsafe[i].parentNode!.removeChild(unsafe[i]);
    }

    const all: NodeListOf<Element> = root.getElementsByTagName('*') as unknown as NodeListOf<Element>;

    for (let i: number = 0; i < all.length; i++) {
        const attributes: NamedNodeMap = all[i].attributes;

        for (let j: number = attributes.length - 1; j >= 0; j--) {
            const name: string = attributes[j].name.toLowerCase();

            if (name.indexOf('on') === 0 || name === 'srcset' || ((name === 'href' || name === 'src' || name === 'action' || name === 'xlink:href') && UNSAFE_URL.test(attributes[j].value))) {
                all[i].removeAttribute(attributes[j].name);
            }
        }
    }
}

/** The HTML as nodes of the live document, after it was parsed where nothing runs and stripped of what would. */
export function safeFragment(html: string, target: Document): DocumentFragment {
    const fragment: DocumentFragment = target.createDocumentFragment();
    const inert: Document | null = inertDocument();

    if (inert === null || inert.body === null) {
        fragment.appendChild(target.createTextNode(htmlToText(html)));

        return fragment;
    }

    inert.body.innerHTML = html;
    scrub(inert.body);

    while (inert.body.firstChild !== null) {
        const node: Node = inert.body.firstChild;

        inert.body.removeChild(node);
        fragment.appendChild(typeof target.importNode === 'function' ? target.importNode(node, true) : node);
    }

    return fragment;
}

// A run of text, or how many line breaks must stand there (innerText's "required line break count").
type TextItem = string | number;

function appendText(node: Node, out: TextItem[], preformatted: boolean): void {
    if (node.nodeType === 3) {
        const value: string = (node as Text).data;

        out.push(preformatted ? value : value.replace(/[\t\n\r ]+/g, ' '));

        return;
    }

    if (node.nodeType !== 1) return;

    const name: string = (node as Element).nodeName.toUpperCase();

    if (name === 'BR') {
        out.push('\n');

        return;
    }

    if (name === 'SCRIPT' || name === 'STYLE' || name === 'TEMPLATE' || name === 'NOSCRIPT') return;

    // A paragraph stands a blank line apart, any other block on lines of its own, as innerText reads them.
    const breaks: number = name === 'P' ? 2 : BLOCKS.test(name) ? 1 : 0;

    if (breaks > 0) out.push(breaks);

    for (let child: Node | null = node.firstChild; child !== null; child = child.nextSibling) appendText(child, out, preformatted || name === 'PRE' || name === 'TEXTAREA');

    if ((name === 'TD' || name === 'TH') && (node as Element).nextSibling !== null) out.push('\t');
    else if (breaks > 0) out.push(breaks);
}

/** The text HTML reads as (innerText's rules, without layout): nothing in it is run or loaded to find it. */
export function htmlToText(html: string): string {
    const inert: Document | null = inertDocument();

    if (inert === null || inert.body === null) {
        return html.replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    }

    inert.body.innerHTML = html;

    const items: TextItem[] = [];
    const text: string[] = [];
    let pending: number = 0;

    appendText(inert.body, items, false);

    for (let i: number = 0; i < items.length; i++) {
        const item: TextItem = items[i];

        if (typeof item === 'number') {
            pending = Math.max(pending, item);
            continue;
        }

        // Spaces at a line's start are not shown (a newline between two blocks in the markup).
        if (item === '' || (/^ +$/.test(item) && (pending > 0 || text.length === 0 || /\n$/.test(text[text.length - 1])))) continue;

        // Breaks before the first text and after the last are dropped; between texts the most asked for stands.
        if (pending > 0 && text.length > 0) text.push(pending === 2 ? '\n\n' : '\n');

        pending = 0;
        text.push(item);
    }

    return text.join('').replace(/ *\n */g, '\n').replace(/^ +| +$/g, '');
}

export function blobToBase64(blob: Blob): Promise<string> {
    return createTask<string>(function (resolve: (value: string) => void, reject: (reason: unknown) => void): void {
        if (typeof GLOBAL.FileReader !== 'function') return reject(new Error('FileReader is not available'));

        const reader: FileReader = new GLOBAL.FileReader();

        reader.onload = function (): void {
            const url: string = String(reader.result);

            resolve(url.substring(url.indexOf(',') + 1));
        };
        reader.onerror = function (): void {
            reject(reader.error);
        };
        reader.readAsDataURL(blob);
    });
}

export function blobToText(blob: Blob): Promise<string> {
    if (typeof blob.text === 'function') return blob.text();

    return createTask<string>(function (resolve: (value: string) => void, reject: (reason: unknown) => void): void {
        if (typeof GLOBAL.FileReader !== 'function') return reject(new Error('FileReader is not available'));

        const reader: FileReader = new GLOBAL.FileReader();

        reader.onload = function (): void {
            resolve(String(reader.result));
        };
        reader.onerror = function (): void {
            reject(reader.error);
        };
        reader.readAsText(blob);
    });
}

export function base64ToBlob(base64: string, type: string): Blob | null {
    if (typeof GLOBAL.Blob !== 'function' || typeof GLOBAL.atob !== 'function') return null;

    try {
        const binary: string = GLOBAL.atob(base64.replace(/^data:[^,]*,/, ''));
        const bytes: Uint8Array = new Uint8Array(binary.length);

        for (let i: number = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

        return new GLOBAL.Blob([bytes], {type: type});
    } catch (_: unknown) {
        return null;
    }
}

export function textBlob(text: string, type: string): Blob | null {
    if (typeof GLOBAL.Blob !== 'function') return null;

    return new GLOBAL.Blob([text], {type: type});
}
