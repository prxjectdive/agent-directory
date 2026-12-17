// ============================================================================
// RUNNER — queue and batching, knows nothing about the engine behind it
// ============================================================================
// One engine call at a time. Questions waiting on the same state share a call, up
// to the engine's maxQuestions. A call's answers all arrive when it ends, so an
// engine that gains nothing from sharing sets 1 and each arrives as it finishes.
const MAX_QUESTIONS   = 16;
const CANCEL_GRACE_MS = 5000;   // how long a cancelled call has to let go
const HUNG = Symbol('hung');

export function createRunner(engine, { onHung }) {
    const perCall = engine.maxQuestions >= 1 ? Math.min(engine.maxQuestions, MAX_QUESTIONS) : MAX_QUESTIONS;
    let queue   = [];
    let active  = null;
    let running = false;
    let stopped = false;

    function ask(question, state, signal) {
        return new Promise(resolve => {
            if (stopped || signal.aborted) { resolve(null); return; }
            const job = { question, state, done: false };
            const cancel = () => {
                job.finish(null);
                queue = queue.filter(waiting => waiting !== job);
                // The call is only dropped once nobody in it is waiting
                if (active?.batch.includes(job) && active.batch.every(member => member.done)) active.call.abort();
            };
            job.finish = (value) => {
                job.done = true;
                signal.removeEventListener('abort', cancel);
                resolve(value);
            };
            signal.addEventListener('abort', cancel);
            queue.push(job);
            if (!running) drain();
        });
    }

    async function drain() {
        running = true;
        await null;     // lets everything asked in the same tick share a call
        while (queue.length && !stopped) {
            const { state } = queue[0];
            const batch = queue.filter(job => job.state === state).slice(0, perCall);
            queue = queue.filter(job => !batch.includes(job));
            await run(batch, state);
        }
        running = false;
    }

    async function run(batch, state) {
        const call = new AbortController();
        active = { batch, call };
        let grace;
        const hung = new Promise(resolve => call.signal.addEventListener('abort', () => {
            grace = setTimeout(() => resolve(HUNG), CANCEL_GRACE_MS);
        }));
        try {
            const questions = batch.map(job => job.question);
            const results = await Promise.race([engine.decide({ state, questions }, { signal: call.signal }), hung]);
            if (results === HUNG) {
                // A stuck call would otherwise hold the queue until reload
                if (!stopped) onHung();
                return;
            }
            if (call.signal.aborted) return;
            if (!Array.isArray(results) || results.length !== batch.length) {
                throw new Error('The engine must return one result per question.');
            }
            batch.forEach((job, i) => job.finish(results[i]));
        } catch (err) {
            if (!call.signal.aborted) console.error('Decider engine failed:', err);
        } finally {
            clearTimeout(grace);
            active = null;
            for (const job of batch) if (!job.done) job.finish(null);
        }
    }

    function stop() {
        stopped = true;
        for (const job of [...queue, ...(active?.batch ?? [])]) job.finish(null);
        queue = [];
        active?.call.abort();
    }

    return { ask, stop };
}
