import EventKit from 'web-event-kit';
import PlatformKit from 'web-platform-kit';
import {ClipboardFormat, ClipboardInput, NormalizedData, normalize} from "./data";
import {detach, getDocument, hiddenHolder, saveSelection, SavedSelection, selectedText} from "./dom";
import {DocumentLike, getGlobal, GlobalLike, LegacyClipboardData} from "./get-global";

export type ClipboardEventType = 'copy' | 'cut' | 'paste';

/** One copy, cut or paste, read the same way in every engine. */
export interface ClipboardEventInfo {
    /** `copy`, `cut` or `paste`. */
    readonly type: ClipboardEventType;
    /** The engine's own event: the `paste` keydown where a paste was caught by keyboard (`catchPaste`). */
    readonly event: Event;
    /** Where it happened. */
    readonly target: EventTarget | null;
    /** The kinds of data a paste carries, as far as the engine tells. */
    readonly formats: ClipboardFormat[];

    /** The pasted plain text, or null. */
    getText(): string | null;

    /** The pasted HTML, or null where the engine gives none (IE, Firefox before 22). */
    getHtml(): string | null;

    /** The pasted image, or null. */
    getImage(): Blob | null;

    /** On copy or cut: what is copied in place of the selection. Text alone in IE. Answers whether the engine took it. */
    setData(data: ClipboardInput): boolean;

    /** On copy or cut: the text the user selected. */
    selectedText(): string;

    /** Stops the engine's own copy, cut or paste. */
    preventDefault(): void;
}

export interface SubscribeOptions {
    /** The element listened on; defaults to the document. */
    target?: EventTarget;
    /**
     * Firefox before 22 and Presto Opera give a paste no data: with this, a paste shortcut in the target is caught
     * into a hidden field, read, and then put where it was going unless the callback prevented it.
     */
    catchPaste?: boolean;
}

export type ClipboardEventCallback = (info: ClipboardEventInfo) => void;

interface ClipboardEventLike extends Event {
    clipboardData?: DataTransfer | null;
}

const GLOBAL: GlobalLike = getGlobal();
// The hidden element a caught paste is going into, whose own paste event is not the page's.
let catcherShown: HTMLElement | null = null;

function legacyData(): LegacyClipboardData | null {
    return typeof GLOBAL.clipboardData === 'undefined' || GLOBAL.clipboardData === null ? null : GLOBAL.clipboardData;
}

function cancel(event: Event): void {
    if (typeof event.preventDefault === 'function') event.preventDefault();
    else (event as Event & { returnValue: boolean }).returnValue = false;
}

function eventTarget(event: Event): EventTarget | null {
    return event.target || (event as Event & { srcElement?: EventTarget }).srcElement || null;
}

function pastedImage(data: DataTransfer): Blob | null {
    const items: DataTransferItemList | undefined = data.items;

    if (typeof items !== 'undefined' && items !== null) {
        for (let i: number = 0; i < items.length; i++) {
            if (items[i].kind === 'file' && /^image\//.test(items[i].type)) {
                const file: File | null = items[i].getAsFile();

                if (file !== null) return file;
            }
        }
    }

    if (data.files && data.files.length > 0 && /^image\//.test(data.files[0].type)) return data.files[0];

    return null;
}

function infoFor(type: ClipboardEventType, event: Event, caught: NormalizedData | null): ClipboardEventInfo {
    const data: DataTransfer | null = caught === null && (event as ClipboardEventLike).clipboardData ? (event as ClipboardEventLike).clipboardData! : null;
    const legacy: LegacyClipboardData | null = caught === null && data === null ? legacyData() : null;
    const formats: ClipboardFormat[] = [];

    if (caught !== null) {
        if (caught.text !== null) formats.push('text');
        if (caught.html !== null) formats.push('html');
    } else if (data !== null && data.types) {
        for (let i: number = 0; i < data.types.length; i++) {
            const kind: string = data.types[i];

            if ((kind === 'text/plain' || kind === 'Text') && formats.indexOf('text') < 0) formats.push('text');
            else if (kind === 'text/html' && formats.indexOf('html') < 0) formats.push('html');
            else if ((kind === 'Files' || /^image\//.test(kind)) && formats.indexOf('image') < 0 && pastedImage(data) !== null) formats.push('image');
        }
    } else if (legacy !== null && type === 'paste') {
        formats.push('text');
    }

    function read(format: string): string | null {
        if (data !== null) {
            try {
                const value: string = data.getData(format);

                return value === '' && formats.indexOf(format === 'text/html' ? 'html' : 'text') < 0 ? null : value;
            } catch (_: unknown) {
                return null;
            }
        }

        if (legacy !== null && format === 'text/plain') {
            const value: string | null = legacy.getData('Text');

            return typeof value === 'string' ? value : null;
        }

        return null;
    }

    return {
        type: type,
        event: event,
        target: eventTarget(event),
        formats: formats,
        getText(): string | null {
            return caught !== null ? caught.text : read('text/plain');
        },
        getHtml(): string | null {
            return caught !== null ? caught.html : read('text/html');
        },
        getImage(): Blob | null {
            return data !== null ? pastedImage(data) : null;
        },
        setData(input: ClipboardInput): boolean {
            if (type === 'paste') return false;

            const value: NormalizedData = normalize(input);

            if (data !== null && typeof data.setData === 'function') {
                try {
                    if (typeof data.clearData === 'function') data.clearData();
                    if (value.text !== null) data.setData('text/plain', value.text);
                    if (value.html !== null) data.setData('text/html', value.html);

                    cancel(event);

                    return true;
                } catch (_: unknown) {
                    return false;
                }
            }

            const clipboard: LegacyClipboardData | null = legacyData();

            if (clipboard !== null && value.text !== null && clipboard.setData('Text', value.text)) {
                cancel(event);

                return true;
            }

            return false;
        },
        selectedText(): string {
            return selectedText();
        },
        preventDefault(): void {
            cancel(event);
        },
    };
}

/** Engines whose paste event carries no data at all: Firefox before 22 and Opera on Presto. */
function pasteHasNoData(): boolean {
    if (PlatformKit.engine.name === 'presto') return true;

    return PlatformKit.browser.name === 'firefox' && PlatformKit.compareVersion(PlatformKit.browser.version, '22') < 0;
}

function isPasteShortcut(event: KeyboardEvent): boolean {
    const key: number = event.keyCode || event.which;

    return ((event.ctrlKey || event.metaKey) && !event.altKey && key === 86) || (event.shiftKey && key === 45);
}

function isTextField(element: unknown): element is HTMLInputElement | HTMLTextAreaElement {
    return element !== null && typeof element === 'object' && /^(INPUT|TEXTAREA)$/i.test((element as Element).nodeName || '');
}

/** Puts caught text where the paste was going: a field's selection, or an editable element's by the insert commands. */
function insert(target: EventTarget | null, data: NormalizedData, document: DocumentLike): void {
    if (isTextField(target)) {
        const field: HTMLInputElement | HTMLTextAreaElement = target;
        const start: number = field.selectionStart || 0;
        const end: number = field.selectionEnd || 0;
        const text: string = data.text !== null ? data.text : '';

        field.value = field.value.substring(0, start) + text + field.value.substring(end);
        field.setSelectionRange(start + text.length, start + text.length);

        if (typeof document.createEvent === 'function') {
            const input: Event = document.createEvent('HTMLEvents');

            input.initEvent('input', true, false);
            field.dispatchEvent(input);
        }

        return;
    }

    try {
        if (data.html !== null && document.execCommand('insertHTML', false, data.html)) return;
        if (data.text !== null) document.execCommand('insertText', false, data.text);
    } catch (_: unknown) {
        // Not editable.
    }
}

/** Catches a paste shortcut into a hidden editable element, then hands its content on after the engine pasted. */
function catchPaste(event: KeyboardEvent, deliver: (event: Event, caught: NormalizedData) => boolean): void {
    const document: DocumentLike | null = getDocument();

    if (document === null || document.body === null || typeof GLOBAL.setTimeout !== 'function') return;

    const original: EventTarget | null = eventTarget(event);
    const saved: SavedSelection = saveSelection(document);
    const catcher: HTMLElement = hiddenHolder(document, 'div');

    catcher.setAttribute('contenteditable', 'true');
    document.body.appendChild(catcher);
    catcherShown = catcher;
    catcher.focus();

    GLOBAL.setTimeout(function (): void {
        const caught: NormalizedData = {text: catcher.innerText || catcher.textContent || '', html: catcher.innerHTML || null, image: null};

        if (catcherShown === catcher) catcherShown = null;

        detach(catcher);
        saved.restore();

        if (deliver(event, caught)) insert(original, caught, document);
    }, 0);
}

/** Listens for copy, cut or paste and hands each one over read the same way; returns the release. */
export function subscribe(type: ClipboardEventType, callback: ClipboardEventCallback, options?: SubscribeOptions): () => void {
    const document: DocumentLike | null = getDocument();
    const target: EventTarget | null = options && options.target ? options.target : document;

    if (target === null || typeof callback !== 'function') return function (): void {
    };

    const releases: Array<() => void> = [];
    const catching: boolean = type === 'paste' && !!(options && options.catchPaste) && pasteHasNoData();

    releases.push(EventKit.add(target, type, function (event: Event): void {
        const from: EventTarget | null = eventTarget(event);

        // A paste the keyboard catcher took over is handed on once caught, not here.
        if (catcherShown !== null && (from === catcherShown || (from !== null && catcherShown.contains(from as Node)))) return;

        callback(infoFor(type, event, null));
    }));

    if (catching) {
        releases.push(EventKit.add(target, 'keydown', function (event: Event): void {
            if (!isPasteShortcut(event as KeyboardEvent)) return;

            catchPaste(event as KeyboardEvent, function (keydown: Event, caught: NormalizedData): boolean {
                let prevented: boolean = false;
                const info: ClipboardEventInfo = infoFor('paste', keydown, caught);

                callback({
                    type: info.type,
                    event: info.event,
                    target: info.target,
                    formats: info.formats,
                    getText: info.getText,
                    getHtml: info.getHtml,
                    getImage: info.getImage,
                    setData: info.setData,
                    selectedText: info.selectedText,
                    preventDefault(): void {
                        prevented = true;
                    },
                });

                return !prevented;
            });
        }));
    }

    let released: boolean = false;

    return function (): void {
        if (released) return;

        released = true;

        for (let i: number = 0; i < releases.length; i++) releases[i]();
    };
}
