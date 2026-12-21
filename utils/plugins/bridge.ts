import {getGlobal, GlobalLike} from "../get-global";

/** What a plugin calls in the page: `window.__webClipboardKit(event, id, a, b, c)`. */
export type BridgeHandler = (event: string, a?: unknown, b?: unknown, c?: unknown) => unknown;

interface BridgeEntry {
    handler: BridgeHandler;
}

type BridgeFunction = ((event: string, id: string, a?: unknown, b?: unknown, c?: unknown) => unknown) & { readonly entries?: Record<string, BridgeEntry> };

const GLOBAL: GlobalLike = getGlobal();
const NAME: string = '__webClipboardKit';
// A plugin is handed this id; one the page made up is never called back.
const ID: RegExp = /^[A-Za-z0-9_-]{1,64}$/;

let counter: number = 0;

/** The page's one bridge function, shared by every copy of the kit on the page so each finds its own plugins. */
function bridge(): Record<string, BridgeEntry> {
    const existing: BridgeFunction | undefined = GLOBAL.__webClipboardKit as BridgeFunction | undefined;

    if (typeof existing === 'function' && typeof existing.entries === 'object' && existing.entries !== null) return existing.entries;

    const entries: Record<string, BridgeEntry> = {};
    const call: BridgeFunction = function (event: string, id: string, a?: unknown, b?: unknown, c?: unknown): unknown {
        if (typeof id !== 'string' || !ID.test(id) || !Object.prototype.hasOwnProperty.call(entries, id)) return null;

        try {
            const result: unknown = entries[id].handler(String(event), a, b, c);

            return typeof result === 'undefined' ? null : result;
        } catch (_: unknown) {
            // An exception thrown back into a plugin stops its own handler; the page's error stays the page's.
            return null;
        }
    } as BridgeFunction;

    (call as unknown as Record<string, unknown>).entries = entries;
    (GLOBAL as Record<string, unknown>)[NAME] = call;

    return entries;
}

/** Registers a plugin instance's handler under a fresh id, and returns the id and its release. */
export function register(prefix: string, handler: BridgeHandler): { id: string; release(): void } {
    const entries: Record<string, BridgeEntry> = bridge();
    let id: string;

    do {
        id = prefix + '-' + (++counter).toString(36) + '-' + Math.floor(Math.random() * 0x7fffffff).toString(36);
    } while (Object.prototype.hasOwnProperty.call(entries, id));

    entries[id] = {handler: handler};

    return {
        id: id,
        release(): void {
            delete entries[id];
        },
    };
}
