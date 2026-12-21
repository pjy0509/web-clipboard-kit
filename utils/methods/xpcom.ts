import {ClipboardFormat, NormalizedData} from "../data";
import {getGlobal, GlobalLike} from "../get-global";

interface XpcomClass {
    createInstance(type: unknown): XpcomInstance;

    getService(type: unknown): XpcomInstance;
}

interface XpcomInstance {
    [name: string]: any;
}

interface Components {
    classes: Record<string, XpcomClass>;
    interfaces: Record<string, unknown>;
}

const GLOBAL: GlobalLike = getGlobal();
// Firefox before 15 names UTF-16 text "text/unicode".
const TEXT_FLAVOR: string = 'text/unicode';
const HTML_FLAVOR: string = 'text/html';

/** XPCOM, reachable by a page only after `enablePrivilege`, which Firefox honoured before 17 where the user had turned it on. */
function privileged(): Components | null {
    const manager: { enablePrivilege(name: string): void } | undefined = GLOBAL.netscape && GLOBAL.netscape.security ? GLOBAL.netscape.security.PrivilegeManager : undefined;

    if (typeof manager === 'undefined' || typeof manager.enablePrivilege !== 'function') return null;

    manager.enablePrivilege('UniversalXPConnect');

    const components: Components | undefined = GLOBAL.Components as Components | undefined;

    return typeof components === 'undefined' || components === null || typeof components.classes === 'undefined' ? null : components;
}

export function canXpcom(): boolean {
    return typeof GLOBAL.netscape !== 'undefined' && !!GLOBAL.netscape && !!GLOBAL.netscape.security && !!GLOBAL.netscape.security.PrivilegeManager;
}

function wideString(components: Components, value: string): XpcomInstance {
    const string: XpcomInstance = components.classes['@mozilla.org/supports-string;1'].createInstance(components.interfaces.nsISupportsString);

    string.data = value;

    return string;
}

export function xpcomWrite(data: NormalizedData): ClipboardFormat[] {
    const components: Components | null = privileged();

    if (components === null) throw new Error('Privileged clipboard access is not available');

    const transferable: XpcomInstance = components.classes['@mozilla.org/widget/transferable;1'].createInstance(components.interfaces.nsITransferable);
    const clipboard: XpcomInstance = components.classes['@mozilla.org/widget/clipboard;1'].getService(components.interfaces.nsIClipboard);
    const formats: ClipboardFormat[] = [];

    if (data.html !== null) {
        transferable.addDataFlavor(HTML_FLAVOR);
        transferable.setTransferData(HTML_FLAVOR, wideString(components, data.html), data.html.length * 2);
        formats.push('html');
    }

    if (data.text !== null) {
        transferable.addDataFlavor(TEXT_FLAVOR);
        transferable.setTransferData(TEXT_FLAVOR, wideString(components, data.text), data.text.length * 2);
        formats.unshift('text');
    }

    if (formats.length === 0) throw new Error('Nothing XPCOM can write');

    clipboard.setData(transferable, null, clipboard.kGlobalClipboard);

    return formats;
}

function flavorOf(components: Components, clipboard: XpcomInstance, flavor: string): string | null {
    const transferable: XpcomInstance = components.classes['@mozilla.org/widget/transferable;1'].createInstance(components.interfaces.nsITransferable);
    const value: { value?: XpcomInstance } = {};
    const length: { value?: number } = {};

    transferable.addDataFlavor(flavor);
    clipboard.getData(transferable, clipboard.kGlobalClipboard);

    try {
        transferable.getTransferData(flavor, value, length);
    } catch (_: unknown) {
        return null;
    }

    if (!value.value) return null;

    const string: XpcomInstance = value.value.QueryInterface(components.interfaces.nsISupportsString);

    return typeof string.data === 'string' ? string.data.substring(0, (length.value || 0) / 2) : null;
}

export function xpcomRead(): NormalizedData {
    const components: Components | null = privileged();

    if (components === null) throw new Error('Privileged clipboard access is not available');

    const clipboard: XpcomInstance = components.classes['@mozilla.org/widget/clipboard;1'].getService(components.interfaces.nsIClipboard);

    return {text: flavorOf(components, clipboard, TEXT_FLAVOR), html: flavorOf(components, clipboard, HTML_FLAVOR), image: null};
}
