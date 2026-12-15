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

export function toMessage(transcript) {
    const words = transcript
        .replace(/<\|[^|]*\|>|\[[^\]]*\]/g, ' ') // speaker markers and sound cues
        .replace(/\s+/g, ' ')
        .replace(/ ([.,!?;:]+)(?= |$)/g, '$1')
        .trim();
    // A cough leaves at most punctuation behind, which isn't a message
    if (!/[\p{L}\p{N}]/u.test(words)) return '';
    return NAMES.reduce((text, [pattern, name]) => text.replace(pattern, (_, s) => (s ? `${name}'s` : name)), words);
}
