/** How the plugins may be used; their addresses are chosen by `pluginAddress`. */
export interface ClipboardConfig {
    /** Whether the signed Java applet may be used: off until turned on, as Java blocks a self-signed applet on a site the user has not listed as an exception. */
    java: boolean;
    /** Other domains whose pages may script the Flash movie (`Security.allowDomain`), for a movie served from another domain than the page. */
    domains: string[];
    /** How long to wait for a plugin to load before it is passed over, in milliseconds. */
    timeout: number;
    /** As the very last resort, show the text in `window.prompt` for the user to copy; a string is the prompt's message. */
    prompt: boolean | string;
}

export const config: ClipboardConfig = {
    java: false,
    domains: [],
    timeout: 10000,
    prompt: false,
};

export function configure(options: Partial<ClipboardConfig>): ClipboardConfig {
    if (options === null || typeof options !== 'object') return config;

    if (typeof options.java === 'boolean') config.java = options.java;
    if (options.domains instanceof Array) config.domains = options.domains.slice();
    if (typeof options.timeout === 'number' && options.timeout >= 0) config.timeout = options.timeout;
    if (typeof options.prompt !== 'undefined') config.prompt = options.prompt;

    return config;
}
