// The output of parseMarkdown is assigned to innerHTML, so the input is escaped before any
// markup is added: the only tags in the result are the ones generated below.
//
// Link URLs and math are swapped for placeholders while the other rules run, so that
// `$a*b*c$` and `https://x.com/__id__` are not mangled into <em> / <u>.

import { escapeHtml } from "/src/utils/html";

const STASH_OPEN = "";
const STASH_CLOSE = "";
const STASH_PATTERN = new RegExp(`${STASH_OPEN}(\\d+)${STASH_CLOSE}`, "g");

class Stash {
    private items: string[] = [];

    put(html: string): string {
        this.items.push(html);
        return `${STASH_OPEN}${String(this.items.length - 1)}${STASH_CLOSE}`;
    }

    // what was set aside can hold placeholders itself: a link in math, or math in math
    restore(text: string): string {
        while (text.includes(STASH_OPEN)) {
            text = text.replace(STASH_PATTERN, (_match: string, index: string) => this.items[Number(index)]);
        }
        return text;
    }
}

// The scheme stays in place, which is how `parseLinks` tells a URL from math.
function stashUrls(html: string, stash: Stash): string {
    return html.replace(
        /(\]\(https?:\/\/)([^)\n]+)(?=\))/g,
        (_match: string, start: string, rest: string) => start + stash.put(rest)
    );
}

function parseBlockMath(html: string, stash: Stash): string {
    return html.replace(
        /\$\$([\s\S]+?)\$\$/g,
        (_match: string, expr: string) => stash.put(`<div>\\[${expr.trim()}\\]</div>`)
    );
}

function parseInlineMath(html: string, stash: Stash): string {
    return html.replace(
        /\$(.+?)\$/g,
        (_match: string, expr: string) => stash.put(`\\(${expr}\\)`)
    );
}

const LINK_PATTERN = new RegExp(`\\[([^\\]]+)\\]\\((https?://${STASH_OPEN}\\d+${STASH_CLOSE})\\)`, "g");

function parseLinks(html: string): string {
    return html.replace(LINK_PATTERN, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
}

function parseTextDecorations(html: string): string {
    return html
    .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
    .replace(/\*(.+?)\*/g, "<em>$1</em>")
    .replace(/__(.+?)__/g, "<u>$1</u>");
}

export function parseMarkdown(text: string): string {
    const stash = new Stash();

    // the stash markers are private-use characters; drop any that the input already contains
    let html = text.replace(new RegExp(`[${STASH_OPEN}${STASH_CLOSE}]`, "g"), "");

    html = escapeHtml(html);
    html = stashUrls(html, stash);
    html = parseBlockMath(html, stash); // may contain a blank line, so before the paragraphs are split
    html = html
        .split("\n\n")
        .map(paragraph => parseTextDecorations(parseLinks(parseInlineMath(paragraph, stash))))
        .map(paragraph => `<p class="textParserBlock">${paragraph}</p>`)
        .join("");

    return stash.restore(html);
}
