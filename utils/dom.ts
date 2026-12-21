import {DocumentLike, getGlobal, GlobalLike} from "./get-global";

interface TextRangeLike {
    moveToElementText(element: Element): void;

    select(): void;
}

interface BodyWithTextRange extends HTMLElement {
    createTextRange?(): TextRangeLike;
}

export interface SavedSelection {
    restore(): void;
}

type TextField = HTMLInputElement | HTMLTextAreaElement;

const GLOBAL: GlobalLike = getGlobal();

export function getDocument(): DocumentLike | null {
    return typeof GLOBAL.document === 'undefined' || GLOBAL.document === null ? null : GLOBAL.document;
}

function getSelection(): Selection | null {
    if (typeof GLOBAL.getSelection !== 'function') return null;

    try {
        return GLOBAL.getSelection();
    } catch (_: unknown) {
        return null;
    }
}

function isTextField(element: Element | null): element is TextField {
    if (element === null) return false;

    const name: string = element.nodeName.toUpperCase();

    return name === 'TEXTAREA' || (name === 'INPUT' && /^(text|search|url|tel|password|email|)$/i.test((element as HTMLInputElement).type || ''));
}

function focusQuietly(element: HTMLElement): void {
    try {
        element.focus({preventScroll: true});
    } catch (_: unknown) {
        try {
            element.focus();
        } catch (_ignored: unknown) {
            // Detached or hidden since.
        }
    }
}

/** The focus and the selection as they are, to put back after the kit selected something of its own. */
export function saveSelection(document: Document): SavedSelection {
    const focused: Element | null = document.activeElement;
    const selection: Selection | null = getSelection();
    const ranges: Range[] = [];
    let start: number | null = null;
    let end: number | null = null;
    let direction: string | null = null;

    if (selection !== null) {
        for (let i: number = 0; i < selection.rangeCount; i++) ranges.push(selection.getRangeAt(i).cloneRange());
    }

    if (isTextField(focused)) {
        try {
            start = focused.selectionStart;
            end = focused.selectionEnd;
            direction = focused.selectionDirection;
        } catch (_: unknown) {
            // Some input types own no text selection.
        }
    }

    return {
        restore(): void {
            if (focused !== null && focused !== document.body && typeof (focused as HTMLElement).focus === 'function') focusQuietly(focused as HTMLElement);

            if (isTextField(focused) && start !== null && end !== null) {
                try {
                    focused.setSelectionRange(start, end, (direction || 'none') as 'forward' | 'backward' | 'none');
                } catch (_: unknown) {
                    // The field changed type or left the page.
                }

                return;
            }

            const current: Selection | null = getSelection();

            if (current === null) return;

            try {
                current.removeAllRanges();

                for (let i: number = 0; i < ranges.length; i++) current.addRange(ranges[i]);
            } catch (_: unknown) {
                // A range whose nodes left the page.
            }
        },
    };
}

/** An element the page cannot see or lay out around, whose text can still be selected (`user-select` is overridden). */
export function hiddenHolder(document: Document, tagName: 'span' | 'div' | 'textarea'): HTMLElement {
    const element: HTMLElement = document.createElement(tagName);
    const style: CSSStyleDeclaration & Record<string, string> = element.style as CSSStyleDeclaration & Record<string, string>;

    element.setAttribute('aria-hidden', 'true');
    element.setAttribute('tabindex', '-1');
    style.position = 'fixed';
    style.top = '0';
    style.left = '0';
    style.width = '1px';
    style.height = '1px';
    style.margin = '0';
    style.padding = '0';
    style.border = '0';
    style.overflow = 'hidden';
    style.clip = 'rect(0, 0, 0, 0)';
    style.whiteSpace = 'pre';
    // 12pt keeps iOS Safari from zooming in when a field takes the focus.
    style.fontSize = '12pt';
    style.webkitUserSelect = 'text';
    style.MozUserSelect = 'text';
    style.msUserSelect = 'text';
    style.userSelect = 'text';

    return element;
}

export function detach(element: Element): void {
    if (element.parentNode !== null) element.parentNode.removeChild(element);
}

/** Selects all of an element's content as the user would, including a text field's on iOS, which ignores `select()`. */
export function selectContents(element: Element): boolean {
    const document: DocumentLike | null = getDocument();

    if (document === null) return false;

    if (isTextField(element)) {
        const field: TextField = element;
        const readOnly: boolean = field.readOnly;

        // iOS selects a field's text only while it is editable.
        field.readOnly = false;
        focusQuietly(field);

        try {
            field.select();
            field.setSelectionRange(0, field.value.length);
        } catch (_: unknown) {
            // Input types without a text selection.
        }

        field.readOnly = readOnly;

        return true;
    }

    const selection: Selection | null = getSelection();

    if (selection !== null && typeof document.createRange === 'function') {
        try {
            const range: Range = document.createRange();

            range.selectNodeContents(element);
            selection.removeAllRanges();
            selection.addRange(range);

            return true;
        } catch (_: unknown) {
            return false;
        }
    }

    const body: BodyWithTextRange | null = document.body as BodyWithTextRange | null;

    if (body !== null && typeof body.createTextRange === 'function') {
        try {
            const range: TextRangeLike = body.createTextRange();

            range.moveToElementText(element);
            range.select();

            return true;
        } catch (_: unknown) {
            return false;
        }
    }

    return false;
}

/** The text the user has selected, in a field or the page. */
export function selectedText(): string {
    const document: DocumentLike | null = getDocument();
    const focused: Element | null = document !== null ? document.activeElement : null;

    if (isTextField(focused)) {
        try {
            if (focused.selectionStart !== null && focused.selectionEnd !== null) return focused.value.substring(focused.selectionStart, focused.selectionEnd);
        } catch (_: unknown) {
            // Fall through to the page's selection.
        }
    }

    const selection: Selection | null = getSelection();

    if (selection !== null) return selection.toString();

    if (document !== null && typeof document.selection !== 'undefined') {
        const range: { text: string } | null = document.selection.createRange();

        return range !== null ? range.text : '';
    }

    return '';
}
