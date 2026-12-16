// ============================================================================
// MARKDOWN — chat text to DOM nodes
// ============================================================================
// Chat text is untrusted, so this only ever creates text nodes and the few
// elements below: no innerHTML, no attributes from the text. Links and images
// stay as typed on purpose. Everything is inline, the bubble keeps the line
// breaks (white-space: pre-wrap). No lookbehind: Safari before 16.4 cannot parse it.

// In match order. Code is first, because nothing inside it is formatted.
const INLINE = [
    ['code',   /`([^`\n]+)`/],
    ['both',   /\*\*\*([^\s*](?:[^*\n]*[^\s*])?)\*\*\*/],
    ['strong', /\*\*([^\s*](?:(?:[^*\n]|\*(?!\*))*[^\s])?)\*\*/],
    ['em',     /\*([^\s*](?:(?:[^*\n]|\*\*[^*\n]+\*\*)*[^\s*])?)\*/],
    ['strong', /__([^\s_](?:[^_\n]*[^\s_])?)__(?![\p{L}\p{N}])/],
    ['em',     /_([^\s_](?:[^_\n]*[^\s_])?)_(?![\p{L}\p{N}])/],
    ['s',      /~~([^\s~](?:[^~\n]*[^\s~])?)~~/],
];
const PATTERN = INLINE.map(([, re]) => re.source).join('|');

function element(tag, children, className) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    el.append(...children);
    return el;
}

function inline(text) {
    const re = new RegExp(PATTERN, 'gu');
    const nodes = [];
    let done = 0, match;
    while ((match = re.exec(text))) {
        // An underscore inside a word (snake_case) is just an underscore
        if (match[0][0] === '_' && /[\p{L}\p{N}]/u.test(text[match.index - 1] ?? '')) {
            re.lastIndex = match.index + 1;
            continue;
        }
        if (match.index > done) nodes.push(text.slice(done, match.index));
        const i = match.slice(1).findIndex(group => group !== undefined);
        const [tag] = INLINE[i], body = match[i + 1];
        if (tag === 'code') nodes.push(element(tag, [body]));
        else if (tag === 'both') nodes.push(element('strong', [element('em', inline(body))]));
        else nodes.push(element(tag, inline(body)));
        done = re.lastIndex;
    }
    if (done < text.length) nodes.push(text.slice(done));
    return nodes;
}

export function renderMarkdown(text) {
    const lines = [];
    let fence = null;   // the lines of an open ``` block
    for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
        if (/^\s*```[\w-]*\s*$/.test(line)) {
            if (fence) lines.push([element('code', [fence.join('\n')])]);
            fence = fence ? null : [];
            continue;
        }
        if (fence) { fence.push(line); continue; }

        let part;
        if ((part = line.match(/^#{1,6} +(\S.*)$/)))            lines.push([element('strong', inline(part[1]))]);
        else if ((part = line.match(/^( *)[-*+] +(\S.*)$/)))    lines.push([`${part[1]}• `, ...inline(part[2])]);
        else if ((part = line.match(/^> +(\S.*)$/)))            lines.push([element('span', inline(part[1]), 'md-quote')]);
        else lines.push(inline(line));
    }
    if (fence) lines.push([element('code', [fence.join('\n')])]);
    return lines.flatMap((nodes, i) => (i ? ['\n', ...nodes] : nodes));
}
