declare const global: unknown;

/** IE's `window.clipboardData`: plain text and URLs only. */
export interface LegacyClipboardData {
    setData(format: string, data: string): boolean;

    getData(format: string): string | null;

    clearData(format?: string): boolean;
}

export interface ClipboardItemLike {
    readonly types: ReadonlyArray<string>;

    getType(type: string): Promise<Blob>;
}

export interface ClipboardItemConstructorLike {
    new(items: Record<string, Blob | string | PromiseLike<Blob | string>>): ClipboardItemLike;

    supports?(type: string): boolean;
}

export interface AsyncClipboardLike {
    writeText?(text: string): Promise<void>;

    write?(items: ClipboardItemLike[]): Promise<void>;

    readText?(): Promise<string>;

    read?(): Promise<ClipboardItemLike[]>;
}

export interface PolicyLike {
    allowsFeature(feature: string): boolean;
}

export interface DocumentLike extends Document {
    permissionsPolicy?: PolicyLike;
    featurePolicy?: PolicyLike;
    selection?: { createRange(): { text: string } | null; empty?(): void };
}

export interface NavigatorLike extends Navigator {
    clipboard: AsyncClipboardLike & Clipboard;
}

export interface GlobalLike {
    navigator?: NavigatorLike;
    document?: DocumentLike;
    location?: Location;
    isSecureContext?: boolean;
    clipboardData?: LegacyClipboardData;
    ClipboardItem?: ClipboardItemConstructorLike;
    Blob?: typeof Blob;
    FileReader?: typeof FileReader;
    Promise?: PromiseConstructor;
    ActiveXObject?: new (name: string) => unknown;
    netscape?: { security?: { PrivilegeManager?: { enablePrivilege(name: string): void } } };
    Components?: unknown;
    Capacitor?: unknown;
    cordova?: unknown;
    nw?: unknown;
    process?: { versions?: { electron?: string; nw?: string } };
    __webClipboardKit?: unknown;

    require?(id: string): unknown;

    prompt?(message?: string, value?: string): string | null;

    getSelection?(): Selection | null;

    setTimeout?(handler: () => void, timeout: number): unknown;

    clearTimeout?(id: unknown): void;

    atob?(data: string): string;

    btoa?(data: string): string;
}

export function getGlobal(): GlobalLike {
    if (typeof globalThis !== 'undefined') return globalThis as unknown as GlobalLike;
    if (typeof self !== 'undefined') return self as unknown as GlobalLike;
    if (typeof window !== 'undefined') return window as unknown as GlobalLike;
    if (typeof global !== 'undefined') return global as GlobalLike;

    return {};
}
