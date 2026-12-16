// ============================================================================
// COMMS — public entry point and on/off lifecycle
// ============================================================================
// Nothing in comms/ imports from outside comms/. Whatever it needs from the site
// arrives through `host`; see README.md for both sides of the contract.
import { createUI } from './ui.js';
import { createPushToTalk } from './push-to-talk.js';
import { createSpeaker } from './tts/speaker.js';
import { getVoice } from './voices.js';
// The engine choices. Swapping an engine starts and ends with these two lines.
import { createTTSEngine } from './tts/fish/engine.js';
import { createSTTEngine } from './stt/fish/engine.js';

// Supertonic, the engine before Fish, left ~380 MB in each visitor's browser
function deleteRetiredCache() {
    try {
        globalThis.caches?.delete('supertonic-3-v1').catch(() => {});
    } catch { /* storage is blocked, so there is nothing to delete */ }
}

export function createComms(host) {
    deleteRetiredCache();
    const ui      = createUI(host.mount);
    const tts     = createTTSEngine({ send: host.requestSpeech });
    const stt     = createSTTEngine({ send: host.requestTranscription });
    const speaker = createSpeaker({ tts, log: host.log });

    let enabled = false;
    let request = 0;    // invalidates an enable that is still syncing

    const ptt = createPushToTalk({ stt, ui, host, isEnabled: () => enabled, onPress: speaker.interrupt });
    ui.onPushToTalk(ptt.press, ptt.release);
    // Replies play long after the tap that caused them. Not touchstart: iOS doesn't
    // count it as a gesture.
    for (const type of ['touchend', 'click', 'keydown']) {
        document.addEventListener(type, () => { if (enabled) speaker.unlock(); }, true);
    }

    // A reply or transcript can still be in flight when comms come on
    function showEnabled() {
        ui.showEnabled();
        ui.setBusy(host.isBusy() || ptt.isTranscribing());
    }

    function unloadEngines() {
        tts.unload();
        stt.unload();
    }

    async function enable() {
        speaker.unlock();   // before any await, while still inside the operator's gesture
        if (enabled) {
            showEnabled();
            host.log('Operator enabled comms.');
            host.announce(true);
            return;
        }

        host.log('Operator established comms.', 'warn');
        ui.showSyncing();
        const thisRequest = ++request;
        try {
            await stt.load();
            if (thisRequest !== request) return;
            await tts.load({ isMobile: host.isMobile(), onStatus: ui.setStatus });
            if (thisRequest !== request) return;
            enabled = true;
            showEnabled();
            host.log('Comms link fully operational.', 'sys');
            host.announce(true);
        } catch (err) {
            if (thisRequest !== request) return;
            // An engine may cache a failed load, so unload or a retry won't retry
            unloadEngines();
            ui.showFailed();
            // Operators get the in-world line; the real reason goes to the
            // console, which is where anyone debugging this would look.
            console.error('Comms init failed:', err);
            host.log(err?.code === 'UNSUPPORTED'
                ? 'Voice link unsupported on this terminal.'
                : 'Voice link unavailable.', 'err');
        }
    }

    function disable() {
        enabled = false;
        request++;
        speaker.stop();
        ptt.cancel();       // before showDisabled, which has the last word on the button and status
        ui.showDisabled();
        unloadEngines();
        host.log('Operator disabled comms.', 'warn');
        host.announce(false);
    }

    return {
        setEnabled: (on) => (on ? enable() : disable()),
        isEnabled:  () => enabled,
        setBusy(busy) {
            if (enabled) ui.setBusy(busy || ptt.isTranscribing());
        },
        speak(agentId, speech) {
            const voice = getVoice(agentId);
            if (enabled && voice) speaker.say(speech, voice);
        },
        stopSpeaking: speaker.stop,
    };
}
