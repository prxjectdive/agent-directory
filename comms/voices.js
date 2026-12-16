// ============================================================================
// VOICES — where each agent's reference voice lives
// ============================================================================
// To swap a voice, replace <agent>.mp3 in voices/, and <agent>.txt if the new
// clip says something else. The .txt is exactly what the clip says.
// A new agent also goes in TTS_VOICES in the Worker.
const FOLDER = new URL('./voices/', import.meta.url);
const AGENTS = ['D1-VE', 'X8-G', 'S-0L', 'SK-1N', 'VALA'];

export function getVoice(agentId) {
    if (!AGENTS.includes(agentId)) return null;
    return {
        id:         agentId,
        audio:      new URL(`${agentId}.mp3`, FOLDER).href,
        transcript: new URL(`${agentId}.txt`, FOLDER).href,
    };
}
