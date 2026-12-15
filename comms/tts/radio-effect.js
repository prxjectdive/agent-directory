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
