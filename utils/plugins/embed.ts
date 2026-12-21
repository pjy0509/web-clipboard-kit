import {getDocument} from "../dom";
import {DocumentLike} from "../get-global";

export type PluginKind = 'flash' | 'silverlight' | 'java';

function escapeAttribute(value: string): string {
    return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function params(values: Record<string, string>): string {
    let html: string = '';

    for (const name in values) {
        if (Object.prototype.hasOwnProperty.call(values, name)) html += '<param name="' + name + '" value="' + escapeAttribute(values[name]) + '">';
    }

    return html;
}

function isActiveXBrowser(): boolean {
    const document: DocumentLike | null = getDocument();

    // IE before 11 embeds plugins by ActiveX class id alone; IE 11 takes both forms.
    return document !== null && typeof (document as DocumentLike & { documentMode?: number }).documentMode === 'number' && (document as DocumentLike & { documentMode: number }).documentMode < 11;
}

/** The Flash movie's markup: an ActiveX `<object>` for IE before 11, a typed `<object>` (which Ruffle takes over) elsewhere. */
export function flashMarkup(url: string, id: string, domains: string[]): string {
    const flashvars: string = 'id=' + encodeURIComponent(id) + (domains.length > 0 ? '&domains=' + encodeURIComponent(domains.join(',')) : '');
    const shared: Record<string, string> = {
        allowScriptAccess: 'always',
        allowNetworking: 'all',
        wmode: 'transparent',
        quality: 'best',
        menu: 'false',
        scale: 'noscale',
        flashvars: flashvars,
    };
    const size: string = ' width="100%" height="100%" id="' + id + '" name="' + id + '"';

    if (isActiveXBrowser()) {
        shared.movie = url;

        return '<object classid="clsid:d27cdb6e-ae6d-11cf-96b8-444553540000"' + size + '>' + params(shared) + '</object>';
    }

    return '<object type="application/x-shockwave-flash" data="' + escapeAttribute(url) + '"' + size + '>' + params(shared) + '</object>';
}

/** The Silverlight package's markup; its own element id is how the package knows which instance it is. */
export function silverlightMarkup(url: string, id: string): string {
    return '<object data="data:application/x-silverlight-2," type="application/x-silverlight-2" width="100%" height="100%" id="' + id + '">' + params({
        source: url,
        background: 'transparent',
        windowless: 'true',
        enableHtmlAccess: 'true',
        minRuntimeVersion: '4.0.50401.0',
        autoUpgrade: 'false',
    }) + '</object>';
}

/** The applet's markup: its folder as `codebase`, so the archive's name stays relative to it. */
export function javaMarkup(url: string, id: string): string {
    const clean: string = url.replace(/[?#].*$/, '');
    const slash: number = clean.lastIndexOf('/');
    const folder: string = slash >= 0 ? url.substring(0, slash + 1) : './';
    const archive: string = slash >= 0 ? url.substring(slash + 1) : url;

    return '<applet id="' + id + '" name="' + id + '" code="WebClipboardKitApplet" codebase="' + escapeAttribute(folder) + '" archive="' + escapeAttribute(archive) + '" width="1" height="1" mayscript="true">' + params({
        id: id,
        mayscript: 'true',
        codebase_lookup: 'false',
        separate_jvm: 'false',
    }) + '</applet>';
}

/** Puts markup in a holder: through `innerHTML`, as IE builds an ActiveX control only from parsed markup. */
export function mount(holder: HTMLElement, markup: string): void {
    holder.innerHTML = markup;
}

export function findPlugin(id: string): (HTMLElement & Record<string, unknown>) | null {
    const document: DocumentLike | null = getDocument();

    if (document === null) return null;

    // Ruffle swaps the <object> for its own element and keeps the id; a name is IE's other way in.
    const found: HTMLElement | null = document.getElementById(id) || (document as unknown as Record<string, HTMLElement | undefined>)[id] || null;

    return found as (HTMLElement & Record<string, unknown>) | null;
}
