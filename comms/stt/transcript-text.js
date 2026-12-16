// ============================================================================
// TRANSCRIPT TEXT — turns what the transcriber heard into what gets sent
// ============================================================================
// Only spellings that can't be ordinary words are corrected. Dive, soul and skin
// are left for the model to read in context, which is why SOL must be all caps.
// Names are never plural, so an s on the end is possessive: D1VEs is D1-VE's.
// No lookbehind: Safari before 16.4 cannot parse it.
const NAMES = [
    [/\bd-?1-?v-?e(s['’]?)?(?!\w)/gi,             'D1-VE'],
    [/\bx-?8-?g(s['’]?)?(?!\w)/gi,                'X8-G'],
    [/\bs-?0-?l(s['’]?)?(?!\w)/gi,                'S-0L'],
    [/\bS-?O-?L(s['’]?)?(?!\w)/g,                 'S-0L'],
    [/\bs-?k-?1-?n(s['’]?)?(?!\w)/gi,             'SK-1N'],
    [/\b(?:v-?a-?l-?a|valla)(s['’]?)?(?!\w)/gi,   'VALA'],
];

// S-0L spelled out: S.O.L. Its last period also ends the sentence when nothing
// follows, or when a capital does ("I" is capital anywhere, so it doesn't count).
const SPELLED_SOL = /(^|[^\w.])s\. ?[o0]\. ?l(\.?['’]?s|\.)?(?!\w|\.\w)/gi;

function joinSpelledSol(match, before, tail, at, all) {
    if (tail && tail !== '.') return `${before}S-0L's`;
    const after = all.slice(at + match.length);
    const ends  = tail === '.' && (!after || /^ (?!I\b)[A-Z]/.test(after));
    return `${before}S-0L${ends ? '.' : ''}`;
}

export function toMessage(transcript) {
    const words = transcript
        .replace(/<\|[^|]*\|>|\[[^\]]*\]/g, ' ') // speaker markers and sound cues
        .replace(/\s+/g, ' ')
        .replace(/ ([.,!?;:]+)(?= |$)/g, '$1')
        .trim()
        .replace(SPELLED_SOL, joinSpelledSol);
    // A cough leaves at most punctuation behind, which isn't a message
    if (!/[\p{L}\p{N}]/u.test(words)) return '';
    return NAMES.reduce((text, [pattern, name]) => text.replace(pattern, (_, s) => (s ? `${name}'s` : name)), words);
}
