import {getGlobal, GlobalLike} from "../get-global";

interface FlashControl {
    GetVariable(name: string): string;
}

interface SilverlightControl {
    IsVersionSupported(version: string): boolean;
}

const GLOBAL: GlobalLike = getGlobal();

function plugin(name: string): Plugin | null {
    const navigator: Navigator | undefined = GLOBAL.navigator;

    if (typeof navigator === 'undefined' || navigator === null || typeof navigator.plugins === 'undefined') return null;

    try {
        const found: Plugin | undefined = navigator.plugins[name as unknown as number];

        return typeof found === 'undefined' || found === null ? null : found;
    } catch (_: unknown) {
        return null;
    }
}

function activeX<T>(name: string): T | null {
    if (typeof GLOBAL.ActiveXObject === 'undefined') return null;

    try {
        return new GLOBAL.ActiveXObject(name) as T;
    } catch (_: unknown) {
        return null;
    }
}

function numbers(version: string): number[] {
    const found: RegExpMatchArray | null = version.match(/\d+/g);
    const out: number[] = [];

    if (found === null) return out;

    for (let i: number = 0; i < found.length; i++) out.push(parseInt(found[i], 10));

    return out;
}

let flash: number[] | null | undefined = undefined;
let silverlight: boolean | undefined = undefined;

/** The Flash Player's version (major, minor, …), or null where it is absent or turned off. Ruffle registers as it. */
export function flashVersion(): number[] | null {
    if (typeof flash !== 'undefined') return flash;

    const found: Plugin | null = plugin('Shockwave Flash');

    if (found !== null) {
        const description: string = found.description || '';

        flash = numbers(description.replace(/^.*\s+(\S+\s+\S+$)/, '$1').replace(/\s+r/, '.'));

        if (flash.length === 0) flash = [10];

        return flash;
    }

    const control: FlashControl | null = activeX<FlashControl>('ShockwaveFlash.ShockwaveFlash');

    if (control !== null) {
        try {
            flash = numbers(control.GetVariable('$version'));
        } catch (_: unknown) {
            flash = [6];
        }

        return flash;
    }

    flash = null;

    return flash;
}

/** Whether Silverlight 4 or later is installed and allowed to run. */
export function hasSilverlight(): boolean {
    if (typeof silverlight !== 'undefined') return silverlight;

    const found: Plugin | null = plugin('Silverlight Plug-In');

    if (found !== null) {
        silverlight = (numbers(found.description || '')[0] || 0) >= 4;

        return silverlight;
    }

    const control: SilverlightControl | null = activeX<SilverlightControl>('AgControl.AgControl');

    silverlight = false;

    if (control !== null) {
        try {
            silverlight = control.IsVersionSupported('4.0');
        } catch (_: unknown) {
            silverlight = false;
        }
    }

    return silverlight;
}

/** Whether a Java applet can be embedded: Java turned on with the applet MIME type registered. */
export function hasJava(): boolean {
    const navigator: Navigator | undefined = GLOBAL.navigator;

    if (typeof navigator === 'undefined' || navigator === null) return false;

    try {
        if (typeof navigator.javaEnabled === 'function' && !navigator.javaEnabled()) return false;
    } catch (_: unknown) {
        return false;
    }

    if (typeof GLOBAL.ActiveXObject !== 'undefined') return activeX<unknown>('JavaWebStart.isInstalled') !== null || activeX<unknown>('JavaPlugin') !== null;

    const types: MimeTypeArray | undefined = navigator.mimeTypes;

    if (typeof types === 'undefined' || types === null) return false;

    try {
        return typeof types['application/x-java-applet' as unknown as number] !== 'undefined' && types['application/x-java-applet' as unknown as number] !== null;
    } catch (_: unknown) {
        return false;
    }
}

/** Whether the version given is at least the one asked for, compared part by part. */
export function atLeast(version: number[] | null, wanted: number[]): boolean {
    if (version === null) return false;

    for (let i: number = 0; i < wanted.length; i++) {
        const part: number = version[i] || 0;

        if (part !== wanted[i]) return part > wanted[i];
    }

    return true;
}
