import {config} from "../config";
import {ClipboardFormat, NormalizedData, base64ToBlob, blobToBase64} from "../data";
import {rejectedTask, resolvedTask} from "../task";
import {pluginAddress} from "./address";
import {hasJava} from "./detect";
import {ensurePlugin, pluginElement, PluginInstance, whenPluginReady} from "./host";

type Applet = HTMLElement & Record<string, unknown>;

export function canJava(): boolean {
    return config.java && hasJava();
}

function loaded(): Promise<Applet> {
    if (!canJava()) return rejectedTask(new Error('Java is not turned on or not available'));

    const instance: PluginInstance | null = ensurePlugin('java', pluginAddress('java'), config.domains);

    if (instance === null) return rejectedTask(new Error('The applet could not be loaded'));

    return whenPluginReady(instance, config.timeout).then(function (ready: boolean): Applet {
        const applet: Applet | null = ready ? pluginElement(instance) : null;

        if (applet === null) throw new Error('The applet did not load in time');

        return applet;
    });
}

/** A Java string as JavaScript sees it, which some LiveConnect bridges hand over as an object. */
function asString(value: unknown): string | null {
    return value === null || typeof value === 'undefined' ? null : String(value);
}

function call(applet: Applet, method: string, args: string[]): string | null {
    const type: string = typeof applet[method];

    // IE answers 'unknown' for an ActiveX method and some bridges 'object' for a Java one; both can be called.
    if (type !== 'function' && type !== 'unknown' && type !== 'object') throw new Error('The applet has no ' + method);

    switch (args.length) {
        case 0:
            return asString((applet as unknown as Record<string, () => unknown>)[method]());
        case 1:
            return asString((applet as unknown as Record<string, (a: string) => unknown>)[method](args[0]));
        default:
            return asString((applet as unknown as Record<string, (a: string, b: string) => unknown>)[method](args[0], args[1]));
    }
}

function checked(result: string | null): void {
    if (result !== null && result !== '') throw new Error(result);
}

/** Writes through the signed applet: text and HTML together, or an image alone (any type Java's ImageIO reads). */
export function javaWrite(data: NormalizedData): Promise<ClipboardFormat[]> {
    return loaded().then(function (applet: Applet): ClipboardFormat[] | Promise<ClipboardFormat[]> {
        if (data.text === null && data.html === null && data.image !== null) {
            return blobToBase64(data.image).then(function (base64: string): ClipboardFormat[] {
                checked(call(applet, 'writeImage', [base64]));

                return ['image'];
            });
        }

        if (data.html !== null) {
            checked(call(applet, 'writeHtml', [data.html, data.text !== null ? data.text : '']));

            return ['text', 'html'];
        }

        if (data.text === null) throw new Error('Nothing the applet can write');

        checked(call(applet, 'writeText', [data.text]));

        return ['text'];
    });
}

export function javaRead(): Promise<NormalizedData> {
    return loaded().then(function (applet: Applet): NormalizedData {
        const text: string | null = call(applet, 'readText', []);
        const html: string | null = call(applet, 'readHtml', []);
        const image: string | null = call(applet, 'readImage', []);

        if (text === null && html === null && image === null) {
            const error: string | null = call(applet, 'getError', []);

            if (error !== null && error !== '') throw new Error(error);
        }

        return {text: text, html: html, image: image !== null ? base64ToBlob(image, 'image/png') : null};
    });
}

/** Loads the applet ahead of use, as the JVM takes seconds to start. */
export function prepareJava(): Promise<boolean> {
    if (!canJava()) return resolvedTask(false);

    return loaded().then(function (): boolean {
        return true;
    }, function (): boolean {
        return false;
    });
}
