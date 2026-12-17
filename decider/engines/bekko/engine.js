// ============================================================================
// BEKKO — decider engine for Bekko System One v0 68M
// ============================================================================
// Contract in ../../README.md, setup and license in README.md.
import { MODEL_BASE, FILES, CACHE, RUNTIME_BASE, DEVICES } from './config.js';

// Asked after an error, to tell a bad input from a dead session
const PROBE = {
    state: 'probe',
    question: {
        type: 'choice',
        instructions: 'Which is it?',
        options: [{ label: 'a', description: 'one' }, { label: 'b', description: 'two' }],
    },
};

function unsupported(message) {
    return Object.assign(new Error(message), { code: 'UNSUPPORTED' });
}

async function findStored(url) {
    try {
        return await (await caches.open(CACHE)).match(url);
    } catch {
        return undefined;   // storage is blocked
    }
}

async function deleteStored(url) {
    try {
        await (await caches.open(CACHE)).delete(url);
    } catch { /* storage is blocked */ }
}

async function download({ name, bytes }, { signal, onBytes }) {
    const url      = MODEL_BASE + name;
    const stored   = await findStored(url);
    const response = stored ?? await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);

    // Filled in place, so 200 MB isn't held twice. Outside the try: no memory
    // doesn't make a stored copy bad.
    const file = new Uint8Array(bytes);
    try {
        await readInto(file, response, { name, signal, onBytes });
    } catch (err) {
        // The worker never sees these to delete them. A cancel says nothing about the file.
        if (stored && !signal.aborted) await deleteStored(url);
        throw err;
    }
    signal.throwIfAborted();
    return { url, buffer: file.buffer, stored: !!stored };
}

async function readInto(file, response, { name, signal, onBytes }) {
    const reader = response.body.getReader();
    let at = 0;
    for (;;) {
        const { done, value } = await reader.read();
        signal.throwIfAborted();    // a stored file doesn't stop by itself
        if (done) break;
        if (at + value.length > file.length) {
            reader.cancel().catch(() => {});
            throw new Error(`${name}: larger than expected.`);
        }
        file.set(value, at);
        at += value.length;
        onBytes(value.length);
    }
    if (at !== file.length) throw new Error(`${name}: incomplete.`);
}

export function createEngine() {
    const life    = new AbortController();
    const waiting = new Map();
    let worker = null;
    let broken = null;
    let report = null;      // the decider's onLost, once loaded. Until then load() rejects instead.
    let nextId = 0;

    function stop(error) {
        broken ??= error;
        life.abort();
        worker?.terminate();
        worker = null;
        for (const { reject } of waiting.values()) reject(broken);
        waiting.clear();
    }

    function crash(error) {
        if (broken) return;
        stop(error);
        report?.(error);
    }

    function send(type, body, transfer = []) {
        if (!worker) return Promise.reject(broken ?? new Error('Bekko is not loaded.'));
        return new Promise((resolve, reject) => {
            const id = ++nextId;
            waiting.set(id, { resolve, reject });
            worker.postMessage({ id, type, body }, transfer);
        });
    }

    function startWorker() {
        worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
        worker.onerror = (event) => crash(new Error(`Bekko worker failed: ${event.message || 'could not start'}`));
        worker.onmessage = ({ data: { id, result, error } }) => {
            const call = waiting.get(id);
            if (!call) return;
            waiting.delete(id);
            if (error === undefined) call.resolve(result);
            else call.reject(new Error(error));
        };
    }

    // The worker catches what inference throws, so running out of memory arrives as an
    // ordinary error. If it can't answer the probe either, it is gone.
    async function checkAlive(error) {
        if (broken) return;
        try {
            await send('decide', PROBE);
        } catch {
            crash(error);
        }
    }

    return {
        // Sharing a call saves nothing here, and would hold every answer until the last
        maxQuestions: 1,

        async load({ signal, onProgress, onLost }) {
            if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined' || !globalThis.crypto?.subtle) {
                throw unsupported('Bekko needs workers, WebAssembly and a secure context.');
            }
            const cancel = () => stop(new Error('Bekko load cancelled.'));
            signal.addEventListener('abort', cancel);
            try {
                signal.throwIfAborted();
                startWorker();
                // Before the download, since only the worker stores it. Any reply will do,
                // so an older worker.js from the HTTP cache still passes.
                await send('ping').catch(() => {});
                if (broken) throw broken;
                const total = Object.values(FILES).reduce((sum, file) => sum + file.bytes, 0);
                let loaded = 0;
                const onBytes = (count) => onProgress({ loaded: loaded += count, total });
                const get = (file) => download(file, { signal: life.signal, onBytes });
                const [model, vocabulary, tokenizerConfig] = await Promise.all(
                    [FILES.model, FILES.tokenizer, FILES.tokenizerConfig].map(get),
                );
                // Checked over there: hashing copies 200 MB, which froze the page here
                const files = {
                    model:           { ...model, sha256: FILES.model.sha256 },
                    vocabulary:      { ...vocabulary, sha256: FILES.tokenizer.sha256 },
                    tokenizerConfig: { ...tokenizerConfig, sha256: FILES.tokenizerConfig.sha256 },
                };
                const { device } = await send(
                    'load',
                    { runtime: RUNTIME_BASE, devices: DEVICES, cache: CACHE, files },
                    Object.values(files).map(file => file.buffer),
                );
                report = onLost;
                console.info(`Decider: Bekko ready on ${device}.`);
            } catch (err) {
                stop(err);
                throw err;
            } finally {
                signal.removeEventListener('abort', cancel);
            }
        },

        // One pass per question: Bekko reads the instructions together with the state
        async decide({ state, questions }, { signal }) {
            const results = [];
            for (const { type, instructions, options } of questions) {
                // A run can't be interrupted, so a cancel takes effect between questions
                if (signal.aborted) {
                    results.push(null);
                    continue;
                }
                try {
                    results.push(await send('decide', { state, question: { type, instructions, options } }));
                } catch (err) {
                    await checkAlive(err);
                    throw err;
                }
            }
            return results;
        },

        unload() {
            stop(new Error('Bekko was unloaded.'));
        },
    };
}
