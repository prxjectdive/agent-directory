// ============================================================================
// FISH TEXT — turns cleaned speech into exactly what Fish receives
// ============================================================================
// Fish obeys codes in the text and can't tell who wrote them. So: remove the
// reply's own, then add ours. Emotion is unaffected: it arrives apart, as each
// part's `tags`, and goes in as an inline [direction] where it stood.
// No lookbehind: Safari before 16.4 cannot parse it.
const MAX_CHARS = 2000;     // before our markers. The Worker's cap allows for them

const phonemes = (sounds) => `<|phoneme_start|>${sounds}<|phoneme_end|>`;
const VALA       = phonemes('V AE1 L AH0');
const VALA_S     = phonemes('V AE1 L AH0 Z');     // the Z has to be inside the marker
const VALA_NAME  = /\bv[-‐-―−]?a[-‐-―−]?l[-‐-―−]?a(['’]?s)?(?!\w)/gi;

function removeCodes(text) {
    return text
        .replace(/<\|phoneme_start\|>.*?<\|phoneme_end\|>/gs, ' ')
        .replace(/<\|.*?\|>/g, ' ')                     // speaker and other tokens
        .replace(/<\/?[a-z][^<>]{0,80}>/gi, '')         // <whisper> and the like, keeping the words
        .replace(/[<>|[\]]/g, ' ')                      // nothing left can form a code
        .replace(/\s+/g, ' ')
        .trim();
}

// '' when there is nothing to say
export function toFishText(speech) {
    let input = '', waiting = [], room = MAX_CHARS, spoken = false;

    const add = (piece) => {
        input += (input && !/^[.,!?;:…]/.test(piece) ? ' ' : '') + piece;
    };
    // Tags with no words between them become one direction, two at most
    const addDirection = () => {
        const direction = waiting.slice(0, 2).join(', ');
        waiting = [];
        if (!direction || direction.length + 3 >= room) return;
        room -= direction.length + 3;
        add(`[${direction}]`);
    };

    for (const { text, tags } of speech) {
        waiting.push(...tags.map(removeCodes).filter(Boolean));
        let words = removeCodes(text);
        if (!words) continue;
        addDirection();
        const tooLong = words.length > room;
        if (tooLong) words = words.slice(0, room).replace(/\s+\S*$/, '');
        if (/[\p{L}\p{N}]/u.test(words)) spoken = true;
        if (words) add(words.replace(VALA_NAME, (_, s) => (s ? VALA_S : VALA)));
        room = tooLong ? 0 : room - words.length - 1;
        if (room <= 0) break;
    }
    addDirection();     // one at the very end, like a closing [sigh]
    return spoken ? input : '';
}
