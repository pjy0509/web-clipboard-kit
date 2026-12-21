import {ClipboardFormat, NormalizedData, base64ToBlob, blobToBase64} from "../data";
import {getGlobal, GlobalLike} from "../get-global";
import {createTask, resolvedTask} from "../task";

/** An app shell's own clipboard: Capacitor, Cordova, Electron or NW.js. */
export interface NativeBridge {
    readonly name: 'capacitor' | 'cordova' | 'electron' | 'nwjs';

    write(data: NormalizedData): ClipboardFormat[] | Promise<ClipboardFormat[]>;

    read(): NormalizedData | Promise<NormalizedData>;
}

interface CapacitorClipboard {
    write(options: { string?: string; image?: string }): Promise<void>;

    read(): Promise<{ value: string; type: string }>;
}

interface CapacitorLike {
    Plugins?: { Clipboard?: CapacitorClipboard };

    isNativePlatform?(): boolean;
}

interface CordovaClipboard {
    copy(text: string, success?: () => void, failure?: (error: unknown) => void): void;

    paste(success: (text: string) => void, failure?: (error: unknown) => void): void;
}

interface NativeImageLike {
    isEmpty(): boolean;

    toDataURL(): string;
}

interface ElectronLike {
    clipboard?: {
        write(data: { text?: string; html?: string; image?: NativeImageLike }): void;
        readText(): string;
        readHTML(): string;
        readImage(): NativeImageLike;
    };
    nativeImage?: { createFromDataURL(url: string): NativeImageLike };
}

interface NwClipboard {
    set(data: string | Array<{ type: string; data: string; raw?: boolean }>, type?: string, raw?: boolean): void;

    get(type?: string, raw?: boolean): string;
}

interface NwLike {
    Clipboard?: { get(): NwClipboard };
}

const GLOBAL: GlobalLike = getGlobal();

function capacitor(): NativeBridge | null {
    const shell: CapacitorLike | undefined = GLOBAL.Capacitor as CapacitorLike | undefined;
    const plugin: CapacitorClipboard | undefined = shell && shell.Plugins ? shell.Plugins.Clipboard : undefined;

    // On the web Capacitor's plugin is navigator.clipboard itself, which the kit reaches on its own.
    if (typeof plugin === 'undefined' || (typeof shell!.isNativePlatform === 'function' && !shell!.isNativePlatform())) return null;

    return {
        name: 'capacitor',
        write(data: NormalizedData): Promise<ClipboardFormat[]> {
            if (data.text === null && data.image !== null) {
                return blobToBase64(data.image).then(function (base64: string): Promise<ClipboardFormat[]> {
                    return plugin.write({image: 'data:' + (data.image!.type || 'image/png') + ';base64,' + base64}).then(function (): ClipboardFormat[] {
                        return ['image'];
                    });
                });
            }

            if (data.text === null) throw new Error('Capacitor writes text or an image');

            return plugin.write({string: data.text}).then(function (): ClipboardFormat[] {
                return ['text'];
            });
        },
        read(): Promise<NormalizedData> {
            return plugin.read().then(function (result: { value: string; type: string }): NormalizedData {
                if (/^image\//.test(result.type)) return {text: null, html: null, image: base64ToBlob(result.value, result.type)};

                return {text: result.value, html: null, image: null};
            });
        },
    };
}

function cordova(): NativeBridge | null {
    const shell: { plugins?: { clipboard?: CordovaClipboard } } | undefined = GLOBAL.cordova as { plugins?: { clipboard?: CordovaClipboard } } | undefined;
    const plugin: CordovaClipboard | undefined = shell && shell.plugins ? shell.plugins.clipboard : undefined;

    if (typeof plugin === 'undefined' || typeof plugin.copy !== 'function') return null;

    return {
        name: 'cordova',
        write(data: NormalizedData): Promise<ClipboardFormat[]> {
            return createTask<ClipboardFormat[]>(function (resolve: (value: ClipboardFormat[]) => void, reject: (reason: unknown) => void): void {
                if (data.text === null) return reject(new Error('The Cordova clipboard plugin writes text only'));

                plugin.copy(data.text, function (): void {
                    resolve(['text']);
                }, reject);
            });
        },
        read(): Promise<NormalizedData> {
            return createTask<NormalizedData>(function (resolve: (value: NormalizedData) => void, reject: (reason: unknown) => void): void {
                plugin.paste(function (text: string): void {
                    resolve({text: typeof text === 'string' ? text : null, html: null, image: null});
                }, reject);
            });
        },
    };
}

function electron(): NativeBridge | null {
    if (!GLOBAL.process || !GLOBAL.process.versions || !GLOBAL.process.versions.electron || typeof GLOBAL.require !== 'function') return null;

    let module: ElectronLike;

    try {
        module = GLOBAL.require('electron') as ElectronLike;
    } catch (_: unknown) {
        // A sandboxed renderer has no require for Electron's modules; navigator.clipboard works there.
        return null;
    }

    const clipboard: ElectronLike['clipboard'] = module.clipboard;
    const images: ElectronLike['nativeImage'] = module.nativeImage;

    if (typeof clipboard === 'undefined') return null;

    return {
        name: 'electron',
        write(data: NormalizedData): ClipboardFormat[] | Promise<ClipboardFormat[]> {
            const formats: ClipboardFormat[] = [];
            const record: { text?: string; html?: string; image?: NativeImageLike } = {};

            if (data.text !== null) {
                record.text = data.text;
                formats.push('text');
            }

            if (data.html !== null) {
                record.html = data.html;
                formats.push('html');
            }

            if (data.image === null || typeof images === 'undefined') {
                clipboard.write(record);

                return formats;
            }

            return blobToBase64(data.image).then(function (base64: string): ClipboardFormat[] {
                record.image = images.createFromDataURL('data:' + (data.image!.type || 'image/png') + ';base64,' + base64);
                clipboard.write(record);
                formats.push('image');

                return formats;
            });
        },
        read(): NormalizedData {
            const image: NativeImageLike = clipboard.readImage();

            return {
                text: clipboard.readText() || null,
                html: clipboard.readHTML() || null,
                image: image.isEmpty() ? null : base64ToBlob(image.toDataURL(), 'image/png'),
            };
        },
    };
}

function nwjs(): NativeBridge | null {
    const shell: NwLike | undefined = GLOBAL.nw as NwLike | undefined;

    if (typeof shell === 'undefined' || shell === null || typeof shell.Clipboard === 'undefined') return null;

    const clipboard: NwClipboard = shell.Clipboard.get();

    return {
        name: 'nwjs',
        write(data: NormalizedData): ClipboardFormat[] | Promise<ClipboardFormat[]> {
            const entries: Array<{ type: string; data: string; raw?: boolean }> = [];
            const formats: ClipboardFormat[] = [];

            if (data.text !== null) {
                entries.push({type: 'text', data: data.text});
                formats.push('text');
            }

            if (data.html !== null) {
                entries.push({type: 'html', data: data.html});
                formats.push('html');
            }

            function commit(): ClipboardFormat[] {
                if (entries.length === 1) clipboard.set(entries[0].data, entries[0].type, entries[0].raw);
                else clipboard.set(entries);

                return formats;
            }

            if (data.image === null) return commit();

            const type: string = data.image.type === 'image/jpeg' ? 'jpeg' : 'png';

            return blobToBase64(data.image).then(function (base64: string): ClipboardFormat[] {
                entries.push({type: type, data: base64, raw: true});
                formats.push('image');

                return commit();
            });
        },
        read(): NormalizedData {
            const png: string = clipboard.get('png', true);

            return {
                text: clipboard.get('text') || null,
                html: clipboard.get('html') || null,
                image: png ? base64ToBlob(png, 'image/png') : null,
            };
        },
    };
}

let bridge: NativeBridge | null | undefined = undefined;

/** The app shell's clipboard, looked for once. */
export function nativeBridge(): NativeBridge | null {
    if (typeof bridge === 'undefined') bridge = capacitor() || cordova() || electron() || nwjs();

    return bridge;
}

export function nativeWrite(data: NormalizedData): Promise<ClipboardFormat[]> | ClipboardFormat[] {
    const found: NativeBridge | null = nativeBridge();

    if (found === null) throw new Error('No app shell clipboard');

    return found.write(data);
}

export function nativeRead(): Promise<NormalizedData> | NormalizedData {
    const found: NativeBridge | null = nativeBridge();

    if (found === null) return resolvedTask<NormalizedData>({text: null, html: null, image: null});

    return found.read();
}
