import {config} from "../config";
import {pluginAddress} from "./address";
import {atLeast, flashVersion, hasSilverlight} from "./detect";
import {PluginKind} from "./embed";
import {activate, ensurePlugin, pluginElement, PluginInstance} from "./host";

export type OverlayKind = Extract<PluginKind, 'flash' | 'silverlight'>;

/** Flash 9 writes text; Flash 10 text and HTML, on a click on the movie only. Flash cannot read. */
export function canFlash(): boolean {
    return atLeast(flashVersion(), [9]);
}

/** Silverlight 4 writes and reads text on a click on it, asking the user the first time. */
export function canSilverlight(): boolean {
    return hasSilverlight();
}

/** The plugin to lay over an element for an action, or null where none can do it. */
export function overlayFor(action: 'copy' | 'paste'): OverlayKind | null {
    if (action === 'copy' && canFlash()) return 'flash';
    if (canSilverlight()) return 'silverlight';

    return null;
}

export function overlayInstance(kind: OverlayKind): PluginInstance | null {
    return ensurePlugin(kind, pluginAddress(kind), config.domains);
}

export {activate};

/**
 * Flash Player 9 lets a movie write text without a click (`System.setClipboard`), so a loaded movie
 * writes at once; later players refuse and answer false.
 */
export function flashWriteText(text: string): boolean {
    const version: number[] | null = flashVersion();

    if (version === null || version[0] !== 9 || !canFlash()) return false;

    const instance: PluginInstance | null = ensurePlugin('flash', pluginAddress('flash'), config.domains);
    const movie: (HTMLElement & Record<string, unknown>) | null = instance !== null && instance.ready ? pluginElement(instance) : null;

    if (movie === null) return false;

    try {
        return (movie as unknown as { writeText(text: string): unknown }).writeText(text) === true;
    } catch (_: unknown) {
        return false;
    }
}
