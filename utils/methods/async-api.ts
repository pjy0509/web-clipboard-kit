import {ClipboardFormat, NormalizedData, blobToText, textBlob} from "../data";
import {AsyncClipboardLike, ClipboardItemConstructorLike, ClipboardItemLike, DocumentLike, getGlobal, GlobalLike, PolicyLike} from "../get-global";
import {createTask, rejectedTask} from "../task";

const GLOBAL: GlobalLike = getGlobal();

function clipboard(): AsyncClipboardLike | null {
    if (typeof GLOBAL.navigator === 'undefined' || GLOBAL.navigator === null) return null;

    const value: AsyncClipboardLike | undefined = GLOBAL.navigator.clipboard;

    return typeof value === 'undefined' || value === null ? null : value;
}

function itemConstructor(): ClipboardItemConstructorLike | null {
    return typeof GLOBAL.ClipboardItem === 'function' ? GLOBAL.ClipboardItem : null;
}

// A frame the embedding page did not allow the feature (Chromium) is refused at once: better skipped while the user's gesture still counts.
function refusedByPolicy(feature: 'clipboard-write' | 'clipboard-read'): boolean {
    const document: DocumentLike | undefined = GLOBAL.document;

    if (typeof document === 'undefined' || document === null) return false;

    const policy: PolicyLike | undefined = document.permissionsPolicy || document.featurePolicy;

    if (typeof policy === 'undefined' || policy === null || typeof policy.allowsFeature !== 'function') return false;

    try {
        return !policy.allowsFeature(feature);
    } catch (_: unknown) {
        return false;
    }
}

export function canAsyncWrite(): boolean {
    const api: AsyncClipboardLike | null = clipboard();

    return api !== null && GLOBAL.isSecureContext !== false && (typeof api.writeText === 'function' || typeof api.write === 'function') && !refusedByPolicy('clipboard-write');
}

export function canAsyncRead(): boolean {
    const api: AsyncClipboardLike | null = clipboard();

    return api !== null && GLOBAL.isSecureContext !== false && (typeof api.readText === 'function' || typeof api.read === 'function') && !refusedByPolicy('clipboard-read');
}

/** Whether `navigator.clipboard` can carry all of this data: HTML and images need ClipboardItem (Firefox 127, Safari 13.1, Chrome 76). */
export function asyncCarries(data: NormalizedData): boolean {
    const api: AsyncClipboardLike | null = clipboard();

    if (api === null) return false;
    if (data.html !== null || data.image !== null) return itemConstructor() !== null && typeof api.write === 'function';

    return typeof api.writeText === 'function' || (itemConstructor() !== null && typeof api.write === 'function');
}

/** Whether a ClipboardItem can carry this type: `ClipboardItem.supports` where the engine has it, else PNG alone. */
function carries(type: string): boolean {
    const Item: ClipboardItemConstructorLike | null = itemConstructor();

    if (Item !== null && typeof Item.supports === 'function') {
        try {
            return Item.supports(type);
        } catch (_: unknown) {
            return false;
        }
    }

    return type === 'image/png';
}

/** The image as PNG, which every engine's clipboard takes; drawn on a canvas where it is another type. */
function asPng(image: Blob): Promise<Blob> {
    if (image.type === 'image/png') return createTask<Blob>(function (resolve: (value: Blob) => void): void {
        resolve(image);
    });

    return createTask<Blob>(function (resolve: (value: Blob) => void, reject: (reason: unknown) => void): void {
        const document: DocumentLike | undefined = GLOBAL.document;
        const urls: typeof URL | undefined = typeof URL !== 'undefined' ? URL : undefined;

        if (typeof document === 'undefined' || typeof urls === 'undefined' || typeof urls.createObjectURL !== 'function') return reject(new Error('The image cannot be converted to PNG here'));

        const element: HTMLImageElement = document.createElement('img');
        const address: string = urls.createObjectURL(image);

        element.onload = function (): void {
            const canvas: HTMLCanvasElement = document.createElement('canvas');

            canvas.width = element.naturalWidth || element.width;
            canvas.height = element.naturalHeight || element.height;

            const context: CanvasRenderingContext2D | null = canvas.getContext('2d');

            urls.revokeObjectURL(address);

            if (context === null || typeof canvas.toBlob !== 'function') return reject(new Error('The image cannot be converted to PNG here'));

            context.drawImage(element, 0, 0);
            canvas.toBlob(function (png: Blob | null): void {
                if (png === null) reject(new Error('The image could not be converted to PNG'));
                else resolve(png);
            }, 'image/png');
        };
        element.onerror = function (): void {
            urls.revokeObjectURL(address);
            reject(new Error('The image could not be decoded'));
        };
        element.src = address;
    });
}

/**
 * Writes through `navigator.clipboard`: one ClipboardItem where there is HTML or an image (handed over
 * synchronously, with any conversion as a pending value, so Safari still counts the user's gesture), else
 * `writeText`; with `textOnly`, the text alone.
 */
export function asyncWrite(data: NormalizedData, textOnly: boolean): Promise<ClipboardFormat[]> {
    const api: AsyncClipboardLike | null = clipboard();
    const Item: ClipboardItemConstructorLike | null = itemConstructor();

    if (api === null) return rejectedTask(new Error('navigator.clipboard is not available'));

    if (!textOnly && (data.html !== null || data.image !== null) && Item !== null && typeof api.write === 'function') {
        const record: Record<string, Blob | PromiseLike<Blob>> = {};
        const formats: ClipboardFormat[] = [];

        if (data.text !== null) {
            record['text/plain'] = textBlob(data.text, 'text/plain') as Blob;
            formats.push('text');
        }

        if (data.html !== null) {
            record['text/html'] = textBlob(data.html, 'text/html') as Blob;
            formats.push('html');
        }

        let converting: Promise<Blob> | null = null;

        if (data.image !== null) {
            const type: string = data.image.type || 'image/png';

            if (carries(type)) record[type] = data.image;
            else record['image/png'] = converting = asPng(data.image);

            formats.push('image');
        }

        const written: () => ClipboardFormat[] = function (): ClipboardFormat[] {
            return formats;
        };

        let item: ClipboardItemLike;

        try {
            item = new Item(record);
        } catch (error: unknown) {
            // Chrome before 98 takes no pending value: the image is converted first, the write sent once it is.
            if (converting === null) throw error;

            return converting.then(function (png: Blob): Promise<ClipboardFormat[]> {
                record['image/png'] = png;

                return api.write!([new Item!(record)]).then(written);
            });
        }

        return api.write([item]).then(written);
    }

    if (typeof api.writeText === 'function' && data.text !== null) {
        return api.writeText(data.text).then(function (): ClipboardFormat[] {
            return ['text'];
        });
    }

    return rejectedTask(new Error('navigator.clipboard cannot write this data here'));
}

function readItems(items: ClipboardItemLike[]): Promise<NormalizedData> {
    const found: NormalizedData = {text: null, html: null, image: null};
    const pending: Array<PromiseLike<void>> = [];

    function take(item: ClipboardItemLike, type: string, apply: (blob: Blob) => PromiseLike<void> | void): void {
        pending.push(item.getType(type).then(apply));
    }

    for (let i: number = 0; i < items.length; i++) {
        const item: ClipboardItemLike = items[i];

        for (let j: number = 0; j < item.types.length; j++) {
            const type: string = item.types[j];

            if (type === 'text/plain' && found.text === null) {
                found.text = '';
                take(item, type, function (blob: Blob): PromiseLike<void> {
                    return blobToText(blob).then(function (text: string): void {
                        found.text = text;
                    });
                });
            } else if (type === 'text/html' && found.html === null) {
                found.html = '';
                take(item, type, function (blob: Blob): PromiseLike<void> {
                    return blobToText(blob).then(function (html: string): void {
                        found.html = html;
                    });
                });
            } else if (/^image\//.test(type) && found.image === null) {
                take(item, type, function (blob: Blob): void {
                    if (found.image === null) found.image = blob;
                });
            }
        }
    }

    return createTask<NormalizedData>(function (resolve: (value: NormalizedData) => void, reject: (reason: unknown) => void): void {
        let left: number = pending.length;

        if (left === 0) return resolve(found);

        for (let i: number = 0; i < pending.length; i++) {
            pending[i].then(function (): void {
                if (--left === 0) resolve(found);
            }, reject);
        }
    });
}

/** Reads through `navigator.clipboard.read`, every type it offers, else `readText`. Either may ask the user first. */
export function asyncRead(): Promise<NormalizedData> {
    const api: AsyncClipboardLike | null = clipboard();

    if (api === null) return rejectedTask(new Error('navigator.clipboard is not available'));

    function readText(): Promise<NormalizedData> {
        if (api === null || typeof api.readText !== 'function') return rejectedTask(new Error('navigator.clipboard cannot read here'));

        return api.readText().then(function (text: string): NormalizedData {
            return {text: text, html: null, image: null};
        });
    }

    if (typeof api.read !== 'function') return readText();

    return api.read().then(readItems, function (error: unknown): Promise<NormalizedData> {
        return typeof api.readText === 'function' ? readText() : rejectedTask(error);
    });
}
