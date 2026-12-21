import EventKit from 'web-event-kit';
import PlatformKit from 'web-platform-kit';
import {ClipboardFormat, NormalizedData, base64ToBlob, safeFragment} from "../data";
import {detach, getDocument, hiddenHolder, saveSelection, SavedSelection, selectContents} from "../dom";
import {DocumentLike, getGlobal, GlobalLike, LegacyClipboardData} from "../get-global";

interface ClipboardEventLike extends Event {
    clipboardData?: DataTransfer | null;
}

const GLOBAL: GlobalLike = getGlobal();

// The copy command's first versions (MDN's browser-compat-data): before them `queryCommandSupported('copy')` cannot be
// believed, as Firefox before 41 says yes and throws.
const COPY_SINCE: Record<string, string> = {chrome: '42', opera: '29', samsung: '4', firefox: '41', safari: '10'};
// Every iOS browser is Safari's WebKit, which copies from iOS 10.
const IOS_COPY_SINCE: string = '10';

function commandSupported(document: DocumentLike, command: string): boolean {
    if (typeof document.execCommand !== 'function') return false;

    try {
        return typeof document.queryCommandSupported !== 'function' || document.queryCommandSupported(command);
    } catch (_: unknown) {
        // Firefox before 41 throws on commands it does not know.
        return false;
    }
}

export function canExecCopy(): boolean {
    const document: DocumentLike | null = getDocument();

    if (document === null || document.body === null || !commandSupported(document, 'copy')) return false;

    if (PlatformKit.os.name === 'ios') return PlatformKit.compareVersion(PlatformKit.os.version, IOS_COPY_SINCE) >= 0;

    const since: string | undefined = COPY_SINCE[PlatformKit.browser.name];

    return typeof since === 'undefined' || PlatformKit.compareVersion(PlatformKit.browser.version, since) >= 0;
}

function inExtension(): boolean {
    const runtime: { id?: string } | undefined = (GLOBAL as { chrome?: { runtime?: { id?: string } } }).chrome ? (GLOBAL as { chrome: { runtime?: { id?: string } } }).chrome.runtime : undefined;

    return typeof runtime !== 'undefined' && runtime !== null && typeof runtime.id === 'string';
}

/** The paste command reads only in a page with the right to it (an extension's); a web page's is refused, so it is not tried there. */
export function canExecPaste(): boolean {
    const document: DocumentLike | null = getDocument();

    return document !== null && document.body !== null && commandSupported(document, 'paste') && inExtension();
}

function legacyData(): LegacyClipboardData | null {
    return typeof GLOBAL.clipboardData === 'undefined' || GLOBAL.clipboardData === null ? null : GLOBAL.clipboardData;
}

/**
 * Copies by selecting a hidden element and running the copy command. Inside the copy event the data is set
 * directly where the engine allows it; else (IE with HTML) the rendered selection itself is what is copied.
 */
export function execWrite(data: NormalizedData): ClipboardFormat[] {
    const document: DocumentLike | null = getDocument();

    if (document === null || document.body === null) throw new Error('No document');

    const holder: HTMLElement = hiddenHolder(document, 'span');
    const saved: SavedSelection = saveSelection(document);
    let setDirectly: boolean = false;

    if (data.html !== null) holder.appendChild(safeFragment(data.html, document));
    else holder.appendChild(document.createTextNode(data.text !== null ? data.text : ''));

    const release: () => void = EventKit.add(document, 'copy', function (event: Event): void {
        const clipboardData: DataTransfer | null | undefined = (event as ClipboardEventLike).clipboardData;
        const legacy: LegacyClipboardData | null = legacyData();

        // The copy is the kit's own: the page's listeners further down have no part in it.
        event.stopPropagation();

        if (typeof clipboardData !== 'undefined' && clipboardData !== null && typeof clipboardData.setData === 'function') {
            try {
                if (typeof clipboardData.clearData === 'function') clipboardData.clearData();
                if (data.text !== null) clipboardData.setData('text/plain', data.text);
                if (data.html !== null) clipboardData.setData('text/html', data.html);

                event.preventDefault();
                setDirectly = true;
            } catch (_: unknown) {
                // Left to the selection.
            }
        } else if (legacy !== null && data.html === null && data.text !== null) {
            setDirectly = legacy.setData('Text', data.text);

            if (setDirectly) event.preventDefault();
        }
    }, {capture: true});

    let copied: boolean = false;
    let failure: unknown = null;

    try {
        document.body.appendChild(holder);
        selectContents(holder);
        copied = document.execCommand('copy');
    } catch (error: unknown) {
        failure = error;
    } finally {
        release();
        detach(holder);
        saved.restore();
    }

    if (!copied) throw failure instanceof Error ? failure : new Error('The copy command was refused');

    const formats: ClipboardFormat[] = [];

    if (data.text !== null) formats.push('text');
    // Without the event's data, a selection of rendered HTML still copies as HTML.
    if (data.html !== null) formats.push('html');

    return formats;
}

function imagesOf(holder: HTMLElement): Blob | null {
    const images: HTMLCollectionOf<HTMLImageElement> = holder.getElementsByTagName('img');

    for (let i: number = 0; i < images.length; i++) {
        const source: string = images[i].getAttribute('src') || '';
        const match: RegExpExecArray | null = /^data:(image\/[\w.+-]+);base64,/.exec(source);

        if (match !== null) return base64ToBlob(source, match[1]);
    }

    return null;
}

/** Pastes into a hidden editable element with the paste command, which only a page with the right to it may run (an extension's). */
export function execRead(): NormalizedData {
    const document: DocumentLike | null = getDocument();

    if (document === null || document.body === null) throw new Error('No document');

    const holder: HTMLElement = hiddenHolder(document, 'div');
    const saved: SavedSelection = saveSelection(document);
    let fromEvent: NormalizedData | null = null;

    holder.setAttribute('contenteditable', 'true');

    const release: () => void = EventKit.add(document, 'paste', function (event: Event): void {
        const clipboardData: DataTransfer | null | undefined = (event as ClipboardEventLike).clipboardData;

        event.stopPropagation();

        if (typeof clipboardData === 'undefined' || clipboardData === null) return;

        let image: Blob | null = null;

        if (clipboardData.files && clipboardData.files.length > 0 && /^image\//.test(clipboardData.files[0].type)) image = clipboardData.files[0];

        fromEvent = {
            text: clipboardData.getData('text/plain') || null,
            html: clipboardData.getData('text/html') || null,
            image: image,
        };
        event.preventDefault();
    }, {capture: true});

    let pasted: boolean = false;
    let failure: unknown = null;
    let result: NormalizedData | null = null;

    try {
        document.body.appendChild(holder);
        holder.focus();
        selectContents(holder);
        pasted = document.execCommand('paste');

        if (pasted) {
            result = fromEvent !== null ? fromEvent : {
                text: holder.innerText || holder.textContent || null,
                html: holder.innerHTML || null,
                image: imagesOf(holder),
            };
        }
    } catch (error: unknown) {
        failure = error;
    } finally {
        release();
        detach(holder);
        saved.restore();
    }

    if (!pasted || result === null) throw failure instanceof Error ? failure : new Error('The paste command was refused');

    return result;
}
