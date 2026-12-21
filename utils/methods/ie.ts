import {ClipboardFormat, NormalizedData} from "../data";
import {getGlobal, GlobalLike, LegacyClipboardData} from "../get-global";

const GLOBAL: GlobalLike = getGlobal();

function legacy(): LegacyClipboardData | null {
    const value: LegacyClipboardData | undefined = GLOBAL.clipboardData;

    return typeof value === 'undefined' || value === null || typeof value.setData !== 'function' ? null : value;
}

/** IE 5.5–11's `window.clipboardData`, which holds plain text and asks the user first in the Internet zone. */
export function canLegacyData(): boolean {
    return legacy() !== null;
}

export function legacyWrite(data: NormalizedData): ClipboardFormat[] {
    const clipboard: LegacyClipboardData | null = legacy();

    if (clipboard === null) throw new Error('window.clipboardData is not available');
    if (data.text === null) throw new Error('window.clipboardData holds plain text only');
    if (!clipboard.setData('Text', data.text)) throw new Error('Clipboard access was refused');

    return ['text'];
}

export function legacyRead(): NormalizedData {
    const clipboard: LegacyClipboardData | null = legacy();

    if (clipboard === null) throw new Error('window.clipboardData is not available');

    const text: string | null = clipboard.getData('Text');

    return {text: typeof text === 'string' ? text : null, html: null, image: null};
}
