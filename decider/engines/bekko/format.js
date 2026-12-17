// ============================================================================
// FORMAT — turns a question into the tokens Bekko was trained on
// ============================================================================
// Follows browser/src/core.js and decision.js of hotchpotch/bekko-system-one (MIT,
// see LICENSE), with one difference: what doesn't fit is refused, never cut.
export const TASKS = ['choice', 'noul', 'score'];   // the model's output columns

const CLS = 50281;
const SEP = 50282;
export const PAD = 50283;

// In tokens, far below the model's own 4096 and 2048. A run can't be interrupted, so
// it has to end well inside the 5 seconds a cancelled call gets. At 4000 tokens it
// took 9 s on an RTX 2080 and 42 s on an i9-10850K, measured 2026-12-16.
// `query` is instructions and state together, `options` is count times the longest.
const LIMITS = {
    webgpu: { query: 1024, options: 2048 },
    wasm:   { query: 384,  options: 512 },
};
const MAX_OPTIONS = 64;
const MAX_CHARS   = 20000;      // so a huge paste isn't tokenized just to be refused

// null when it doesn't fit
export function buildInput(tokenizer, device, state, { type, instructions, options }) {
    if (options.length > MAX_OPTIONS) return null;
    const context = JSON.stringify(state);
    if (context.length + instructions.length > MAX_CHARS) return null;

    const encode = (text) => tokenizer.encode(text, { add_special_tokens: false }).ids;
    // The parts are encoded apart and joined, as in training
    const query = [
        CLS,
        ...encode('Instruction: '), ...encode(instructions),
        ...encode('\n'),
        ...encode('State: '), ...encode(context),
        SEP,
    ];
    const limit = LIMITS[device];
    if (query.length > limit.query) return null;

    const candidates = [];
    for (const [i, { label, description }] of options.entries()) {
        // Score levels are numbered, lowest first
        const name = type === 'score' ? String(i) : label;
        const ids  = [...encode(`Candidate: ${name}: ${description}`), SEP];
        if (ids.length * options.length > limit.options) return null;
        candidates.push(ids);
    }
    return { query, candidates, column: TASKS.indexOf(type) };
}

export function softmax(logits) {
    const max = Math.max(...logits);
    const exp = logits.map(x => Math.exp(x - max));
    const sum = exp.reduce((a, b) => a + b, 0);
    return exp.map(x => x / sum);
}
