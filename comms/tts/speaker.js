// ============================================================================
// SPEAKER — queue and playback, knows nothing about the engine behind it
// ============================================================================
import { toSpeech } from './speech-text.js';
import { connectRadioEffect } from './radio-effect.js';

export function createSpeaker({ tts, log }) {
    let context = null;
    let current = null;
    let queue   = [];
    let playing = false;
    let epoch   = 0;    // bumped by stop; lines from an older epoch are dropped

    function stop() {
        queue = [];
        // `playing` stays set until the loop really exits. The engine handles one
        // line at a time, so a second loop must never start beside it.
        epoch++;
        if (current) {
            try { current.stop(); } catch { /* already ended */ }
            current = null;
        }
    }

    function say(text, { voice, detune }) {
        const speech = toSpeech(text);
        if (!speech) return;
        queue.push({ speech, voice, detune });
        if (!playing) drain();
    }

    async function drain() {
        playing = true;
        while (queue.length > 0) {
            const { speech, voice, detune } = queue.shift();
            const startedIn = epoch;
            try {
                if (!context) context = new (window.AudioContext || window.webkitAudioContext)();
                if (context.state === 'suspended') await context.resume();

                const result = await tts.generate(speech, voice);
                if (!result || startedIn !== epoch) continue;

                await play(result, detune);
                log('Agent initiated voice transmission.');
            } catch (err) {
                console.error('TTS processing failed:', err);
            }
        }
        playing = false;
    }

    async function play({ audio, samplingRate }, detune) {
        const buffer = context.createBuffer(1, audio.length, samplingRate);
        buffer.getChannelData(0).set(audio);
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.detune.value = detune;   // per-agent, in cents; playback rate left at 1.0
        connectRadioEffect(context, source);
        current = source;
        await new Promise(resolve => { source.onended = resolve; source.start(); });
        current = null;
    }

    return { say, stop };
}
