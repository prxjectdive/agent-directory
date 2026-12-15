// ============================================================================
// AUDIO — TTS worker, STT/Moonshine, PTT, radio command
// ============================================================================
import { sysLog, isMobile } from './core.js';

// DOM refs
const muteStatusText = document.getElementById('mute-status-text');
const commModule     = document.getElementById('comm-module');
const pttBtn         = document.getElementById('btn-ptt');
const chatInput      = document.getElementById('chat-input');

// ============================================================================
// STATE
// ============================================================================
export let isRadioInitialized = false;
export let isMuted            = true;

let audioContext        = null;
let moonshineTranscriber = null;
let moonshineReady      = null;
let moonshineModelLoaded = false;
export let lastMoonshineText = "";
let isPttActive         = false;
let isPttStarting       = false;
let activeMicStream     = null;

let ttsWorker  = null;
let ttsReady   = null;
let ttsQueue   = [];
let ttsPlaying = false;
let ttsCurrentSource = null;
let ttsEpoch     = 0;      // bumped by stopTTS; lines from an older epoch are dropped
let ttsAbort     = null;   // releases the queue when its worker is terminated
let commsRequest = 0;      // invalidates an enable that is still syncing

// ============================================================================
// GETUSMEDIA INTERCEPT — track mic stream for clean release
// ============================================================================
// mediaDevices is absent outside secure contexts (a phone on http://<LAN-IP>)
// and in some webviews. boot.js imports this module, so a throw here is a blank site.
if (navigator.mediaDevices?.getUserMedia) {
    const _originalGetUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async function(constraints) {
        const stream = await _originalGetUserMedia(constraints);
        if (constraints && constraints.audio) activeMicStream = stream;
        return stream;
    };
}

// ============================================================================
// TTS
// ============================================================================
export async function loadTTS() {
    if (ttsReady) return ttsReady;
    ttsReady = new Promise((resolve, reject) => {
        ttsWorker = new Worker('tts-worker.js', { type: 'module' });
        ttsWorker.onmessage = ({ data }) => {
            if (data.type === 'progress') {
                muteStatusText.textContent = `COMMS: SYNC ${data.percent}%`;
            } else if (data.type === 'init_status') {
                muteStatusText.textContent = data.text;
            } else if (data.type === 'ready') {
                resolve(ttsWorker);
            } else if (data.type === 'error') {
                const err = new Error(data.message);
                err.code = data.code;
                reject(err);
                // After init that reject is a no-op — the queue needs telling
                ttsWorker.dispatchEvent(new MessageEvent('audio', { data }));
            } else if (data.type === 'audio') {
                ttsWorker.dispatchEvent(new MessageEvent('audio', { data }));
            }
        };
        ttsWorker.onerror = (e) => {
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
            ttsAbort?.();
        };
        ttsWorker.postMessage({ type: 'init', isMobile });
    });
    return ttsReady;
}

export function stopTTS() {
    ttsQueue = [];
    // ttsPlaying stays set until the loop really exits. The worker can only
    // generate one line at a time, so a second loop must never start beside it.
    ttsEpoch++;
    if (ttsCurrentSource) {
        try { ttsCurrentSource.stop(); } catch(e) {}
        ttsCurrentSource = null;
    }
}

export async function playTTS(text, voice = 'M1', detune = 0) {
    if (!isRadioInitialized || !ttsWorker || isMuted) return;
    // Asterisks mean emphasis, so the words are spoken. X8-G's *glitch* is the one
    // cue that is skipped, along with anything in [brackets].
    const cleanText = text
        .replace(/\[.*?\]/g, '')
        .replace(/\*+glitch(?:es|ing|ed)?\*+/gi, '')
        .replace(/\*/g, '')
        .trim();
    if (!cleanText) return;
    ttsQueue.push({ cleanText, voice, detune });
    if (!ttsPlaying) processTTSQueue();
}

function makeDistortionCurve(amount = 20) {
    const n_samples = 44100;
    const curve     = new Float32Array(n_samples);
    const deg       = Math.PI / 180;
    for (let i = 0; i < n_samples; ++i) {
        const x = (i * 2) / n_samples - 1;
        curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
}

async function processTTSQueue() {
    if (ttsPlaying || ttsQueue.length === 0) return;
    ttsPlaying = true;
    while (ttsQueue.length > 0) {
        const { cleanText, voice, detune } = ttsQueue.shift();
        const epoch = ttsEpoch;
        try {
            if (!audioContext) audioContext = new (window.AudioContext || window.webkitAudioContext)();
            if (audioContext.state === 'suspended') await audioContext.resume();

            const result = await new Promise((resolve, reject) => {
                const handler = ({ data }) => {
                    if (data.type === 'audio') { ttsWorker.removeEventListener('audio', handler); resolve(data); }
                    else if (data.type === 'error') { ttsWorker.removeEventListener('audio', handler); reject(new Error(data.message)); }
                };
                ttsAbort = () => resolve(null);
                ttsWorker.addEventListener('audio', handler);
                ttsWorker.postMessage({ type: 'generate', text: cleanText, voice });
            });

            if (!result || epoch !== ttsEpoch) continue;

            const buffer = audioContext.createBuffer(1, result.audio.length, result.samplingRate);
            buffer.getChannelData(0).set(result.audio);
            const source     = audioContext.createBufferSource();
            source.buffer    = buffer;
            source.detune.value = detune;   // per-agent, in cents; playback rate left at 1.0
            const bandpass   = audioContext.createBiquadFilter();
            bandpass.type    = 'bandpass';
            bandpass.frequency.value = 1500;
            bandpass.Q.value         = 1.0;
            const highpass   = audioContext.createBiquadFilter();
            highpass.type    = 'highpass';
            highpass.frequency.value = 300;
            const lowpass    = audioContext.createBiquadFilter();
            lowpass.type     = 'lowpass';
            lowpass.frequency.value  = 3500;
            const distortion = audioContext.createWaveShaper();
            distortion.curve     = makeDistortionCurve(15);
            distortion.oversample = '4x';
            const gain       = audioContext.createGain();
            gain.gain.value  = 1;
            source.connect(bandpass);
            bandpass.connect(highpass);
            highpass.connect(lowpass);
            lowpass.connect(distortion);
            distortion.connect(gain);
            gain.connect(audioContext.destination);
            ttsCurrentSource = source;
            await new Promise(resolve => { source.onended = resolve; source.start(); });
            ttsCurrentSource = null;
            sysLog('Agent initiated voice transmission.');
        } catch (e) {
            console.error("TTS processing failed:", e);
        }
    }
    ttsPlaying = false;
}

// ============================================================================
// STT / Moonshine
// ============================================================================
// Vendored at 0.1.29 — this used to import @latest straight off a CDN, which
// meant an unreviewed third-party bundle could change under the site at any
// time. The bundle still fetches its own model weights and onnxruntime from
// download.moonshine.ai and jsDelivr at runtime; see SITE-NOTES.md.
export async function loadMoonshine() {
    if (moonshineReady) return moonshineReady;
    moonshineReady = new Promise(async (resolve, reject) => {
        try {
            const Moonshine = await import('./vendor/moonshine.min.js');
            resolve(Moonshine);
        } catch (err) { reject(err); }
    });
    return moonshineReady;
}

// ============================================================================
// RADIO COMMAND
// ============================================================================
export async function handleRadioCommand(enable) {
    // addMessageToChat is provided by chat.js — use custom event to avoid circular dep
    if (enable) {
        if (!isRadioInitialized) {
            sysLog("Operator established comms.", "warn");
            muteStatusText.textContent = "COMMS: SYNCING...";
            muteStatusText.classList.add('enabled');
            muteStatusText.classList.remove('muted');
            const request = ++commsRequest;
            try {
                await loadMoonshine();
                if (request !== commsRequest) return;
                await loadTTS();
                if (request !== commsRequest) return;
                isRadioInitialized = true;
                isMuted            = false;
                commModule.classList.add('active');
                muteStatusText.textContent = "COMMS: ENABLED";
                pttBtn.classList.remove('muted');
                pttBtn.classList.remove('asleep');
                sysLog("Comms link fully operational.", "sys");
                document.dispatchEvent(new CustomEvent('add-system-msg', { detail: { text: "Radio communication enabled.", color: "#a3ffaa" } }));
            } catch (err) {
                if (request !== commsRequest) return;
                // Both loaders cache their promise — clear them so a retry retries
                ttsWorker?.terminate();
                ttsWorker      = null;
                ttsReady       = null;
                moonshineReady = null;
                muteStatusText.textContent = "COMMS: FAIL";
                muteStatusText.classList.add('muted');
                // Operators get the in-world line; the real reason goes to the
                // console, which is where anyone debugging this would look.
                console.error('TTS init failed:', err);
                sysLog(err?.code === 'UNSUPPORTED'
                    ? "Voice link unsupported on this terminal."
                    : "Voice link unavailable.", "err");
            }
        } else {
            isMuted = false;
            muteStatusText.textContent = "COMMS: ENABLED";
            muteStatusText.classList.remove('muted');
            pttBtn.classList.remove('muted');
            sysLog("Operator enabled comms.");
            document.dispatchEvent(new CustomEvent('add-system-msg', { detail: { text: "Radio communication enabled.", color: "#a3ffaa" } }));
        }
    } else {
        isMuted = true;
        commsRequest++;
        stopTTS();
        ttsAbort?.();
        muteStatusText.textContent = "COMMS: DISABLED";
        muteStatusText.classList.add('muted');
        muteStatusText.classList.remove('enabled');
        pttBtn.classList.add('muted');
        pttBtn.classList.remove('asleep');
        commModule.classList.remove('active');

        if (ttsWorker) { ttsWorker.terminate(); ttsWorker = null; }
        ttsReady = null;
        isRadioInitialized = false;

        if (moonshineTranscriber) { try { moonshineTranscriber.stop(); } catch(e) {} moonshineTranscriber = null; }
        if (activeMicStream) { activeMicStream.getTracks().forEach(t => t.stop()); activeMicStream = null; }
        moonshineReady       = null;
        moonshineModelLoaded = false;
        pttBtn.classList.add('asleep');

        sysLog("Operator disabled comms.", "warn");
        document.dispatchEvent(new CustomEvent('add-system-msg', { detail: { text: "Radio communication disabled.", color: "#a3ffaa" } }));
    }
}

// ============================================================================
// PTT
// ============================================================================
export async function handlePttStart() {
    if (!isRadioInitialized || isMuted || isPttStarting || document.body.dataset.waiting === 'true') return;
    isPttStarting = true;
    isPttActive   = true;
    lastMoonshineText = "";
    chatInput.value = "";
    chatInput.placeholder = "[ LISTENING... ]";
    pttBtn.classList.add('active');
    sysLog("Operator initiated voice transmission.");

    try {
        const Moonshine = await loadMoonshine();
        if (!moonshineTranscriber) {
            moonshineTranscriber = new Moonshine.MicrophoneTranscriber("model/base", {
                onPermissionsRequested() { },
                onPermissionsGranted() { },
                onPermissionsDenied() { isPttActive = false; isPttStarting = false; pttBtn.classList.remove('active'); chatInput.placeholder = "ENTER COMMAND OR MESSAGE..."; },
                onModelLoadStarted() { },
                onModelLoadComplete() { moonshineModelLoaded = true; if (!isMuted) muteStatusText.textContent = "COMMS: ENABLED"; },
                onTranscriptionUpdated(text) {
                    if (!isPttActive || isMuted) return;
                    chatInput.value = (lastMoonshineText + " " + text).trim();
                    chatInput.placeholder = chatInput.value ? "ENTER COMMAND OR MESSAGE..." : "[ LISTENING... ]";
                },
                onTranscriptionCommitted(text) {
                    if (!isPttActive || isMuted) return;
                    const sanitized = text.trim().toLowerCase().replace(/[.,!?;:]/g, "");
                    if (sanitized === "clear") {
                        lastMoonshineText = "";
                        chatInput.value   = "[ BUFFER PURGED ]";
                        setTimeout(() => { if (chatInput.value === "[ BUFFER PURGED ]") chatInput.value = ""; }, 800);
                        return;
                    }
                    if (text.trim()) {
                        lastMoonshineText = (lastMoonshineText + " " + text).trim();
                        chatInput.value   = lastMoonshineText;
                    }
                },
            }, false);
        }
        if (typeof moonshineTranscriber.reset === 'function') moonshineTranscriber.reset();
        await moonshineTranscriber.start();
        if (moonshineModelLoaded && !isMuted) muteStatusText.textContent = "COMMS: ENABLED";
    } catch (e) {
        console.error("PTT start failed:", e);
    }

    isPttStarting = false;
    if (!isPttActive) {
        chatInput.placeholder = "ENTER COMMAND OR MESSAGE...";
        if (moonshineTranscriber) { moonshineTranscriber.stop(); moonshineTranscriber = null; }
        if (activeMicStream) { activeMicStream.getTracks().forEach(t => t.stop()); activeMicStream = null; }
    }
}

export const handlePttRelease = () => {
    if (pttBtn.classList.contains('active')) {
        isPttActive = false;
        pttBtn.classList.remove('active');
        if (isPttStarting) return;
        if (moonshineTranscriber) { moonshineTranscriber.stop(); moonshineTranscriber = null; }
        if (activeMicStream) { activeMicStream.getTracks().forEach(t => t.stop()); activeMicStream = null; }
        setTimeout(() => {
            chatInput.placeholder = "ENTER COMMAND OR MESSAGE...";
            const val = chatInput.value.trim();
            if (val && val !== "[ BUFFER PURGED ]") {
                document.dispatchEvent(new CustomEvent('ptt-send'));
            }
        }, 800);
    }
};

// ============================================================================
// PTT EVENT LISTENERS
// ============================================================================
pttBtn.addEventListener('mousedown', handlePttStart);
pttBtn.addEventListener('touchstart', async (e) => { e.preventDefault(); await handlePttStart(); });
window.addEventListener('mouseup', handlePttRelease);
pttBtn.addEventListener('touchend', (e) => { e.preventDefault(); handlePttRelease(); });
// A call, notification or system gesture ends the touch without a touchend
pttBtn.addEventListener('touchcancel', handlePttRelease);
