// ============================================================================
// VOICES — per-agent voice settings
// ============================================================================
// voice:  an id the current TTS engine understands (Supertonic: M1-M5 / F1-F5).
// detune: cents applied on playback, whatever the engine.
const VOICES = {
    'D1-VE': { voice: 'M2', detune: 0    },
    'X8-G':  { voice: 'M4', detune: -100 },
    'S-0L':  { voice: 'F1', detune: -100 },
    'SK-1N': { voice: 'M1', detune: 0    },
    'VALA':  { voice: 'F3', detune: 0    },
};
const DEFAULT_VOICE = { voice: 'M1', detune: 0 };

export const getVoice = (agentId) => VOICES[agentId] ?? DEFAULT_VOICE;
