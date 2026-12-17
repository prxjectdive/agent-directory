// ============================================================================
// DECIDER BRIDGE — the only door between the site and decider/
// ============================================================================
// Everything behind this file is replaceable. It is imported dynamically and
// every decision has a fallback and a deadline that are kept here, so a decider
// that is broken, missing, off or stuck costs the site its answer and nothing
// else. The contract is in decider/README.md.
//
// No imports, so any module can use this. Errors go to the console, never
// sysLog: a log line can set off a VALA breadcrumb, which is an API request.

const TIMEOUT_MS = 2000;

let instance = null;
let loading  = null;
let unloads  = 0;           // so a load can tell it was cancelled during startup
const specs  = new Map();   // kept here, because systems define before the decider arrives

function report(what, err) {
    console.error(`[DECIDER] ${what} failed:`, err);
}

// Returns what the decider returned, or undefined if it could not. Never throws.
function call(method, ...args) {
    if (!instance) return undefined;
    try {
        const result = instance[method](...args);
        if (result instanceof Promise) result.catch(err => report(method, err));
        return result;
    } catch (err) {
        report(method, err);
        return undefined;
    }
}

// Deliberately not awaited by the site: boot must never wait on the decider.
export function connectDecider(host) {
    loading = (async () => {
        try {
            const { createDecider } = await import('./decider/index.js');
            instance = createDecider(host);
            for (const spec of specs.values()) call('register', spec);
        } catch (err) {
            report('startup', err);
        }
    })();
}

// Always resolves, by the deadline at the latest
async function ask({ id, fallback, timeoutMs }, state, outer) {
    const unanswered = { value: fallback, confidence: 0, decided: false };
    if (!instance || outer?.aborted) return unanswered;

    const request = new AbortController();
    const cancel  = () => request.abort();
    const gaveUp  = new Promise(resolve => request.signal.addEventListener('abort', () => resolve(null)));
    const timer   = setTimeout(cancel, timeoutMs);
    try {
        outer?.addEventListener('abort', cancel);
        const answer = await Promise.race([instance.decide(id, state, { signal: request.signal }), gaveUp]);
        return answer ? { value: answer.value, confidence: answer.confidence, decided: true } : unanswered;
    } catch (err) {
        report(id, err);
        return unanswered;
    } finally {
        clearTimeout(timer);
        outer?.removeEventListener?.('abort', cancel);
    }
}

function define(system, name, spec) {
    const id        = `${system}.${name}`;
    const fallback  = spec?.fallback ?? null;
    const timeoutMs = spec?.timeoutMs > 0 ? spec.timeoutMs : TIMEOUT_MS;

    if (specs.has(id)) {
        report(id, new Error('Already defined. Define once, when the module loads.'));
        return async () => ({ value: fallback, confidence: 0, decided: false });
    }
    const entry = { ...spec, id };
    specs.set(id, entry);
    call('register', entry);
    return (state, options) => ask({ id, fallback, timeoutMs }, state, options?.signal);
}

export const decider = {
    // What a system gets: the power to define and ask its own decisions, and nothing else
    connect: (system) => Object.freeze({ define: (name, spec) => define(system, name, spec) }),

    // For the site. Systems never manage the model.
    async load(options) {
        const asked = unloads;
        await loading;
        if (asked !== unloads) return false;
        try {
            return (await instance?.load(options)) === true;
        } catch (err) {
            report('load', err);
            return false;
        }
    },
    unload: () => {
        unloads++;
        call('unload');
    },
    status: () => call('status') ?? 'off',
    list:   () => call('list') ?? [],
};
