// ============================================================================
// BEKKO CONFIG — which files this engine uses and where they come from
// ============================================================================
// Pinned by revision and checksum. The weights have no license of their own, so
// they are fetched from the author's repo and never copied into the site.
export const MODEL_BASE = 'https://huggingface.co/hotchpotch/bekko-system-one-v0-68m/resolve/ab7685f23e5edbc1acb12ced4f2c4e12591efa69/onnx_browser/';

export const FILES = {
    model: {
        name: 'model.onnx',
        bytes: 196342909,
        sha256: '3b121d68a67f9678a1272a08f24dd2ccffb276f92f39a3f77953b30290cbc3e1',
    },
    tokenizer: {
        name: 'tokenizer.json',
        bytes: 3583327,
        sha256: 'dd8374bb8bd74c2112989a24697e0ba494c6258ed758c0701a62957e67d38cea',
    },
    tokenizerConfig: {
        name: 'tokenizer_config.json',
        bytes: 124,
        sha256: '6459575245dbb8f85afefb89547b4a0c88b45934810483c806f885b1a5ad801d',
    },
};

// Cache Storage, because Firefox's HTTP cache won't keep a file over 50 MB. FAILSAFE
// removes whatever starts with prxjectdive-decider-.
export const CACHE = 'prxjectdive-decider-bekko';

// Where the worker finds the two libraries. See README.md for the files.
export const RUNTIME_BASE = new URL('./vendor/', import.meta.url).href;

// Tried in order. 'webgpu' is left out on purpose: this model waits on the GPU 43
// times a run, and Firefox takes 100 ms over each wait, so one decision took 4.3 s.
// CPU takes about 0.3 s in both Firefox and Chrome.
export const DEVICES = ['wasm'];
