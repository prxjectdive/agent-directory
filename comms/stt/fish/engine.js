// ============================================================================
// FISH — batch STT engine (Transcribe 2 Pro on OpenRouter)
// ============================================================================
// Records while push-to-talk is held and uploads once on release. Where the
// request goes and whose key pays are the site's business: `send` is
// host.requestTranscription, so this folder never sees a key.
const MODEL = 'fish-audio/transcribe-2-pro:free';
const BITRATE = 64000;
const MIN_RECORDING_MS = 300;   // a tap isn't worth a request
const TIMEOUT_MS = 45000;
const RECORDING_TYPES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];

function failure(code, message) {
    return Object.assign(new Error(message), { code });
}

function formatOf(mimeType) {
    if (mimeType.includes('mp4')) return 'm4a';
    return mimeType.includes('ogg') ? 'ogg' : 'webm';
}

function toBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        // The MIME type can hold commas and semicolons, so split on the marker
        reader.onload  = () => resolve(reader.result.slice(reader.result.indexOf('base64,') + 7));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

async function openMic() {
    try {
        return await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
        if (err.name === 'NotAllowedError' || err.name === 'SecurityError') throw failure('DENIED', err.message);
        if (err.name === 'NotFoundError') throw failure('UNSUPPORTED', err.message);
        throw err;
    }
}

export function createSTTEngine({ send }) {
    async function transcribe(blob, signal) {
        const request = new AbortController();
        const cancel  = () => request.abort();
        signal.addEventListener('abort', cancel);
        const timeout = setTimeout(cancel, TIMEOUT_MS);
        try {
            const body = {
                model: MODEL,
                input_audio: { data: await toBase64(blob), format: formatOf(blob.type) },
            };
            // Also covers a cancel that landed while the audio was being encoded
            if (signal.aborted) return '';
            const res  = await send(body, request.signal);
            const data = await res.json().catch(() => null);
            if (!res.ok || typeof data?.text !== 'string') {
                throw new Error(`Transcription failed: HTTP ${res.status} ${data?.error?.message ?? ''}`);
            }
            return data.text;
        } finally {
            clearTimeout(timeout);
            signal.removeEventListener('abort', cancel);
        }
    }

    // Resolves once the mic is recording. Aborting the signal releases the mic
    // and drops any upload, at whatever point it lands.
    async function record({ signal }) {
        // Absent outside secure contexts and in some webviews. Checked here rather
        // than in load() so those browsers still get the agents' voices.
        if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
            throw failure('UNSUPPORTED', 'Recording is not available in this browser.');
        }
        const mimeType = RECORDING_TYPES.find(type => MediaRecorder.isTypeSupported(type));
        if (!mimeType) throw failure('UNSUPPORTED', 'No supported recording format.');

        const stream = await openMic();
        const releaseMic = () => stream.getTracks().forEach(track => track.stop());
        try {
            if (signal.aborted) throw failure('CANCELLED', 'Recording cancelled.');

            const recorder = new MediaRecorder(stream, { mimeType, audioBitsPerSecond: BITRATE });
            const chunks   = [];
            let recordingError = null;
            recorder.ondataavailable = (e) => chunks.push(e.data);
            recorder.onerror = (e) => { recordingError = e.error ?? new Error('Recording failed.'); };
            // Registered now: the recorder stops by itself if the mic is unplugged
            const stopped = new Promise(resolve => { recorder.onstop = resolve; });

            recorder.start();
            const startedAt = performance.now();
            const end = () => {
                if (recorder.state !== 'inactive') recorder.stop();
            };
            signal.addEventListener('abort', () => { end(); releaseMic(); }, { once: true });

            return {
                async stop() {
                    const length = performance.now() - startedAt;
                    end();
                    await stopped;
                    releaseMic();
                    if (signal.aborted) return '';
                    if (recordingError) throw recordingError;

                    const blob = new Blob(chunks, { type: recorder.mimeType || mimeType });
                    if (length < MIN_RECORDING_MS || !blob.size) return '';
                    return transcribe(blob, signal);
                },
            };
        } catch (err) {
            releaseMic();
            throw err;
        }
    }

    // Nothing to download or free. A local engine would use these.
    return { load: async () => {}, record, unload() {} };
}
