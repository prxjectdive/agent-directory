// ============================================================================
// BEKKO WORKER — runs the model off the main thread
// ============================================================================
// Makes no requests except for its own runtime (Cache Storage is local). The page's
// CSP doesn't reach inside a worker, so the model is downloaded by engine.js, where
// connect-src applies.
import { buildInput, softmax, TASKS, PAD } from './format.js';

let ort       = null;
let session   = null;
let tokenizer = null;
let device    = null;

async function verify(name, buffer, expected) {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
    const actual = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
    if (actual !== expected) throw new Error(`${name}: checksum mismatch.`);
}

// A file is only stored once it's verified, and a bad stored one is dropped
async function verifyAndStore(files, cacheName) {
    let cache = null;
    try {
        cache = await caches.open(cacheName);
    } catch { /* storage is blocked, so it downloads each time */ }

    for (const [name, { url, buffer, stored, sha256 }] of Object.entries(files)) {
        try {
            await verify(name, buffer, sha256);
        } catch (err) {
            if (stored) await cache?.delete(url).catch(() => {});
            throw err;
        }
        if (stored || !cache) continue;
        try {
            await cache.put(url, new Response(buffer));
        } catch { /* no room, so it downloads next time */ }
    }
}

async function load({ runtime, devices, cache, files }) {
    await verifyAndStore(files, cache);
    const model           = files.model.buffer;
    const vocabulary      = files.vocabulary.buffer;
    const tokenizerConfig = files.tokenizerConfig.buffer;
    const [ortModule, { Tokenizer }] = await Promise.all([
        import(`${runtime}ort.webgpu.min.mjs`),
        import(`${runtime}tokenizers.min.mjs`),
    ]);
    ort = ortModule;
    ort.env.wasm.numThreads = 1;    // more needs headers GitHub Pages can't send
    ort.env.wasm.wasmPaths = {
        mjs:  `${runtime}ort-wasm-simd-threaded.asyncify.mjs`,
        wasm: `${runtime}ort-wasm-simd-threaded.asyncify.wasm`,
    };
    const parse = (buffer) => JSON.parse(new TextDecoder().decode(buffer));
    tokenizer = new Tokenizer(parse(vocabulary), parse(tokenizerConfig));

    let error = new Error('No device is available.');
    for (device of devices) {
        try {
            if (device === 'webgpu' && !await navigator.gpu?.requestAdapter()) continue;
            session = await ort.InferenceSession.create(new Uint8Array(model), {
                executionProviders: device === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'],
                logSeverityLevel: 3,
            });
            // The first run builds the GPU programs, which would eat a caller's deadline
            await answer('warm up', {
                type: 'choice',
                instructions: 'Which is it?',
                options: [{ label: 'a', description: 'one' }, { label: 'b', description: 'two' }],
            });
            return { device };
        } catch (err) {
            error = err;
            await session?.release();
            session = null;
        }
    }
    throw error;
}

function pad(rows) {
    const width = Math.max(...rows.map(row => row.length));
    const ids   = new BigInt64Array(rows.length * width).fill(BigInt(PAD));
    const mask  = new Uint8Array(ids.length);
    rows.forEach((row, y) => row.forEach((id, x) => {
        ids[y * width + x]  = BigInt(id);
        mask[y * width + x] = 1;
    }));
    const dims = [rows.length, width];
    return [new ort.Tensor('int64', ids, dims), new ort.Tensor('bool', mask, dims)];
}

// Every option goes in one pass, sharing the query
async function run(query, candidates, column) {
    const [prefix_ids, prefix_mask] = pad([query]);
    const [doc_ids, doc_mask]       = pad(candidates);
    const owners = new ort.Tensor('int64', new BigInt64Array(candidates.length), [candidates.length]);
    const { logits } = await session.run({ prefix_ids, prefix_mask, doc_ids, doc_mask, owners });
    const [rows, columns] = logits.dims;
    if (rows !== candidates.length || columns !== TASKS.length) throw new Error('Unexpected model output.');
    return candidates.map((_, i) => Number(logits.data[i * columns + column]));
}

async function answer(state, question) {
    const input = buildInput(tokenizer, device, state, question);
    if (!input) return null;
    const { query, candidates, column } = input;
    return softmax(await run(query, candidates, column));
}

const HANDLERS = {
    ping:   () => true,
    load,
    decide: ({ state, question }) => answer(state, question),
};

self.onmessage = async ({ data: { id, type, body } }) => {
    try {
        const result = await HANDLERS[type](body);
        self.postMessage({ id, result });
    } catch (err) {
        self.postMessage({ id, error: String(err?.message ?? err) });
    }
};
