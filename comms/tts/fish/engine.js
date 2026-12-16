// ============================================================================
// FISH — TTS engine (S3 Pro on OpenRouter)
// ============================================================================
// Every line carries the agent's master clip, which is what holds the voice
// steady. Where the request goes and whose key pays are the site's business:
// `send` is host.requestSpeech. The Worker fetches the master itself, so the
// browser only downloads and uploads one when the operator's own key is in use.
import { toFishText } from './fish-text.js';

const MODEL = 'fish-audio/s3-pro:free';
const TIMEOUT_MS = 45000;

function toBase64(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload  = () => resolve(reader.result.slice(reader.result.indexOf('base64,') + 7));
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(blob);
    });
}

async function fetchFile(url, signal) {
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res;
}

// An offline context decodes without needing a user gesture
function decode(bytes) {
    const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const context = new Offline(1, 1, 44100);
    // Callbacks, because older Safari returns no promise. Where there is one,
    // it rejects as well and has to be caught.
    return new Promise((resolve, reject) => { context.decodeAudioData(bytes, resolve, reject)?.catch(reject); });
}

export function createTTSEngine({ send }) {
    let references = new Map();

    async function getReferences(voice, signal) {
        if (references.has(voice.id)) return references.get(voice.id);
        const [audio, transcript] = await Promise.all([
            fetchFile(voice.audio, signal).then(res => res.blob()),
            fetchFile(voice.transcript, signal).then(res => res.text()),
        ]);
        const parts = [
            { type: 'input_audio', input_audio: { data: await toBase64(audio), format: 'mp3' } },
            { type: 'text', text: transcript.trim() },
        ];
        references.set(voice.id, parts);
        return parts;
    }

    async function generate(speech, { voice, signal }) {
        const input = toFishText(speech);
        if (!input || signal.aborted) return null;

        const request = new AbortController();
        const cancel  = () => request.abort();
        signal.addEventListener('abort', cancel);
        const timeout = setTimeout(cancel, TIMEOUT_MS);
        try {
            const res = await send({
                worker: { voice: voice.id, input },
                openRouter: async () => ({
                    model: MODEL,
                    input,
                    response_format: 'mp3',
                    input_references: await getReferences(voice, request.signal),
                }),
            }, request.signal);
            if (!res.ok) {
                const data = await res.json().catch(() => null);
                throw new Error(`Speech failed: HTTP ${res.status} ${data?.error?.message ?? ''}`);
            }
            const decoded = await decode(await res.arrayBuffer());
            return { audio: decoded.getChannelData(0), samplingRate: decoded.sampleRate };
        } catch (err) {
            if (signal.aborted) return null;
            throw err;
        } finally {
            clearTimeout(timeout);
            signal.removeEventListener('abort', cancel);
        }
    }

    // Nothing to download up front, so speech can't hold up voice input
    return { load: async () => {}, generate, unload() { references = new Map(); } };
}
