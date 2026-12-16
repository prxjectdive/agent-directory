// ============================================================================
// SPEECH TEXT — turns a chat message into what should be said aloud
// ============================================================================
// Markdown is dropped and its words are spoken, a link's label included. X8-G's
// *glitch* is the one cue that is skipped, along with anything in [brackets].
export function toSpeech(text) {
    return text
        .replace(/\[([^[\]\n]{1,200})\]\([^)\s]{0,500}\)/g, '$1')
        .replace(/\[.*?\]/g, '')
        .replace(/(\*+|\b_+)glitch(?:es|ing|ed)?(\*+|_+\b)/gi, '')
        .replace(/^[ \t]*```[\w-]*\s*$/gm, '')
        .replace(/^[ \t]*(?:#{1,6}|[-+*>]) +/gm, '')
        .replace(/\*|`|~~/g, '')
        .replace(/(^|[^\p{L}\p{N}_])_+|_+(?![\p{L}\p{N}_])/gu, '$1')
        .trim();
}
