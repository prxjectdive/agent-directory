// ============================================================================
// CHAT — chat interface, commands, autocomplete, link system
// ============================================================================
import {
    sysLog, agentProfiles, backendPrompts, agentLinks,
    getLinkedAgent, setLinkedAgent, clearLinkedAgent,
    getAgentColor, getLinkUIColor,
    loadAllPrompts, buildLore, buildApiMsgsFromLog, buildAgentSysPrompt, callAPI, splitReply,
    saveToAgentLog, defaultModel,
    activeAgentId, setActiveAgentId,
    gridScrollPosition,
    isWaitingForResponse, setIsWaiting,
    readChatLog, buildRequestTarget, requestTranscription, requestSpeech, isKnownAgent, makeSpan, isMobile
} from './core.js';
import { comms, connectComms } from './comms-bridge.js';
import { decider } from './decider-bridge.js';
import { local } from './storage.js';
import { renderMarkdown } from './markdown.js';

// ============================================================================
// DOM REFS
// ============================================================================
const screenEl       = document.getElementById('screen');
const mainHeader     = document.getElementById('main-header');
const mainFooter     = document.getElementById('main-footer');
const agentGrid      = document.getElementById('agent-grid');
const blacksiteBanner = document.getElementById('blacksite-banner');
const btnOpenConfig  = document.getElementById('btn-open-config');
const configPanel    = document.getElementById('config-interface');
const chatInterface  = document.getElementById('chat-interface');
const chatHistory    = document.getElementById('chat-history');
const chatTitle      = document.getElementById('chat-agent-title');
const chatInput      = document.getElementById('chat-input');
const btnSendChat    = document.getElementById('btn-send-chat');
const btnBackGrid    = document.getElementById('btn-back-grid');
const linkIndicator  = document.getElementById('link-indicator');
const cmdAutocomplete = document.getElementById('cmd-autocomplete');
const cmdGhost       = document.getElementById('cmd-ghost');

// Comms-related wording that belongs to the chat: it is saved in, and read from,
// the chat log.
const COMMS_ON_MSG      = 'Radio communication enabled.';
const COMMS_OFF_MSG     = 'Radio communication disabled.';

// From push-to-talk press until its transcript is sent or dropped. Separate from
// isWaitingForResponse, which is only ever a reply in flight.
let isDictating = false;

// ============================================================================
// INPUT LOCKING
// ============================================================================
function setSendEnabled(enabled) {
    btnSendChat.disabled      = !enabled;
    btnSendChat.style.opacity = enabled ? '' : '0.35';
    btnSendChat.style.cursor  = enabled ? '' : 'not-allowed';
}

export function lockInput() {
    setIsWaiting(true);
    setSendEnabled(false);
    comms.setBusy(true);
}

export function unlockInput() {
    setIsWaiting(false);
    setSendEnabled(true);
    comms.setBusy(false);
    updateSendButton();
    chatInput.focus();
}

// ============================================================================
// SEND BUTTON / LINK INDICATOR
// ============================================================================
export function updateSendButton() {
    const linkedAgentId = getLinkedAgent();
    const uiColor       = getLinkUIColor();
    if (linkedAgentId && chatInput.value.trim() === '') {
        btnSendChat.textContent   = '[ LINK ]';
        btnSendChat.style.color   = uiColor;
        btnSendChat.style.borderColor = uiColor;
    } else {
        btnSendChat.textContent   = '[ SEND ]';
        btnSendChat.style.color   = '';
        btnSendChat.style.borderColor = '';
    }
    if (linkedAgentId) {
        linkIndicator.textContent    = `LINKED TO: ${linkedAgentId}`;
        linkIndicator.style.color    = uiColor;
        linkIndicator.style.textShadow = `0 0 6px ${uiColor}40`;
        linkIndicator.style.display  = 'block';
    } else {
        linkIndicator.style.display  = 'none';
    }
}

// ============================================================================
// RENDER HELPERS
// ============================================================================
// Every part of a bubble is untrusted: `text` is operator input or model output,
// `sender` reaches here from a stored chat log. Neither meets the HTML parser:
// markdown.js builds nodes. SYSTEM lines are the site's own and stay plain.
export function renderMessage(sender, text, color, id = null, right = false) {
    const row    = document.createElement('div');
    row.className = `chat-msg-row ${(sender === 'USER' || right) ? 'row-user' : 'row-agent'}`;
    if (id) row.id = id;
    const bubble = document.createElement('div');
    bubble.className = `chat-bubble ${sender === 'USER' ? 'bubble-user' : 'bubble-agent'}`;
    let name = sender;
    if (sender === 'USER') {
        name = (local.get('cfg_op_name') || 'Operator').toUpperCase();
    } else {
        bubble.style.borderColor = color;
        bubble.style.color       = color;
    }
    if (sender === 'SYSTEM') {
        bubble.textContent = `> [${name}]: ${text}`;
    } else {
        bubble.classList.add('md');
        bubble.append(`> [${name}]: `, ...renderMarkdown(text));
    }
    row.appendChild(bubble);
    chatHistory.appendChild(row);
    chatHistory.scrollTop = chatHistory.scrollHeight;
}

export function renderRightMessage(sender, text, color, id = null) {
    renderMessage(sender, text, color, id, true);
}

export function addMessageToChat(sender, text, color) {
    renderMessage(sender, text, color);
    if (!activeAgentId) return;
    saveToAgentLog(activeAgentId, sender, text, color);
}

// A request can outlive the view that started it: the operator may go back to
// the grid or open another agent before the reply lands. Anything after an
// await names the log it belongs to, and never reads activeAgentId for that.
function deliver(ownerId, sender, text, color) {
    saveToAgentLog(ownerId, sender, text, color);
    if (activeAgentId !== ownerId) return;
    const other = sender !== ownerId && sender !== 'USER' && sender !== 'SYSTEM';
    renderMessage(sender, text, other ? getAgentColor(sender) : color, null, other);
}

function speakIfViewing(agentIds, speakerId, { speech }) {
    if (agentIds.includes(activeAgentId)) comms.speak(speakerId, speech);
}

export function removeMessage(id) {
    const el = document.getElementById(id);
    if (el) el.remove();
}

// The terminal speaks for itself while a transmission is in flight — the agent
// hasn't said anything yet, so the placeholder is SYSTEM, not the agent.
const SYSTEM_COLOR = '#a3ffaa';
function renderConnecting(id, right = false) {
    renderMessage("SYSTEM", "Establishing connection...", SYSTEM_COLOR, id, right);
}

// Repaint a pending "Establishing connection..." bubble while callAPI retries
const RECONNECT_COLOR = '#ffaa00';
function markReconnecting(id) {
    const bubble = document.getElementById(id)?.querySelector('.chat-bubble');
    if (!bubble) return;
    bubble.style.borderColor = RECONNECT_COLOR;
    bubble.style.color       = RECONNECT_COLOR;
    bubble.textContent       = '> [SYSTEM]: Signal interrupted. Reconnecting...';
}

// ============================================================================
// CHAT HISTORY
// ============================================================================
export function loadChatHistory(agentId) {
    chatHistory.replaceChildren();
    const savedHistory = readChatLog(agentId);
    if (savedHistory.length) {
        savedHistory.forEach(log => {
            const isOtherAgent = log.sender !== 'USER' && log.sender !== 'SYSTEM' && log.sender !== agentId;
            const isError      = log.color === '#ff5555' && log.sender !== 'SYSTEM' && log.sender !== 'USER';
            const color        = (log.sender === 'USER' || log.sender === 'SYSTEM' || isError) ? log.color : getAgentColor(log.sender);
            isOtherAgent ? renderRightMessage(log.sender, log.text, color) : renderMessage(log.sender, log.text, color);
        });
    } else {
        addMessageToChat("SYSTEM", agentProfiles[agentId].greeting, agentProfiles[agentId].color);
    }
}

// ============================================================================
// OPEN / CLOSE CHAT
// ============================================================================
export function openChatInterface(agentId, pushHistory = true) {
    // agentId arrives from card markup, history.state and cross-module events —
    // anything not in the roster would sail straight into a null profile lookup.
    if (!isKnownAgent(agentId)) { sysLog(`Unknown agent: ${agentId}`, "err"); return; }
    // Jumping straight from one chat to another never closes the first. A linked
    // partner is still in the conversation, so that jump keeps talking.
    if (activeAgentId && activeAgentId !== agentId && getLinkedAgent(agentId) !== activeAgentId) comms.stopSpeaking();
    setActiveAgentId(agentId);
    configPanel.style.display   = 'none';   // VALA can be opened from over the config panel
    mainHeader.style.display    = 'none';
    mainFooter.style.display    = 'none';
    agentGrid.style.display     = 'none';
    blacksiteBanner.style.display = 'none';
    screenEl.style.overflowY   = 'hidden';
    chatInterface.style.display = 'flex';
    chatTitle.textContent       = `INTERFACING WITH: ${agentId}`;
    chatTitle.style.color       = agentProfiles[agentId].color;

    loadChatHistory(agentId);
    updateSendButton();
    if (pushHistory) history.pushState({ view: 'chat', agentId, depth: (history.state?.depth ?? 0) + 1 }, '');

    // Desync: link
    if (!getLinkedAgent()) {
        const logs = readChatLog(agentId);
        const lastLinkMsg = [...logs].reverse().find(m =>
            m.sender === 'SYSTEM' && (
                m.text.toLowerCase().startsWith('link established with') ||
                m.text.toLowerCase().startsWith('link severed with')
            )
        );
        if (lastLinkMsg && lastLinkMsg.text.toLowerCase().startsWith('link established with')) {
            const partner = lastLinkMsg.text.replace(/link established with /i, '').replace(/\.$/, '').trim();
            addMessageToChat("SYSTEM", `Link severed with ${partner}.`, partner === 'VALA' ? "#ff5555" : "#ffaa00");
        }
    }

    // Desync: comms
    if (!comms.isEnabled()) {
        const logs = readChatLog(agentId);
        const lastCommsMsg = [...logs].reverse().find(m =>
            m.sender === 'SYSTEM' && (m.text === COMMS_ON_MSG || m.text === COMMS_OFF_MSG)
        );
        if (lastCommsMsg && lastCommsMsg.text === COMMS_ON_MSG) {
            addMessageToChat("SYSTEM", COMMS_OFF_MSG, SYSTEM_COLOR);
        }
    }

    document.dispatchEvent(new CustomEvent('chat-opened', { detail: { agentId } }));
    chatInput.focus();
}

function closeChatInterface() {
    setActiveAgentId(null);
    comms.stopSpeaking();
    updateSendButton();
    chatInterface.style.display   = 'none';
    mainHeader.style.display      = 'block';
    mainFooter.style.display      = 'block';
    agentGrid.style.display       = 'grid';
    blacksiteBanner.style.display = 'block';
    btnOpenConfig.style.display   = 'block';
    screenEl.style.overflowY     = 'auto';
    screenEl.scrollTop           = gridScrollPosition;
    // Model viewer is only valid while an evaluation is open — boot.js resets it
    document.dispatchEvent(new CustomEvent('chat-closed'));
}

function leaveChat() {
    sysLog("Operator returned to Agent Directory.");
    closeChatInterface();
}

btnBackGrid.addEventListener('click', () => {
    leaveChat();
    document.dispatchEvent(new CustomEvent('nav-returned'));    // boot.js rewinds the history
});

// ============================================================================
// AUTOCOMPLETE
// ============================================================================
const commands = [
    { cmd: '/back',          desc: 'Revert the most recent message' },
    { cmd: '/clear',         desc: 'Purge full chat history' },
    { cmd: '/comms enable',  desc: 'Enable voice comms' },
    { cmd: '/comms disable', desc: 'Disable voice comms' },
    { cmd: '/link ',         desc: 'Establish an agent-to-agent connection', ghost: '[agent]' },
    { cmd: '/unlink',        desc: 'Sever the active agent link' },
];

let acIndex   = -1;
let acVisible = [];

function renderAutocomplete(matches) {
    acVisible = matches;
    acIndex   = -1;
    if (matches.length === 0) { cmdAutocomplete.style.display = 'none'; return; }
    cmdAutocomplete.replaceChildren();
    matches.forEach((m, i) => {
        const row   = document.createElement('div');
        row.style.cssText = 'display:flex; justify-content:space-between; padding:8px 12px; cursor:pointer; border-bottom:1px solid #1a1a1a; gap:20px;';

        const label = makeSpan({ style: { color: '#fff', whiteSpace: 'nowrap' } });
        if (m.ghost) {
            label.append('/link ', makeSpan({ text: m.ghost, color: '#555' }));
        } else {
            label.textContent = m.cmd;
        }
        row.append(label, makeSpan({ text: m.desc, style: { color: '#555', textAlign: 'right' } }));
        row.addEventListener('mousedown', e => { e.preventDefault(); applyAutocomplete(m); });
        row.addEventListener('mouseenter', () => setAcIndex(i));
        cmdAutocomplete.appendChild(row);
    });
    cmdAutocomplete.style.display = 'block';
}

function setAcIndex(i) {
    cmdAutocomplete.querySelectorAll('div').forEach((r, idx) => { r.style.background = idx === i ? '#1a1a1a' : 'transparent'; });
    acIndex = i;
}

function updateGhost() {
    if (chatInput.value === '/link ') {
        // The typed part is spaced out invisibly so [agent] lands after the caret
        cmdGhost.replaceChildren(makeSpan({ text: '/link ', color: 'transparent', style: { textShadow: 'none' } }), '[agent]');
        // Centered on the box, not the row: on phones SEND wraps under it
        cmdGhost.style.top = `${chatInput.offsetTop + chatInput.offsetHeight / 2}px`;
        cmdGhost.style.display = 'block';
    } else {
        cmdGhost.style.display = 'none';
    }
}

function applyAutocomplete(m) {
    chatInput.value = m.cmd;
    cmdAutocomplete.style.display = 'none';
    acIndex   = -1;
    acVisible = [];
    updateGhost();
    updateSendButton();
    chatInput.focus();
}

function hideAutocomplete() {
    cmdAutocomplete.style.display = 'none';
    acIndex   = -1;
    acVisible = [];
}

// ============================================================================
// SEND
// ============================================================================
async function handleSend() {
    if (!activeAgentId || isWaitingForResponse) return;
    const linkedAgentId = getLinkedAgent();
    const text          = chatInput.value.trim();
    if (!text) return;
    // Enter gets here with SEND greyed out. Disabling comms is the way out of a
    // voice message that hangs, so it alone gets through.
    if (isDictating && text.toLowerCase() !== '/comms disable') return;

    if (text.startsWith("/")) {
        const cmd = text.toLowerCase();
        chatInput.value = "";
        updateGhost();
        hideAutocomplete();

        if (cmd === "/clear") {
            comms.stopSpeaking();
            local.remove(`chat_log_${activeAgentId}`);
            chatHistory.replaceChildren();
            addMessageToChat("SYSTEM", agentProfiles[activeAgentId].greeting, agentProfiles[activeAgentId].color);
            sysLog(`History purged for unit ${activeAgentId}.`, "sys");
            return;
        }

        if (cmd === "/back") {
            const logs = readChatLog(activeAgentId);
            if (logs.length > 1) {
                const removed = logs.pop();
                comms.stopSpeaking();
                local.set(`chat_log_${activeAgentId}`, JSON.stringify(logs));
                loadChatHistory(activeAgentId);
                sysLog(`Removed latest message from ${removed.sender}.`, "sys");
                if (linkedAgentId) {
                    const otherLogs = readChatLog(linkedAgentId);
                    if (otherLogs.length > 0 && otherLogs[otherLogs.length - 1].text === removed.text) {
                        otherLogs.pop();
                        local.set(`chat_log_${linkedAgentId}`, JSON.stringify(otherLogs));
                        sysLog(`Mirrored /back on ${linkedAgentId}.`, "sys");
                    } else {
                        sysLog(`Desync detected — /back applied to ${activeAgentId} only.`, "warn");
                    }
                }
            } else { sysLog("History is at baseline. Cannot revert further.", "warn"); }
            return;
        }

        // Secret, so not in `commands`. Anywhere else it is just an invalid command.
        if (cmd === "/vala" && activeAgentId === "D1-VE") {
            sysLog("ANOMALOUS CONNECTION ESTABLISHED.", "err");
            openChatInterface("VALA");
            return;
        }

        if (cmd === "/comms enable")  { comms.setEnabled(true);  return; }
        if (cmd === "/comms disable") { comms.setEnabled(false); return; }

        if (cmd === "/link") { sysLog("No agent specified. Use /link [agent].", "err"); return; }

        if (cmd.startsWith("/link ")) {
            const rawTarget = text.slice(6).trim().toUpperCase();
            if (!rawTarget) { sysLog("No agent specified. Use /link [agent].", "err"); return; }
            const targetId = Object.keys(agentProfiles).find(id => id.toUpperCase() === rawTarget);
            if (!targetId) { sysLog(`Unknown agent: ${rawTarget}`, "err"); return; }
            if (targetId === activeAgentId) { sysLog(`${activeAgentId} is already linked to itself. Use /unlink first.`, "err"); return; }
            const currentLink = getLinkedAgent();
            if (currentLink && currentLink !== targetId) { sysLog(`${activeAgentId} is already linked to ${currentLink}. Use /unlink first.`, "err"); return; }
            const targetCurrentLink = agentLinks[targetId] || Object.entries(agentLinks).find(([, to]) => to === targetId)?.[0] || null;
            if (targetCurrentLink && targetCurrentLink !== activeAgentId) { sysLog(`${targetId} is already linked to ${targetCurrentLink}. Use /unlink first.`, "err"); return; }
            setLinkedAgent(targetId);
            sysLog(`Link established between ${activeAgentId} and ${targetId}.`, "sys");
            const linkColor      = targetId      === 'VALA' ? "#ff5555" : "#ffaa00";
            const linkColorOther = activeAgentId === 'VALA' ? "#ff5555" : "#ffaa00";
            addMessageToChat("SYSTEM", `Link established with ${targetId}.`, linkColor);
            saveToAgentLog(targetId, "SYSTEM", `Link established with ${activeAgentId}.`, linkColorOther);
            updateSendButton();
            return;
        }

        if (cmd === "/unlink") {
            const currentLink = getLinkedAgent();
            if (!currentLink) { sysLog("No active link to sever.", "warn"); return; }
            clearLinkedAgent();
            sysLog(`Link severed between ${activeAgentId} and ${currentLink}.`, "sys");
            const severColor      = currentLink   === 'VALA' ? "#ff5555" : "#ffaa00";
            const severColorOther = activeAgentId === 'VALA' ? "#ff5555" : "#ffaa00";
            addMessageToChat("SYSTEM", `Link severed with ${currentLink}.`, severColor);
            saveToAgentLog(currentLink, "SYSTEM", `Link severed with ${activeAgentId}.`, severColorOther);
            updateSendButton();
            return;
        }

        sysLog(`INVALID COMMAND: ${text}`, "err");
        return;
    }

    // Regular message
    chatInput.value = '';
    updateGhost();
    await sendMessage(activeAgentId, text);
}

// A file that failed to load gets another try, so no agent ever runs without a profile
async function haveProfiles(agentIds) {
    await loadAllPrompts();
    return agentIds.every(id => backendPrompts[id]);
}

// Typed and spoken messages both end up here. A transcript can land after the
// operator has left, so this names its agent and never reads activeAgentId for it.
async function sendMessage(agentId, text) {
    const linkedAgentId = getLinkedAgent(agentId);
    deliver(agentId, 'USER', text, '#ffffff');
    sysLog(`Operator sent transmission to Agent ${agentId}.`);
    lockInput();
    if (!await haveProfiles([agentId, linkedAgentId].filter(Boolean))) {
        deliver(agentId, "SYSTEM", "Connection lost. Transmission failed.", "#ff5555");
        unlockInput();
        return;
    }

    const agentProfile   = agentProfiles[agentId];
    const typingId       = "type-" + Date.now();
    if (activeAgentId === agentId) renderConnecting(typingId);

    const model          = local.get('or_model') || defaultModel;
    const opNameRaw      = local.get('cfg_op_name') || "Operator";
    const userInfo       = local.get('cfg_user_info') || "No background.";
    const logHistory     = readChatLog(agentId);
    const currentDateTime = new Date().toLocaleString('en-US', { hour12: false });
    const { endpoint, headers } = buildRequestTarget();

    const loreSection        = buildLore((logHistory.slice(-10).map(m => m.text).join(" ") + " " + text).toLowerCase());
    const voiced             = comms.isEnabled();
    const combinedSystemPrompt = buildAgentSysPrompt(agentId, linkedAgentId, opNameRaw, userInfo, loreSection, currentDateTime, voiced);
    const apiMessages        = [{ role: "system", content: combinedSystemPrompt }, ...buildApiMsgsFromLog(logHistory.slice(-200), agentId)];

    let reply;
    try {
        reply = splitReply(await callAPI(endpoint, headers, { model, messages: apiMessages }, () => markReconnecting(typingId)), voiced);
    } catch {
        removeMessage(typingId);
        deliver(agentId, "SYSTEM", "Connection lost. Transmission failed.", "#ff5555");
        sysLog(`Connection error communicating with Agent ${agentId}.`, "err");
        unlockInput();
        return;
    }

    removeMessage(typingId);
    deliver(agentId, agentId, reply.text, agentProfile.color);
    sysLog(`Agent ${agentId} responded.`);
    speakIfViewing([agentId, linkedAgentId].filter(Boolean), agentId, reply);

    if (linkedAgentId) {
        deliver(linkedAgentId, 'USER', text, '#ffffff');
        deliver(linkedAgentId, agentId, reply.text, agentProfile.color);

        const linkedLog       = readChatLog(linkedAgentId);
        const linkedVoiced    = comms.isEnabled();
        const linkedSysPrompt = buildAgentSysPrompt(linkedAgentId, agentId, opNameRaw, userInfo, buildLore(linkedLog.slice(-10).map(m => m.text).join(" ")), currentDateTime, linkedVoiced);
        const linkedApiMessages = [{ role: "system", content: linkedSysPrompt }, ...buildApiMsgsFromLog(linkedLog.slice(-200), linkedAgentId)];

        const linkedTypingId = "lnk-op-" + Date.now();
        if (activeAgentId === agentId) renderConnecting(linkedTypingId, true);

        let linkedReply;
        try {
            linkedReply = splitReply(await callAPI(endpoint, headers, { model, messages: linkedApiMessages }, () => markReconnecting(linkedTypingId)), linkedVoiced);
        } catch {
            removeMessage(linkedTypingId);
            if (activeAgentId === agentId) renderMessage("SYSTEM", `Connection lost. ${linkedAgentId} did not respond.`, "#ff5555");
            sysLog(`Connection error communicating with Agent ${linkedAgentId}.`, "err");
            unlockInput();
            return;
        }

        removeMessage(linkedTypingId);
        deliver(linkedAgentId, linkedAgentId, linkedReply.text, agentProfiles[linkedAgentId].color);
        deliver(agentId, linkedAgentId, linkedReply.text, agentProfiles[linkedAgentId].color);
        sysLog(`Agent ${linkedAgentId} responded.`);
        speakIfViewing([agentId, linkedAgentId], linkedAgentId, linkedReply);
    }

    unlockInput();
}

// ============================================================================
// HANDLE LINK BUTTON
// ============================================================================
async function handleLink() {
    if (!activeAgentId || !getLinkedAgent() || isWaitingForResponse || isDictating) return;
    const linkedAgentId = getLinkedAgent();
    const agentId       = activeAgentId;

    lockInput();
    btnSendChat.textContent = '[ ... ]';
    if (!await haveProfiles([agentId, linkedAgentId])) {
        if (activeAgentId === agentId) renderMessage("SYSTEM", "Connection lost. Transmission failed.", "#ff5555");
        unlockInput();
        return;
    }

    const opNameRaw      = local.get('cfg_op_name') || "Operator";
    const userInfo       = local.get('cfg_user_info') || "No background.";
    const model          = local.get('or_model') || defaultModel;
    const currentDateTime = new Date().toLocaleString('en-US', { hour12: false });
    const { endpoint, headers } = buildRequestTarget();

    const restoreInput = () => { unlockInput(); };

    // Step 1: linked agent speaks
    const linkedLog    = readChatLog(linkedAgentId);
    const linkedVoiced = comms.isEnabled();
    const linkedSysPrompt = buildAgentSysPrompt(linkedAgentId, agentId, opNameRaw, userInfo, buildLore(linkedLog.slice(-10).map(m => m.text).join(" ")), currentDateTime, linkedVoiced);
    const linkedApiMsgs   = [{ role: "system", content: linkedSysPrompt }, ...buildApiMsgsFromLog(linkedLog.slice(-200), linkedAgentId)];

    const linkedTypingId = "lnk-t-" + Date.now();
    if (activeAgentId === agentId) renderConnecting(linkedTypingId, true);

    let linkedResponse;
    try {
        linkedResponse = splitReply(await callAPI(endpoint, headers, { model, messages: linkedApiMsgs }, () => markReconnecting(linkedTypingId)), linkedVoiced);
    } catch {
        removeMessage(linkedTypingId);
        if (activeAgentId === agentId) renderMessage("SYSTEM", `Connection lost. ${linkedAgentId} did not respond.`, "#ff5555");
        sysLog(`Link error: ${linkedAgentId} failed to respond.`, "err");
        restoreInput(); return;
    }

    removeMessage(linkedTypingId);
    deliver(linkedAgentId, linkedAgentId, linkedResponse.text, agentProfiles[linkedAgentId].color);
    deliver(agentId, linkedAgentId, linkedResponse.text, agentProfiles[linkedAgentId].color);
    sysLog(`Agent ${linkedAgentId} transmitted to ${agentId}.`);
    speakIfViewing([agentId, linkedAgentId], linkedAgentId, linkedResponse);

    // Step 2: active agent responds
    const activeLog    = readChatLog(agentId);
    const activeVoiced = comms.isEnabled();
    const activeSysPrompt = buildAgentSysPrompt(agentId, linkedAgentId, opNameRaw, userInfo, buildLore(activeLog.slice(-10).map(m => m.text).join(" ")), currentDateTime, activeVoiced);
    const activeApiMsgs   = [{ role: "system", content: activeSysPrompt }, ...buildApiMsgsFromLog(activeLog.slice(-200), agentId)];

    const activeTypingId = "act-t-" + Date.now();
    if (activeAgentId === agentId) renderConnecting(activeTypingId);

    let activeResponse;
    try {
        activeResponse = splitReply(await callAPI(endpoint, headers, { model, messages: activeApiMsgs }, () => markReconnecting(activeTypingId)), activeVoiced);
    } catch {
        removeMessage(activeTypingId);
        if (activeAgentId === agentId) renderMessage("SYSTEM", `Connection lost. ${agentId} did not respond.`, "#ff5555");
        sysLog(`Link error: ${agentId} failed to respond.`, "err");
        restoreInput(); return;
    }

    removeMessage(activeTypingId);
    deliver(agentId, agentId, activeResponse.text, agentProfiles[agentId].color);
    deliver(linkedAgentId, agentId, activeResponse.text, agentProfiles[agentId].color);
    sysLog(`Agent ${agentId} responded to ${linkedAgentId}.`);
    speakIfViewing([agentId, linkedAgentId], agentId, activeResponse);

    restoreInput();
}

// ============================================================================
// INPUT EVENT LISTENERS
// ============================================================================
btnSendChat.addEventListener('click', () => {
    if (getLinkedAgent() && chatInput.value.trim() === '') { handleLink(); }
    else { handleSend(); }
});

chatInput.addEventListener('keydown', (e) => {
    // An IME's keys pick and confirm words. Safari only marks them with 229.
    if (e.isComposing || e.keyCode === 229) return;
    if (cmdAutocomplete.style.display !== 'none') {
        if (e.key === 'ArrowDown') { e.preventDefault(); setAcIndex(Math.min(acIndex + 1, acVisible.length - 1)); return; }
        if (e.key === 'ArrowUp')   { e.preventDefault(); setAcIndex(Math.max(acIndex - 1, 0)); return; }
        if (e.key === 'Escape')    { hideAutocomplete(); return; }
        if ((e.key === 'Tab' || e.key === 'Enter') && acIndex >= 0) { e.preventDefault(); applyAutocomplete(acVisible[acIndex]); return; }
    }
    if (e.key === 'Enter') {
        if (getLinkedAgent() && chatInput.value.trim() === '') { handleLink(); }
        else { handleSend(); }
    }
});

chatInput.addEventListener('input', () => {
    updateSendButton();
    updateGhost();
    const val = chatInput.value;
    if (!val || !val.startsWith('/')) { hideAutocomplete(); return; }
    if (val.startsWith('/link ') && val.length > '/link '.length) { hideAutocomplete(); return; }
    renderAutocomplete(commands.filter(c => c.cmd.startsWith(val.toLowerCase())));
});

chatInput.addEventListener('keyup', updateSendButton);
chatInput.addEventListener('blur', () => setTimeout(hideAutocomplete, 150));

// ============================================================================
// CROSS-MODULE EVENTS
// ============================================================================
document.addEventListener('open-chat', (e) => openChatInterface(e.detail.agentId));

// Browser back button from chat → grid
document.addEventListener('nav-back-to-grid', leaveChat);

// History moved to a non-chat view that is not the grid — close, but leave the
// history entry we just landed on alone
document.addEventListener('nav-close-chat', closeChatInterface);

// Browser forward button to chat (no history push — already in stack)
document.addEventListener('nav-open-chat', (e) => openChatInterface(e.detail.agentId, false));

// ============================================================================
// DICTATION
// ============================================================================
// One push-to-talk message. It belongs to the agent on screen at press. Sending
// waits until it ends, and /comms disable always ends it.
// Spoken text goes straight to sendMessage and can never run a command, and the
// text box is left alone: whatever is typed there is still the operator's draft.
function beginDictation() {
    if (!activeAgentId || isWaitingForResponse) return null;
    const agentId = activeAgentId;
    const end = () => {
        isDictating = false;
        setSendEnabled(true);
    };

    isDictating = true;
    setSendEnabled(false);
    return {
        cancel: end,
        fail(reason) {
            end();
            if (activeAgentId === agentId) renderMessage('SYSTEM', reason, '#ff5555');
        },
        send(text) {
            end();
            sendMessage(agentId, text);     // locks again at once, for the reply
        },
    };
}

// ============================================================================
// COMMS HOST
// ============================================================================
// Everything comms may touch on this site. It gets nothing else, so anything it
// turns out to need is added here and in comms/README.md.
connectComms({
    mount:     document.getElementById('comms-root'),
    log:       sysLog,
    isMobile:  () => isMobile,
    isBusy:    () => isWaitingForResponse,
    announce(on) {
        document.dispatchEvent(new CustomEvent('comms-changed', { detail: { enabled: on } }));
        addMessageToChat("SYSTEM", on ? COMMS_ON_MSG : COMMS_OFF_MSG, SYSTEM_COLOR);
    },
    dictation: { begin: beginDictation },
    decider:   decider.connect('comms'),
    requestTranscription,
    requestSpeech,
});