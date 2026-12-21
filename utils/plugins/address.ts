import packageJSON from "../../package.json" with {type: 'json'};
import {DocumentLike, getGlobal, GlobalLike} from "../get-global";
import {PluginKind} from "./embed";

const GLOBAL: GlobalLike = getGlobal();
// The UMD and min builds' names, and the ES module's where a page loads it by a script of its own.
const OWN_SCRIPT: RegExp = /(^|\/)clipboard-kit\.[\w.]*js(\?.*)?(#.*)?$/;
// An npm CDN's address may name no version, so its plugins would be the latest; this copy's are asked for instead.
const NPM_CDN: RegExp = /^(https?:)?\/\/([\w-]+\.)*(jsdelivr\.net|unpkg\.com)\//i;
const FILES: Record<PluginKind, string> = {flash: 'clipboard-kit.swf', silverlight: 'clipboard-kit.xap', java: 'clipboard-kit.jar'};
// jsDelivr serves .swf and .xap with their own types and refuses .jar (403); unpkg serves .jar as application/java-archive.
const CDN: Record<PluginKind, string> = {flash: 'https://cdn.jsdelivr.net/npm/', silverlight: 'https://cdn.jsdelivr.net/npm/', java: 'https://unpkg.com/'};

/** The folder the kit's own script was loaded from, read while the script runs (IE has no `currentScript`). */
function ownFolder(): string | null {
    const document: DocumentLike | undefined = GLOBAL.document;

    if (typeof document === 'undefined' || document === null) return null;

    let source: string = '';
    const current: HTMLScriptElement | SVGScriptElement | null = typeof document.currentScript !== 'undefined' ? document.currentScript : null;

    if (current !== null && typeof (current as HTMLScriptElement).src === 'string') source = (current as HTMLScriptElement).src;

    if (source === '' || !OWN_SCRIPT.test(source)) {
        const scripts: HTMLCollectionOf<HTMLScriptElement> = document.getElementsByTagName('script');

        source = '';

        for (let i: number = scripts.length - 1; i >= 0; i--) {
            if (OWN_SCRIPT.test(scripts[i].src || '')) {
                source = scripts[i].src;
                break;
            }
        }
    }

    if (source === '') return null;

    return source.replace(/[?#].*$/, '').replace(/[^/]*$/, '');
}

const FOLDER: string | null = ownFolder();

/**
 * Where a plugin is loaded from: beside the kit's own script, else (a module bundled into an app, or the kit taken
 * from an npm CDN) this version's copy on an npm CDN.
 */
export function pluginAddress(kind: PluginKind): string {
    if (FOLDER !== null && !NPM_CDN.test(FOLDER)) return FOLDER + FILES[kind];

    return CDN[kind] + packageJSON.name + '@' + packageJSON.version + '/dist/' + FILES[kind];
}
