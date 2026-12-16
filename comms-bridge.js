// ============================================================================
// COMMS BRIDGE — the only door between the site and comms/
// ============================================================================
// Everything behind this file is replaceable. It is imported dynamically and
// every call is guarded, so comms that are broken, missing or still loading
// cost the operator voice and nothing else. The contract is in comms/README.md.
import { sysLog } from './core.js';

let instance = null;
let loading  = null;

function report(what, err) {
    console.error(`[COMMS] ${what} failed:`, err);
}

// Returns what comms returned, or undefined if it could not. Never throws.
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

// Deliberately not awaited by the site: boot must never wait on comms.
export function connectComms(host) {
    loading = (async () => {
        try {
            const { createComms } = await import('./comms/index.js');
            instance = createComms(host);
        } catch (err) {
            report('startup', err);
            // Don't leave half-built controls on screen
            host.mount?.replaceChildren();
        }
    })();
}

function requestEnabled(on) {
    if (instance) call('setEnabled', on);
    else sysLog('Voice link unavailable.', 'err');
}

export const comms = {
    setEnabled(on) {
        // Stays synchronous once loaded, so the user gesture behind it survives
        if (instance || !loading) requestEnabled(on);
        else loading.then(() => requestEnabled(on));
    },
    isEnabled:    () => call('isEnabled') === true,
    setBusy:      (busy) => { call('setBusy', busy); },
    speak:        (agentId, speech) => { call('speak', agentId, speech); },
    stopSpeaking: () => { call('stopSpeaking'); },
};
