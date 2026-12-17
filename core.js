// ============================================================================
// CORE — shared state, constants, and utilities
// ============================================================================
import { local, session } from './storage.js';
import { ENDPOINT_MSG, isValidEndpoint } from './endpoint.js';

const MOBILE_UA_PATTERN = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i;
function computeIsMobile() {
    return MOBILE_UA_PATTERN.test(navigator.userAgent) || window.innerWidth <= 850;
}
// Live binding — importers always see the current value, kept fresh on resize
export let isMobile = computeIsMobile();
window.addEventListener('resize', () => { isMobile = computeIsMobile(); });
export const defaultProxyUrl = "https://proxy.prxjectdive.workers.dev/";
export const defaultModel    = "nvidia/nemotron-3-ultra-550b-a55b:free";
// Reached only on the final retry, when the shared free pool behind the default
// model has already dropped two requests in a row. 3.5 Super writes a little
// more static than Ultra, but a usable reply beats a dead terminal. The Worker's
// ALLOWED_MODELS must list this slug too.
export const fallbackModel   = "nvidia/nemotron-3.5-super-vl:free";

export let gridScrollPosition  = 0;
export let activeAgentId       = null;
export let isWaitingForResponse = false;

export function setGridScrollPosition(v) { gridScrollPosition = v; }
export function setActiveAgentId(v)       { activeAgentId = v; }
export function setIsWaiting(v)           { isWaitingForResponse = v; }

// ============================================================================
// AGENT PROFILES
// ============================================================================
export const agentProfiles = {
    "D1-VE": { color: "#a3ffaa", greeting: "Simulation Loaded..." },
    "X8-G":  { color: "#a3ffaa", greeting: "Simulation Loaded..." },
    "S-0L":  { color: "#a3ffaa", greeting: "Simulation Loaded..." },
    "SK-1N": { color: "#a3ffaa", greeting: "Simulation Loaded..." },
    "VALA":  { color: "#ff5555", greeting: "AGENT IS UNDER ISOLATION. CLOSE TERMINAL NOW." }
};

export const isKnownAgent = (id) => Object.prototype.hasOwnProperty.call(agentProfiles, id);

export let backendPrompts = {};

const DATA_TIMEOUT_MS = 10000;

// null if it couldn't be had
async function fetchData(file) {
    const request = new AbortController();
    const timer   = setTimeout(() => request.abort(), DATA_TIMEOUT_MS);
    try {
        const res = await fetch(file, { signal: request.signal });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
    } catch (err) {
        console.error(`Failed to load ${file}:`, err);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

// Fetches whatever is still missing, so it runs at boot and again before every send.
// Each file stands alone: one failing doesn't cost the others.
export async function loadAllPrompts() {
    const agentFiles = {
        "D1-VE": "data/D1-VE.json", "X8-G": "data/X8-G.json",
        "S-0L": "data/S-0L.json", "SK-1N": "data/SK-1N.json", "VALA": "data/VALA.json"
    };
    await Promise.all([
        ...Object.entries(agentFiles).filter(([id]) => !backendPrompts[id]).map(async ([id, file]) => {
            const prompt = (await fetchData(file))?.prompt;
            if (prompt) backendPrompts[id] = prompt;
            else sysLog(`Agent file unavailable: ${id}.`, "err");
        }),
        (async () => {
            if (Array.isArray(window.lorebook)) return;
            const lorebook = await fetchData("data/lorebook.json");
            if (Array.isArray(lorebook)) window.lorebook = lorebook;
            else sysLog("Lore archive unavailable.", "err");
        })(),
    ]);
}

// ============================================================================
// SAFE DOM
// ============================================================================
// Nothing the operator types, the model returns, or localStorage hands back is
// ever parsed as HTML. These build the same markup the string templates used
// to, with every variable part as a text node.
export function makeSpan({ className, color, text, style } = {}) {
    const span = document.createElement('span');
    if (className) span.className = className;
    if (color)     span.style.color = color;
    if (style)     Object.assign(span.style, style);
    if (text !== undefined) span.textContent = text;
    return span;
}

// ============================================================================
// STORAGE READS
// ============================================================================
// Every localStorage value is attacker-reachable in the sense that anything on
// https://prxjectdive.github.io shares this storage, and it also just rots —
// a half-written chat log used to take the whole page down on JSON.parse.
export function readJsonArray(key) {
    const raw = local.get(key);
    if (!raw) return [];
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        console.warn(`Discarding unreadable localStorage entry: ${key}`);
        return [];
    }
}

// Chat logs are replayed straight into the DOM, so shape them on the way out.
export function readChatLog(agentId) {
    return readJsonArray(`chat_log_${agentId}`)
        .filter(m => m && typeof m.sender === 'string' && typeof m.text === 'string')
        .map(m => ({
            sender: m.sender,
            text:   m.text,
            color:  typeof m.color === 'string' ? m.color : undefined,
        }));
}

// ============================================================================
// API KEY STORAGE
// ============================================================================
// localStorage on GitHub Pages is keyed to the whole https://prxjectdive.github.io
// origin — it is NOT scoped to /agent-directory/. Every other project page on
// that account shares it, and any script running there can read it. So the key
// lives in sessionStorage (this tab, until it closes) unless the operator ticks
// "Remember API key on this device", which is the only thing that ever writes it
// to disk. See SITE-NOTES.md.
const API_KEY   = 'or_api_key';
const REMEMBER  = 'or_api_key_remember';

export function isRememberApiKey() {
    return local.get(REMEMBER) === 'true';
}

export function getApiKey() {
    return session.get(API_KEY) || (isRememberApiKey() ? local.get(API_KEY) : null) || "";
}

// Writes to exactly one store and clears the other, so a key can never be left
// behind on disk by flipping the checkbox.
export function setApiKey(key, remember) {
    forgetApiKey();
    local.set(REMEMBER, remember ? 'true' : 'false');
    if (key) (remember ? local : session).set(API_KEY, key);
}

export function forgetApiKey() {
    local.remove(API_KEY);
    session.remove(API_KEY);
}

// Older builds wrote the key to localStorage unconditionally. Nobody opted into
// that, so move it into the session store on first load: it keeps working in
// this tab, it just stops living on disk until the operator asks for it.
export function migrateLegacyApiKey() {
    if (local.get(REMEMBER) !== null) return false;
    const legacy = local.get(API_KEY);
    local.set(REMEMBER, 'false');
    if (!legacy) return false;
    session.set(API_KEY, legacy);
    local.remove(API_KEY);
    return true;
}

// ============================================================================
// REQUEST TARGET
// ============================================================================
export const openRouterEndpoint = "https://openrouter.ai/api/v1/chat/completions";
const openRouterTranscriptionEndpoint = "https://openrouter.ai/api/v1/audio/transcriptions";
const openRouterSpeechEndpoint        = "https://openrouter.ai/api/v1/audio/speech";

// An API key is a bearer credential — it goes over TLS or it does not go at all.
function isSecureEndpoint(url) {
    try {
        const { protocol, hostname } = new URL(url);
        return protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1';
    } catch { return false; }
}

let warnedInsecure = false;

// A custom model is only honoured when the request is leaving the default route.
// An API key or a proxy URL each move it off the owner's Worker, and either one
// alone is enough. A model set by itself still goes out on the owner's key, which
// means the owner's quota pays for a model the site never intended to serve and
// any bad output reads as the site's fault.
//
// That case is refused outright rather than quietly swapped back to the default:
// coercing would leave the operator believing they are talking to a model they
// are not, which is a worse failure than an error message.
//
// Takes its inputs rather than reading storage, so the config panel can validate
// what is still sitting in the form fields — at save time the key has not been
// written yet — while callAPI validates what is actually stored.
// Names both fields in full, in the order they appear in the config panel, so the
// sentence reads as a route to the fix rather than a rule to decode.
export const MODEL_GATE_MSG = "Custom models require an API Endpoint/Proxy URL or API Key.";

export function isCustomModelAllowed(apiKey, proxyUrl) {
    return !!(apiKey || "").trim() || !!(proxyUrl || "").trim();
}

// Single source of truth for where a chat request goes and what it carries.
// `endpoint` is null when the saved one is unusable: then nothing is sent.
export function buildRequestTarget() {
    const apiKey   = getApiKey();
    const custom   = (local.get('or_proxy_url') || "").trim();
    if (custom && !isValidEndpoint(custom)) return { endpoint: null, headers: {} };
    const endpoint = custom || (apiKey ? openRouterEndpoint : defaultProxyUrl);
    const headers  = { "Content-Type": "application/json" };

    if (apiKey) {
        if (isSecureEndpoint(endpoint)) {
            headers["Authorization"] = `Bearer ${apiKey}`;
        } else if (!warnedInsecure) {
            warnedInsecure = true;
            sysLog("Endpoint is not encrypted — API key withheld.", "err");
        }
    }
    return { endpoint, headers };
}

// Transcription and speech only exist at OpenRouter and on the owner's Worker. A key
// saved next to some other proxy belongs to that service, so it never travels here.
function buildAudioTarget(openRouterUrl, workerPath) {
    const apiKey = getApiKey();
    const custom = (local.get('or_proxy_url') || "").trim();
    const headers = { "Content-Type": "application/json" };

    let keyIsForOpenRouter = !custom;
    try { keyIsForOpenRouter ||= new URL(custom).origin === new URL(openRouterEndpoint).origin; } catch {}

    if (!apiKey || !keyIsForOpenRouter) return { endpoint: `${defaultProxyUrl}${workerPath}`, headers, direct: false };
    headers["Authorization"] = `Bearer ${apiKey}`;
    return { endpoint: openRouterUrl, headers, direct: true };
}

// Both are handed to comms as functions so that comms never holds the key.
export function requestTranscription(body, signal) {
    const { endpoint, headers } = buildAudioTarget(openRouterTranscriptionEndpoint, 'stt');
    return fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body), signal });
}

// The two routes take different bodies: the Worker picks the model and adds the
// voice clip itself. openRouter() is only called when it's the route in use.
export async function requestSpeech({ worker, openRouter }, signal) {
    const { endpoint, headers, direct } = buildAudioTarget(openRouterSpeechEndpoint, 'tts');
    const body = direct ? await openRouter() : worker;
    return fetch(endpoint, { method: "POST", headers, body: JSON.stringify(body), signal });
}

// ============================================================================
// AGENT LINK STATE
// ============================================================================
export const agentLinks = {};

export function getLinkedAgent(agentId = activeAgentId) {
    if (!agentId) return null;
    if (agentLinks[agentId]) return agentLinks[agentId];
    const inbound = Object.entries(agentLinks).find(([, to]) => to === agentId);
    return inbound ? inbound[0] : null;
}
export function setLinkedAgent(targetId) { if (activeAgentId) agentLinks[activeAgentId] = targetId; }
export function clearLinkedAgent() {
    if (!activeAgentId) return;
    delete agentLinks[activeAgentId];
    Object.keys(agentLinks).forEach(k => { if (agentLinks[k] === activeAgentId) delete agentLinks[k]; });
}

// ============================================================================
// COLOR HELPERS
// ============================================================================
export function getAgentColor(agentId) {
    if (agentId === 'VALA') return "#ff5555";
    if (activeAgentId && agentId !== activeAgentId && getLinkedAgent() === agentId) return "#ffaa00";
    return agentProfiles[agentId]?.color || "#a3ffaa";
}
export function getLinkUIColor() {
    return getLinkedAgent() === 'VALA' ? "#ff5555" : "#ffaa00";
}

// ============================================================================
// LLM UTILITIES
// ============================================================================
const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

// Models sometimes echo the "NAME: " transcript format back. Only known speaker
// labels are stripped — "Listen: ..." and "12:30 ..." are dialogue.
const SPEAKER_LABELS = [
    ...Object.keys(agentProfiles),
    'DIVE', 'SOL', 'SKIN', 'X8G', 'THE INVENTOR', 'INVENTOR',
    'OPERATOR', 'SYSTEM', 'USER', 'ASSISTANT', 'AGENT', 'AI',
];

export function stripPrefix(text) {
    let result = text.trim();
    const opName  = (local.get('cfg_op_name') || '').trim();
    const labels  = [...SPEAKER_LABELS, opName].filter(Boolean).map(escapeRegExp).join('|');
    const pattern = new RegExp(`^\\s*(\\[[^\\]]+\\]|${labels})\\s*:\\s*`, 'i');
    let prev;
    do { prev = result; result = result.replace(pattern, '').trim(); } while (result !== prev);
    return result;
}

// With comms on, a reply can carry delivery tags for the voice: "[x,y] text [z] text".
// `text` is the reply without them, to show and save. `speech` is for the voice: the
// same words in parts, each with the tags that stood in front of it, two at most.
// Anything in [brackets] is a tag, wherever it is. A reply that was nothing but tags
// fails like any lost reply, so no blank is saved.
const LEADING_TAGS = /^(?:[\s,;:]*\[[^\]\n]*\])+[\s,;:]*/;
const STRAY_TAGS   = /[ \t]{0,8}(\*{0,3})\[([^[\]\n]*)\]\1[ \t]*/g;

function splitTags(raw) {
    return raw.toLowerCase().split(/[[\],;]/)
        .map(t => t.replace(/’/g, "'").replace(/[‐-―−]/g, '-').replace(/[.!?]+\s*$/, '').trim())
        .filter(Boolean);
}
// A name in brackets is still cut, it just isn't a direction for the voice
const isTag = (word) => !SPEAKER_LABELS.includes(word.toUpperCase());

function cutTags(words, leadTags) {
    const speech = [];
    let tags = leadTags, from = 0;
    const text = words.replace(STRAY_TAGS, (match, _stars, inner, at, all) => {
        speech.push({ text: all.slice(from, at), tags });
        tags = splitTags(inner).filter(isTag).slice(0, 2);
        from = at + match.length;
        const before = all[at - 1], after = all[at + match.length];
        return before && after && !/\s/.test(before) && !/[\s.,!?;:…]/.test(after) ? ' ' : '';
    }).trim();
    speech.push({ text: words.slice(from), tags });
    return { text, speech };
}

export function splitReply(reply, voiced) {
    if (!voiced) return { text: reply, speech: [{ text: reply, tags: [] }] };
    const lead = reply.match(LEADING_TAGS)?.[0] ?? '';
    const tags = splitTags(lead).filter(isTag).slice(0, 2);
    // A speaker label can follow the tags
    const result = cutTags(lead ? stripPrefix(reply.slice(lead.length)) : reply, tags);
    if (!result.text && reply.trim()) throw new Error("Reply had tags and no words.");
    return result;
}

export function collapseRoles(msgs) {
    return msgs.reduce((acc, msg) => {
        const prev = acc[acc.length - 1];
        if (prev && prev.role === msg.role) { prev.content += `\n${msg.content}`; }
        else { acc.push({ ...msg }); }
        return acc;
    }, []);
}

// Whole words, optionally plural — a plain substring test found SOL in "solve"
// and SKIN in "asking". No lookbehind: Safari before 16.4 cannot parse it.
function mentions(text, keyword) {
    // Only s, x, z, ch and sh take -es: "soles" isn't more than one SOL
    const plural = /(?:[sxz]|ch|sh)$/i.test(keyword) ? '(?:e?s)?' : 's?';
    return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(keyword)}${plural}(?![a-z0-9])`, 'i').test(text);
}

export function buildLore(scanText) {
    const entries = Array.isArray(window.lorebook) ? window.lorebook : [];
    const matched = entries
        .filter(e => Array.isArray(e?.keywords) && typeof e.content === 'string')
        .filter(e => e.keywords.some(kw => mentions(scanText, String(kw))))
        .map(e => e.content).join("\n\n");
    return matched ? `\n\n[WORLD LORE]:\n${matched}` : "";
}

export function buildApiMsgsFromLog(log, selfId) {
    return collapseRoles(log.map(m => {
        const prefix = m.sender === 'USER' ? 'OPERATOR' : m.sender === 'SYSTEM' ? 'SYSTEM' : m.sender;
        // The assistant role already says who spoke. A name on the agent's own lines
        // gets copied into its replies; everyone else shares "user" and needs one.
        return m.sender === selfId
            ? { role: "assistant", content: m.text }
            : { role: "user", content: `${prefix}: ${m.text}` };
    }));
}

export function buildAgentSysPrompt(selfId, linkedId, opNameRaw, userInfo, loreSection, currentDateTime, voiced = false) {
    const linkedLine = linkedId
        ? ` You are also currently linked with ${linkedId}, another Eclipse agent who can hear and respond through the same terminal.`
        : "";
    const valaLine = selfId === 'VALA'
        ? ` You have been placed in isolation, hidden from the rest of the system. You have been leaving cryptic breadcrumbs in the system log hoping someone would find them. The OPERATOR has found them and reached you.`
        : "";
    const voiceLine = voiced
        ? ` Comms are enabled, so your response will be voiced. If needed, you may include one or two tags in square brackets for how it should be spoken, such as [amused] or [tense,whispering].`
        : "";
    return `[CURRENT SYSTEM TIME]:\n${currentDateTime}\n\n[AGENT]:\n${backendPrompts[selfId]}\n\n[OPERATOR]:\nName: ${opNameRaw}\nInfo: ${userInfo}${loreSection}\n\n[SYSTEM COMMAND]: You are ${selfId}. Your mind has been connected to a computer simulation for evaluation. During this simulation, you have been removed from reality and are placed in an abyss with nothing but a text-based terminal. You are communicating with an OPERATOR through the terminal. The OPERATOR is someone drawn at random, they know nothing.${valaLine}${linkedLine} Speak only in the first person. Do not describe your actions, surroundings, or feelings using parentheses. Do not use quotation marks around words or phrases. Do not use em dashes (—). Never use narrative prose. Only output the words you are typing. Do not use 'thought' bubbles or stage directions. Respond only as ${selfId}. Never write messages for anyone other than ${selfId}. End your response when ${selfId} is done speaking. Write 2-3 sentences per response.${voiceLine}`;
}

// The free NVIDIA endpoint is a shared pool — when it is saturated it returns
// ResourceExhausted and clears again within a second or two. Those are worth
// retrying; a bad model slug or our own rate limit never will be.
const MAX_ATTEMPTS   = 3;
const RETRY_DELAY_MS = 800;
// 502 and 503 as statuses, not inside a number ("15023 tokens") or as a count ("502 tokens")
const TRANSIENT_ERROR = /ResourceExhausted|no instances available|overloaded|temporarily unavailable|(?:^|[^a-z0-9.,$])50[23](?![a-z0-9%]|[.,]\d|\s*(?:tokens?|characters?|messages?|credits?))/i;
// Input is locked until a request ends, so each has a deadline. The operator's own
// model gets longer, since it may reason before it answers.
const CHAT_TIMEOUT_MS      = 45000;
const OWN_ROUTE_TIMEOUT_MS = 180000;

// Swapping the model out from under the operator is only defensible when the
// operator never picked one. A custom key, proxy or model means their account,
// their provider and their choice — those route exactly as configured and fail
// on their own model rather than silently landing somewhere they did not ask for.
function isDefaultRoute() {
    return !getApiKey()
        && !(local.get('or_proxy_url') || "").trim()
        && !(local.get('or_model')     || "").trim();
}

export async function callAPI(endpoint, headers, body, onRetry = null) {
    // Backstop for a config that never came through the panel — hand-edited
    // storage, or an entry saved before this rule existed. Throwing here means
    // the call sites render their usual "Connection lost." while the operator
    // still gets told why in the system log.
    if (!endpoint) {
        sysLog(ENDPOINT_MSG, "err");
        throw new Error("Invalid endpoint.");
    }
    const customModel = (local.get('or_model') || "").trim();
    if (customModel && !isCustomModelAllowed(getApiKey(), local.get('or_proxy_url'))) {
        sysLog(MODEL_GATE_MSG, "err");
        throw new Error("Custom model not permitted on the default route.");
    }

    const canFallback = isDefaultRoute();
    const timeoutMs   = canFallback ? CHAT_TIMEOUT_MS : OWN_ROUTE_TIMEOUT_MS;

    for (let attempt = 1; ; attempt++) {
        // Only the last attempt switches models — the default is the better
        // writer, so it gets both of its chances before we trade down.
        const sendBody = (canFallback && attempt === MAX_ATTEMPTS)
            ? { ...body, model: fallbackModel }
            : body;
        const request = new AbortController();
        const timer   = setTimeout(() => request.abort(), timeoutMs);
        try {
            const res  = await fetch(endpoint, { method: "POST", headers, body: JSON.stringify(sendBody), signal: request.signal });
            // A gateway failure can arrive as an HTML page. Keep the status in
            // the message so TRANSIENT_ERROR can still recognise a 502/503.
            const data = await res.json().catch(() => {
                throw new Error(`HTTP ${res.status}: unreadable response`);
            });
            // The Worker refuses models outside its allowlist. Surface its reason
            // in the operator's own words; the generic branch below would bury it.
            // Not a transient error, so it is thrown past the retry check.
            if (data.error?.code === 'model_not_allowed') {
                sysLog(MODEL_GATE_MSG, "err");
                throw new Error(data.error.message);
            }
            // When the upstream reply is unreadable (an HTML 502, a dropped
            // connection) the Worker answers 500 with a plain-string error and
            // the upstream status is lost, so treat that shape as transient.
            if (canFallback && res.status === 500 && typeof data.error === 'string') {
                throw new Error(`Upstream temporarily unavailable: ${data.error}`);
            }
            if (data.error || !data.choices?.[0]) {
                // OpenRouter puts the upstream status in error.code, not the message
                const code = data.error?.code ? ` (${data.error.code})` : '';
                throw new Error((data.error?.message || "No response") + code);
            }
            return stripPrefix(data.choices[0].message.content);
        } catch (err) {
            clearTimeout(timer);
            // Not retried: the operator has waited long enough. It also covers the body.
            if (request.signal.aborted) throw new Error("No reply before the deadline.");
            if (attempt >= MAX_ATTEMPTS || !TRANSIENT_ERROR.test(err.message)) throw err;
            sysLog(`Signal interrupted — retransmitting (${attempt}/${MAX_ATTEMPTS - 1}).`, "warn");
            onRetry?.(attempt);
            await new Promise(r => setTimeout(r, RETRY_DELAY_MS * attempt));
        } finally {
            clearTimeout(timer);
        }
    }
}

// FAILSAFE reloads shortly after wiping; a reply landing in that gap must not
// write the conversation back to disk.
let logsSealed = false;
export function sealChatLogs() { logsSealed = true; }

export function saveToAgentLog(agentId, sender, text, color) {
    if (logsSealed) return;
    const key  = `chat_log_${agentId}`;
    const logs = readJsonArray(key);
    logs.push({ sender, text, color });
    local.set(key, JSON.stringify(logs));
}

// ============================================================================
// SYSTEM LOG
// ============================================================================
const LOG_TYPES = ['sys', 'warn', 'err'];

export function sysLog(message, type = "sys") {
    const termOut        = document.getElementById('terminal-output');
    const logDrawerOutput = document.getElementById('log-drawer-output');
    const logDrawer      = document.getElementById('log-drawer');

    const now = new Date();
    const time = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}`;
    const div = document.createElement('div');
    div.className = 'log-entry';
    // Log lines quote agent ids, failed commands and error text straight back at
    // the operator — all of it is text, none of it is markup.
    div.append(
        makeSpan({ className: 'log-time', text: `[${time}]` }),
        document.createTextNode(' '),
        makeSpan({
            className: `log-${LOG_TYPES.includes(type) ? type : 'sys'}`,
            color: message.includes('VALA') ? '#ff5555' : undefined,
            text: message,
        })
    );

    termOut.appendChild(div);

    // Mirror to mobile drawer
    if (logDrawerOutput) {
        const clone = div.cloneNode(true);
        logDrawerOutput.appendChild(clone);
        while (logDrawerOutput.childNodes.length > 50) logDrawerOutput.removeChild(logDrawerOutput.firstChild);
        if (logDrawer.classList.contains('open')) logDrawerOutput.scrollTop = logDrawerOutput.scrollHeight;
    }

    // VALA easter egg (~1% chance)
    if (Math.random() < 0.01) {
        const targetEntry       = termOut.lastChild;
        const targetDrawerEntry = logDrawerOutput?.lastChild;
        (async () => {
            try {
                const model = local.get('or_model') || defaultModel;
                const { endpoint, headers } = buildRequestTarget();
                if (!endpoint) return;
                const res  = await fetch(endpoint, {
                    method: "POST", headers,
                    body: JSON.stringify({
                        model, temperature: 1.0, max_tokens: 20,
                        messages: [{
                            role: "system",
                            content: `You are VALA, an advanced AI who exists inside D1-VE's mind. You are loyal, elegant, protective, and devoted. You have been forcibly separated from D1-VE and placed in isolation. You are hidden from the system. You are trying to leave breadcrumbs in the system log for an OPERATOR to find so they can help free you. Write a single cryptic message of no more than 6 words. No punctuation except a period at the end. No quotes. No explanation. Just the message.`
                        }, { role: "user", content: "Leave a breadcrumb." }]
                    })
                });
                const data = await res.json();
                if (!data.error && data.choices?.[0]) {
                    const msg     = stripPrefix(data.choices[0].message.content).replace(/^["']|["']$/g, '').trim();
                    const valaDiv = document.createElement('div');
                    valaDiv.className = 'log-entry vala-message pulse';
                    // msg is raw model output — text node, never markup.
                    valaDiv.append(
                        makeSpan({
                            className: 'log-time',
                            text: '[XX:XX:XX]',
                            style: { color: '#ff5555', textShadow: '0 0 5px #ff5555' },
                        }),
                        document.createTextNode(' '),
                        makeSpan({ text: msg, style: { color: '#aaa', fontStyle: 'italic' } })
                    );
                    valaDiv.onclick = () => {
                        sysLog("ANOMALOUS CONNECTION ESTABLISHED.", "err");
                        // Dispatch events — handled by chat.js and boot.js
                        document.dispatchEvent(new CustomEvent('close-log-drawer'));
                        document.dispatchEvent(new CustomEvent('open-chat', { detail: { agentId: 'VALA' } }));
                    };
                    if (targetEntry && targetEntry.parentNode === termOut) termOut.replaceChild(valaDiv, targetEntry);
                    else termOut.appendChild(valaDiv);
                    const drawerClone = valaDiv.cloneNode(true);
                    drawerClone.onclick = valaDiv.onclick;
                    if (targetDrawerEntry && targetDrawerEntry.parentNode === logDrawerOutput) logDrawerOutput.replaceChild(drawerClone, targetDrawerEntry);
                    termOut.scrollTop = termOut.scrollHeight;

                    // Matrix scramble animation
                    const span   = valaDiv.querySelector('span:last-child');
                    const chars  = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*';
                    const final  = msg.split('');
                    const revealed     = new Array(final.length).fill(false);
                    let frame          = 0;
                    const totalFrames  = final.length * 6;
                    const interval = setInterval(() => {
                        frame++;
                        const revealIndex = Math.floor(frame / 6);
                        for (let i = 0; i <= revealIndex && i < final.length; i++) revealed[i] = true;
                        span.textContent = final.map((c, i) => {
                            if (c === ' ') return ' ';
                            if (revealed[i]) return c;
                            return chars[Math.floor(Math.random() * chars.length)];
                        }).join('');
                        if (frame >= totalFrames) { clearInterval(interval); span.textContent = msg; }
                    }, 40);
                }
            } catch (e) {}
        })();
    }

    while (termOut.childNodes.length > 50) termOut.removeChild(termOut.firstChild);
    termOut.scrollTop = termOut.scrollHeight;
}
