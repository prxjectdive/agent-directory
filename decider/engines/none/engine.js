// ============================================================================
// NONE — the engine until a model is chosen
// ============================================================================
// Downloads nothing and never becomes ready, so every decision takes its
// fallback. A real engine has the same three methods: see ../../README.md.
export function createEngine() {
    return {
        async load() {
            throw Object.assign(new Error('No decider model is chosen.'), { code: 'NO_MODEL' });
        },
        async decide({ questions }) {
            return questions.map(() => null);
        },
        unload() {},
    };
}
