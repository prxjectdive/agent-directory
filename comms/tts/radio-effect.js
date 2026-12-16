// ============================================================================
// RADIO EFFECT — the comms sound, independent of which engine made the voice
// ============================================================================
function makeDistortionCurve(amount) {
    const samples = 44100;
    const curve   = new Float32Array(samples);
    const deg     = Math.PI / 180;
    for (let i = 0; i < samples; ++i) {
        const x = (i * 2) / samples - 1;
        curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
}

const STATIC_SECONDS = 0.3;
const STATIC_PITCH   = 500;     // Hz, where the noise is centered
const STATIC_TOP     = 900;     // Hz, the hiss is rolled off above this
const STATIC_LEVEL   = 0.17;    // under the voices on purpose

// The burst when the operator keys over an agent
export function playStatic(context) {
    const buffer  = context.createBuffer(1, Math.round(context.sampleRate * STATIC_SECONDS), context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) {
        const fade = Math.min(1, i / 96, 4 * (1 - i / samples.length));     // no click at either end
        samples[i] = (Math.random() * 2 - 1) * STATIC_LEVEL * fade;
    }
    const source = context.createBufferSource();
    source.buffer = buffer;

    const band = context.createBiquadFilter();
    band.type  = 'bandpass';
    band.frequency.value = STATIC_PITCH;
    band.Q.value         = 0.8;

    const top = context.createBiquadFilter();
    top.type  = 'lowpass';
    top.frequency.value = STATIC_TOP;
    top.Q.value         = 0.7;

    source.connect(band);
    band.connect(top);
    top.connect(context.destination);
    source.start();
}

export function connectRadioEffect(context, source) {
    const bandpass = context.createBiquadFilter();
    bandpass.type  = 'bandpass';
    bandpass.frequency.value = 1500;
    bandpass.Q.value         = 1.0;

    const highpass = context.createBiquadFilter();
    highpass.type  = 'highpass';
    highpass.frequency.value = 300;

    const lowpass = context.createBiquadFilter();
    lowpass.type  = 'lowpass';
    lowpass.frequency.value = 3500;

    const distortion = context.createWaveShaper();
    distortion.curve      = makeDistortionCurve(15);
    distortion.oversample = '4x';

    const gain = context.createGain();
    gain.gain.value = 1;

    source.connect(bandpass);
    bandpass.connect(highpass);
    highpass.connect(lowpass);
    lowpass.connect(distortion);
    distortion.connect(gain);
    gain.connect(context.destination);
}
