// ============================================================================
// NONE — an engine with no model, for switching the decider off
// ============================================================================
// Downloads nothing and never becomes ready, so every decision takes its
// fallback. A real engine has the same three methods: see ../../README.md.
export function createEngine() {
    return {
        async load() {
            throw Object.assign(new Error('The none engine has no model.'), { code: 'NO_MODEL' });
        },
        async decide({ questions }) {
            return questions.map(() => null);
        },
        unload() {},
    };
}
