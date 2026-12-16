// ============================================================================
// SPOKEN NAMES — swaps code names for how they are said, for TTS only
// ============================================================================
// Runs after speech-text cleanup. The chat and its history keep the code names.
// Models also write hyphens as Unicode dashes. SOL must be all caps to be a name.
// X8-G reads correctly as written.
// No lookbehind: Safari before 16.4 cannot parse it.
const NAMES = [
    [/\bd[-‐-―−]?1[-‐-―−]?v[-‐-―−]?e((?:['’]?s)?)(?!\w)/gi, 'Dive'],
    [/\bs[-‐-―−]?0[-‐-―−]?l((?:['’]?s)?)(?!\w)/gi,          'Soul'],
    [/\bS[-‐-―−]?O[-‐-―−]?L((?:['’]?s)?)(?!\w)/g,           'Soul'],
    [/\bs[-‐-―−]?k[-‐-―−]?1[-‐-―−]?n((?:['’]?s)?)(?!\w)/gi, 'Skin'],
];

export function toSpokenNames(text) {
    return NAMES.reduce((spoken, [pattern, name]) => spoken.replace(pattern, `${name}$1`), text);
}
