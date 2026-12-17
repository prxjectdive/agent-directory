// ============================================================================
// PUSH TO TALK — hold to record, release to transcribe and send
// ============================================================================
// One message at a time, from press until its transcript is handed over. The
// agent it goes to is fixed at press (see dictation.begin in README.md).
import { toMessage } from './stt/transcript-text.js';
import { createNameSense } from './stt/name-sense.js';

const MAX_RECORDING_MS = 60000;     // the Worker's size cap assumes this
const FAILURES = {
    DENIED:      'Microphone access denied.',
    UNSUPPORTED: 'Voice input unsupported on this terminal.',
};
const LOST = 'Voice transmission lost.';

export function createPushToTalk({ stt, ui, host, isEnabled, onPress }) {
    const settleNames = createNameSense(host.decider);
    let current = null;

    function finish(take) {
        current = null;
        clearTimeout(take.limit);
        take.abort.abort();
        ui.setPressed(false);
        ui.showIdle();
        if (take.transcribing) ui.setBusy(host.isBusy());
    }

    function fail(take, err) {
        finish(take);
        console.error('Voice input failed:', err);
        const reason = FAILURES[err?.code] ?? LOST;
        host.log(reason, 'err');
        take.message.fail(reason);
    }

    function cancel() {
        const take = current;
        if (!take) return;
        finish(take);
        take.message.cancel();
    }

    async function press() {
        if (!isEnabled() || current) return;
        const message = host.dictation.begin();
        if (!message) return;

        const take = { message, abort: new AbortController(), recording: null, transcribing: false, limit: null };
        current = take;
        ui.setPressed(true);
        // Before the mic opens: echo cancellation mangles speech recorded over playback
        onPress();
        host.log('Operator initiated voice transmission.');

        try {
            const recording = await stt.record({ signal: take.abort.signal });
            if (current !== take) return;   // let go or disabled before the mic opened
            take.recording = recording;
            take.limit = setTimeout(release, MAX_RECORDING_MS);
            ui.showListening();
        } catch (err) {
            if (current === take) fail(take, err);
        }
    }

    async function release() {
        const take = current;
        if (!take || take.transcribing) return;
        if (!take.recording) { cancel(); return; }

        take.transcribing = true;
        clearTimeout(take.limit);
        ui.setPressed(false);
        ui.setBusy(true);
        ui.showTranscribing();

        try {
            const cleaned = toMessage(await take.recording.stop());
            if (current !== take) return;   // disabled meanwhile
            const text = await settleNames(cleaned, take.abort.signal);
            if (current !== take) return;
            finish(take);
            if (text) {
                take.message.send(text);
            } else {
                host.log('No speech detected.', 'warn');
                take.message.cancel();
            }
        } catch (err) {
            if (current === take) fail(take, err);
        }
    }

    return { press, release, cancel, isTranscribing: () => current?.transcribing === true };
}
