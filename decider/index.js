// ============================================================================
// DECIDER — public entry point and model lifecycle
// ============================================================================
// Nothing in decider/ imports from outside decider/. Whatever it needs from the
// site arrives through `host`; see README.md for both sides of the contract.
import { createDecision, readAnswer } from './decision.js';
import { createRunner } from './runner.js';
// The engine choice. Swapping a model starts and ends with this line.
import { createEngine } from './engines/bekko/engine.js';

function release(engine) {
    try {
        Promise.resolve(engine?.unload()).catch(err => console.error('Decider unload failed:', err));
    } catch (err) {
        console.error('Decider unload failed:', err);
    }
}

export function createDecider(host) {
    const decisions = new Map();

    let status  = 'off';    // off, loading, ready, failed
    let engine  = null;
    let runner  = null;
    let pending = null;     // the load in flight
    let retried = false;    // a crash gets one reload for each load() that was asked for

    function unload() {
        pending?.attempt.abort();
        pending = null;
        runner?.stop();
        release(engine);
        engine = runner = null;
        status = 'off';
    }

    // It crashed or stopped answering. One reload, so a model this device can't hold doesn't loop.
    function lose(lost, reason) {
        if (lost !== engine) return;    // already replaced or unloaded
        console.error('Decider engine lost:', reason);
        unload();
        if (retried) {
            status = 'failed';
            return;
        }
        retried = true;
        begin();
    }

    // Each load gets its own engine, so one abandoned mid-load can't disturb the next
    async function start(attempt, onProgress) {
        let next = null;
        try {
            await null;     // so `pending` is set before anything here can fail
            if (attempt.signal.aborted) return false;
            next = createEngine();
            await next.load({
                isMobile: host.isMobile(),
                signal:   attempt.signal,
                onProgress,
                onLost:   (reason) => lose(next, reason),
            });
            if (attempt.signal.aborted) {
                release(next);
                return false;
            }
            engine  = next;
            runner  = createRunner(engine, { onHung: () => lose(next, 'it ignored a cancel') });
            status  = 'ready';
            pending = null;
            return true;
        } catch (err) {
            release(next);
            if (attempt.signal.aborted) return false;
            pending = null;
            // No model chosen is a state, not a fault
            status = err?.code === 'NO_MODEL' ? 'off' : 'failed';
            if (status === 'failed') console.error('Decider load failed:', err);
            return false;
        }
    }

    function load({ onProgress = () => {} } = {}) {
        if (runner) return Promise.resolve(true);
        if (pending) return pending.done;
        retried = false;
        return begin(onProgress);
    }

    function begin(onProgress = () => {}) {
        const attempt = new AbortController();
        status  = 'loading';
        pending = { attempt, done: start(attempt, onProgress) };
        return pending.done;
    }

    return {
        load,
        unload,
        status: () => status,
        register(spec) {
            const decision = createDecision(spec);
            decisions.set(decision.question.id, decision);
        },
        list: () => [...decisions.values()],
        // null means no answer, and the bridge gives the caller its fallback
        async decide(id, state, { signal }) {
            const decision = decisions.get(id);
            // While loading too: a download is far longer than anything should wait
            if (!decision || !runner) return null;
            if (typeof state !== 'string') throw new Error('The state must be a string.');
            if (!state.trim()) return null;
            const probabilities = await runner.ask(decision.question, state, signal);
            return probabilities ? readAnswer(decision, probabilities) : null;
        },
    };
}
