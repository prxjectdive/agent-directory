// ============================================================================
// NAME SENSE — names that are also ordinary words, settled by the decider
// ============================================================================
// Runs after transcript-text.js, on what it leaves alone: dive, skin, soul and
// midnight. A word only changes when the decider is sure it's the name, so no
// decider, no answer or any doubt sends the transcript exactly as cleaned.
// The calibration was fitted on this exact wording and Bekko 68M: refit if either
// changes. No lookbehind: Safari before 16.4 cannot parse it.
const WORDS = {
    dive: {
        sendAs: 'D1-VE',
        name:   'name',
        instructions: 'Dive is an android who leads a team. Is "dive" used as their name in this message?',
        options: {
            name: '"dive" is a name: a person who can be spoken to, asked about, liked or trusted, called Dive',
            'not a name': '"dive" is an ordinary word, as in a dive, to dive, dive in',
        },
        calibration: { scale: 4.151, bias: { name: -2.248 } },
    },
    skin: {
        sendAs: 'SK-1N',
        name:   'name',
        instructions: 'Skin is a person. Is "skin" used like a name, such as John, in this message?',
        options: {
            name: '"skin" is a name: a person who can be spoken to, asked about, liked or trusted, called Skin',
            'not a name': '"skin" is an ordinary word meaning the body\'s outer layer, a covering, or to peel',
        },
        calibration: { scale: 5.419, bias: { name: 4.589 } },
    },
    soul: {
        sendAs: 'S-0L',
        name:   'name',
        instructions: 'Soul is a person that the speaker knows. Is "soul" used as their name in this message?',
        options: {
            name: '"soul" is a name: a person who can be spoken to, asked about, liked or trusted, called Soul',
            'not a name': '"soul" is an ordinary word meaning a spirit, inner self, deep feeling, a living being, or a music style, as in my soul, not a soul, soul food, soul music',
        },
        calibration: { scale: 4.789, bias: { name: 0.072 } },
    },
    midnight: {
        sendAs: 'Midnight',
        name:   'company',
        instructions: 'Midnight is a company. Is "midnight" used as their name in this message?',
        options: {
            company: '"midnight" is a name: a company who can be spoken to or talked about, called Midnight',
            word: '"midnight" is an ordinary word meaning midnight: twelve o\'clock at night',
        },
        calibration: { scale: 2.712, bias: { company: -1.167 } },
    },
};

// A message waits this long at most, all its words together
const TIMEOUT_MS = 4000;

// Not plurals (dives, souls) or compounds (skin-tight, nose-dive). An 's goes along.
const WORD = new RegExp(`(^|[^\\w-])(${Object.keys(WORDS).join('|')})(['’]s)?(?![\\w-]|['’]\\w)`, 'gi');

function findWords(text) {
    const found = [];
    for (const match of text.matchAll(WORD)) {
        const [whole, before, spoken, possessive = ''] = match;
        const start = match.index + before.length;
        const end   = match.index + whole.length;
        const word  = spoken.toLowerCase();
        found.push({ word, start, end, possessive });
    }
    return found;
}

function sentenceAround(text, at) {
    let start = 0;
    for (const stop of text.matchAll(/[.!?…]+ /g)) {
        if (/^(\.\.+|…+) $/.test(stop[0])) continue;    // trailing off is a pause, not an end
        const end = stop.index + stop[0].length;
        if (end > at) return { start, end };
        start = end;
    }
    return { start, end: text.length };
}

// What the question reads: only the word's own sentence, because with any more text
// the model starts reading ordinary words as names. Twice in one can't be told apart.
function contextFor(text, target, found) {
    const same = found.filter(other => other.word === target.word);
    const { start, end } = sentenceAround(text, target.start);
    const inside = same.filter(other => other.start >= start && other.start < end);
    return inside.length === 1 ? text.slice(start, end).trim() : null;
}

// `decider` is host.decider. Without one, every transcript passes through.
export function createNameSense(decider) {
    const asks = {};
    if (decider) {
        for (const [word, { instructions, options, calibration }] of Object.entries(WORDS)) {
            asks[word] = decider.define(`name-sense-${word}`, { instructions, options, calibration, timeoutMs: TIMEOUT_MS });
        }
    }

    async function resolve(text, signal) {
        const found = findWords(text).filter(target => asks[target.word]);
        if (!found.length) return text;

        const answers = await Promise.all(found.map((target) => {
            const context = contextFor(text, target, found);
            return context && asks[target.word](context, { signal });
        }));

        let result = '';
        let from   = 0;
        found.forEach(({ word, start, end, possessive }, i) => {
            const answer = answers[i];
            if (!answer?.decided || answer.value !== WORDS[word].name) return;
            result += text.slice(from, start) + WORDS[word].sendAs + (possessive && "'s");
            from = end;
        });
        return result + text.slice(from);
    }

    // It can't be allowed to lose a voice message
    return async (text, signal) => {
        try {
            return await resolve(text, signal);
        } catch (err) {
            console.error('Name check failed:', err);
            return text;
        }
    };
}
