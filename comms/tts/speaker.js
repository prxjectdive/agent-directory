// ============================================================================
// SPEAKER — queue and playback, knows nothing about the engine behind it
// ============================================================================
import { toSpeech } from './speech-text.js';
import { toSpokenNames } from './spoken-names.js';
import { connectRadioEffect, playStatic } from './radio-effect.js';

const RESUME_TIMEOUT_MS = 2000;

export function createSpeaker({ tts, log }) {
    let context = null;
    let current = null;
    let queue   = [];
    let playing = false;
    let epoch   = 0;    // bumped by stop; lines from an older epoch are dropped
    let generating = null;

    function stop() {
        queue = [];
        // `playing` stays set until the loop really exits. Lines play one at a
        // time, so a second loop must never start beside it.
        epoch++;
        generating?.abort();
        if (current) {
            try { current.stop(); } catch { /* already ended */ }
            current = null;
        }
    }

    // iOS only starts audio from inside a tap or key press, so this runs in those
    // and mustn't await anything. iOS can also interrupt audio later, hence each time.
    function unlock() {
        try {
            if (!context || context.state === 'closed') context = new (window.AudioContext || window.webkitAudioContext)();
            if (context.state === 'running') return;
            context.resume().catch(() => {});
            // Older iOS also wants a sound started in the tap
            const silence = context.createBufferSource();
            silence.buffer = context.createBuffer(1, 1, 22050);
            silence.connect(context.destination);
            silence.start();
        } catch (err) {
            console.error('Audio unlock failed:', err);
        }
    }

    // resume() can stay pending for good outside a tap, so it gets a deadline
    async function ensureRunning() {
        if (!context || context.state === 'closed') context = new (window.AudioContext || window.webkitAudioContext)();
        if (context.state === 'running') return;
        await Promise.race([context.resume(), new Promise(resolve => setTimeout(resolve, RESUME_TIMEOUT_MS))]);
        if (context.state !== 'running') throw new Error(`Audio is blocked (${context.state}).`);
    }

    // Push-to-talk is a radio: keying up cuts off whoever is talking. Static only
    // when there was a voice to cut. A line still generating is just dropped.
    function interrupt() {
        const talking = current !== null;
        stop();
        if (talking) playStatic(context);
    }

    function say(parts, voice) {
        const speech = parts.map(({ text, tags }) => ({ text: toSpokenNames(toSpeech(text)), tags }));
        if (!speech.some(part => part.text)) return;
        queue.push({ speech, voice });
        if (!playing) drain();
    }

    async function drain() {
        playing = true;
        while (queue.length > 0) {
            const { speech, voice } = queue.shift();
            const startedIn = epoch;
            try {
                await ensureRunning();
                if (startedIn !== epoch) continue;

                generating = new AbortController();
                const result = await tts.generate(speech, { voice, signal: generating.signal });
                if (!result || startedIn !== epoch) continue;
                await ensureRunning();      // it can be interrupted while generating
                if (startedIn !== epoch) continue;

                log('Agent initiated voice transmission.');
                await play(result);
            } catch (err) {
                if (startedIn !== epoch) continue;
                console.error('TTS processing failed:', err);
                log('Agent voice transmission lost.', 'err');
            }
        }
        playing = false;
    }

    async function play({ audio, samplingRate }) {
        const buffer = context.createBuffer(1, audio.length, samplingRate);
        buffer.getChannelData(0).set(audio);
        const source = context.createBufferSource();
        source.buffer = buffer;
        connectRadioEffect(context, source);
        await new Promise(resolve => {
            // stop() resolves this itself: suspended audio never fires onended
            current = { stop() { resolve(); source.stop(); } };
            source.onended = resolve;
            source.start();
        });
        current = null;
    }

    return { say, stop, interrupt, unlock };
}
