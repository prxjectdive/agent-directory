// ============================================================================
// SPEECH TEXT — turns a chat message into what should be said aloud
// ============================================================================
// Asterisks mean emphasis, so the words are spoken. X8-G's *glitch* is the one
// cue that is skipped, along with anything in [brackets].
export function toSpeech(text) {
    return text
        .replace(/\[.*?\]/g, '')
        .replace(/\*+glitch(?:es|ing|ed)?\*+/gi, '')
        .replace(/\*/g, '')
        .trim();
}
