// ============================================================================
// SUPERTONIC — local TTS engine, the main-thread half of worker.js
// ============================================================================
export function createTTSEngine() {
    let worker  = null;
    let ready   = null;
    let pending = null;     // the worker generates one line at a time

    // Resolves the line in flight with null so the queue is not left waiting
    function abort() {
        pending?.resolve(null);
        pending = null;
    }

    function load({ isMobile, onStatus }) {
        if (ready) return ready;
        ready = new Promise((resolve, reject) => {
            worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
            worker.onmessage = ({ data }) => {
                if (data.type === 'progress') {
                    onStatus(`COMMS: SYNC ${data.percent}%`);
                } else if (data.type === 'init_status') {
                    onStatus(data.text);
                } else if (data.type === 'ready') {
                    resolve();
                } else if (data.type === 'audio') {
                    pending?.resolve(data);
                    pending = null;
                } else if (data.type === 'error') {
                    const err = new Error(data.message);
                    err.code = data.code;
                    reject(err);
                    // After init that reject is a no-op, so fail the line as well
                    pending?.reject(err);
                    pending = null;
                }
            };
            worker.onerror = (e) => {
                // A module worker whose import graph is refused fails with an empty
                // error event — no message, no filename — and raises no
                // securitypolicyviolation on the document, because the worker never
                // runs to report one. That signature is what a missing worker-src
                // entry looks like, and it is otherwise undiagnosable, so name it.
                if (!e.message) {
                    console.error(
                        '[TTS] Worker failed to load and reported no detail. If a dependency was ' +
                        'added, check that its origin is listed in worker-src in index.html — Chrome ' +
                        'checks a module worker\'s entire static import graph against that directive, ' +
                        'not just the worker URL.'
                    );
                }
                reject(e);
                abort();
            };
            worker.postMessage({ type: 'init', isMobile });
        });
        return ready;
    }

    function generate(text, voice) {
        return new Promise((resolve, reject) => {
            pending = { resolve, reject };
            worker.postMessage({ type: 'generate', text, voice });
        });
    }

    function unload() {
        abort();
        worker?.terminate();
        worker = null;
        ready  = null;
    }

    return { load, generate, unload };
}
