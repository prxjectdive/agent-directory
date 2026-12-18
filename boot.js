// ============================================================================
// BOOT — entry point: config panel, agent directory, drawers, history router
// ============================================================================
import {
    sysLog, loadAllPrompts, setGridScrollPosition, gridScrollPosition, activeAgentId, isMobile,
    getApiKey, setApiKey, forgetApiKey, isRememberApiKey, migrateLegacyApiKey,
    isCustomModelAllowed, MODEL_GATE_MSG, sealChatLogs
} from './core.js';
import { openChatInterface } from './chat.js';
import { connectDecider, decider } from './decider-bridge.js';
import { local, session } from './storage.js';
import { ENDPOINT_MSG, isValidEndpoint } from './endpoint.js';
import { initMusicPlayer } from './panels/music-player.js';
import { initWiredBanner, closeWiredUpdates } from './wired/banner.js';
import { initWiredUsers } from './wired/users.js';
import { hideWiredToast } from './wired/toast.js';
import { initWiredProfile } from './wired/profile.js';
import { initAvatarView } from './wired/avatar-view.js';
import { initAvatarLock } from './wired/avatar-lock.js';
import { initAvatarOptions } from './wired/avatar-options.js';
import { initModelViewer, loadAgentModel, unloadAgentModel, handleResize as modelViewerResize, MODEL_REGISTRY } from './panels/model-viewer.js';

// ============================================================================
// CSP REPORTING
// ============================================================================
// The policy in index.html is load-bearing: add an external asset without also
// adding its directive and the resource simply never arrives, often with no
// obvious error. Name the directive that refused it so the next person is not
// guessing. Console only — operators get in-world wording, diagnostics stay here.
//
// Note the blind spot: a module worker whose *import graph* is refused reports
// nothing here, because the violation happens inside the worker and the worker
// never runs to report it. The decider's model runs in one.
document.addEventListener('securitypolicyviolation', (e) => {
    // Chrome reports the granular directive (script-src-elem, style-src-attr).
    // The policy only spells out the base ones, so point at the line that
    // actually exists rather than at a directive nobody will find.
    const fixIn = e.effectiveDirective.replace(/-(elem|attr)$/, '');
    console.error(
        `[CSP] ${e.effectiveDirective} blocked ${e.blockedURI || '(inline)'}` +
        (e.sourceFile ? ` (from ${e.sourceFile}:${e.lineNumber})` : '') +
        ` — if this resource is expected, add its origin to ${fixIn} in index.html.`
    );
});

// ============================================================================
// STORAGE REPORTING
// ============================================================================
document.addEventListener('storage-failed', () => {
    sysLog("Local storage unavailable. New records last until reload.", "err");
});

// ============================================================================
// DOM REFS
// ============================================================================
const screenEl        = document.getElementById('screen');
const mainScreen      = document.getElementById('main-content');
const mainHeader      = document.getElementById('main-header');
const agentGrid       = document.getElementById('agent-grid');
const blacksiteBanner = document.getElementById('blacksite-banner');
const configPanel     = document.getElementById('config-interface');
const btnOpenConfig   = document.getElementById('btn-open-config');
const btnCloseConfig  = document.getElementById('btn-close-config');
const btnSaveConfig   = document.getElementById('btn-save-config');
const cfgProxyUrl     = document.getElementById('cfg-proxy-url');
const cfgApiKey       = document.getElementById('cfg-api-key');
const cfgModel        = document.getElementById('cfg-model');
const cfgModelError   = document.getElementById('cfg-model-error');
// Built here rather than in index.html, which can be an older cached copy
const cfgEndpointError = Object.assign(document.createElement('p'), { id: 'cfg-endpoint-error', className: 'config-error', hidden: true });
cfgProxyUrl.after(cfgEndpointError);
const cfgOpName       = document.getElementById('cfg-op-name');
const cfgUserInfo     = document.getElementById('cfg-user-info');
const cfgRememberKey  = document.getElementById('cfg-remember-key');
const btnFailsafe     = document.getElementById('btn-failsafe');
const btnResetConfig  = document.getElementById('btn-reset-config');
const configFields    = document.getElementById('config-fields');
const failsafeWarning = document.getElementById('failsafe-warning');
const evalButtons     = document.querySelectorAll('.eval-trigger');

// Desktop panel tabs
const panelTabs       = document.querySelectorAll('.panel-tab');
const panelModel      = document.getElementById('panel-model');
// panel-<name> for every data-panel: AGENTS' and WIRED's alike
const panels          = Object.fromEntries([...panelTabs].map(t => [t.dataset.panel, document.getElementById(`panel-${t.dataset.panel}`)]));

// Mobile drawers
const logTab          = document.getElementById('log-tab');
const tapeTab         = document.getElementById('tape-tab');
const modelTab        = document.getElementById('model-tab');
const logDrawer       = document.getElementById('log-drawer');
const logOverlay      = document.getElementById('log-overlay');
const logDrawerOutput = document.getElementById('log-drawer-output');
const logDrawerClose  = document.getElementById('log-drawer-close');
const tapeDrawer      = document.getElementById('tape-drawer');
const tapeOverlay     = document.getElementById('tape-overlay');
const tapeDrawerClose = document.getElementById('tape-drawer-close');
const modelDrawer     = document.getElementById('model-drawer');
const modelOverlay    = document.getElementById('model-overlay');
const modelDrawerOutput = document.getElementById('model-drawer-output');
const modelDrawerClose  = document.getElementById('model-drawer-close');

// ============================================================================
// RETURNING TO THE GRID
// ============================================================================
// Every view pushed over the grid records how deep it is. Leaving by button goes back
// that far: replacing the entry instead would leave a Back press that does nothing.
let returning = false;

function returnToGrid() {
    const depth = history.state?.depth;
    if (depth > 0) {
        returning = true;       // the view is already closed when the popstate arrives
        history.go(-depth);
    } else {
        history.replaceState({ view: 'grid' }, '');
    }
}

document.addEventListener('nav-returned', returnToGrid);

// ============================================================================
// DESKTOP PANEL TABS
// ============================================================================
panelTabs.forEach(tab => {
    tab.addEventListener('click', () => {
        const target = tab.dataset.panel;
        panelTabs.forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        for (const [name, panel] of Object.entries(panels)) panel.style.display = name === target ? 'flex' : 'none';
        if (target === 'model') showModelIn(panelModel);
    });
});

// ============================================================================
// MAIN PANEL TABS — AGENTS / WIRED (v2.0)
// ============================================================================
// WIRED is a layer over the screen, so AGENTS keeps whatever view it was on
// (grid, config or an open chat) and comes back as it was. Not in history:
// Back still steps through the directory's own views.
const mainTabs     = document.querySelectorAll('.main-tab');
const wiredContent = document.getElementById('wired-content');
initWiredBanner();
initWiredUsers();
initWiredProfile();
initAvatarView();
initAvatarLock();
initAvatarOptions();

mainTabs.forEach(tab => {
    tab.addEventListener('click', () => {
        const net = tab.dataset.net;
        if (tab.classList.contains('active')) return;
        mainTabs.forEach(t => {
            const on = t === tab;
            t.classList.toggle('active', on);
            t.setAttribute('aria-selected', String(on));
        });
        wiredContent.classList.toggle('open', net === 'wired');
        sidePanelFor(net);
        followPageScroll();
        if (net !== 'wired') { closeWiredUpdates(); hideWiredToast(); }
        sysLog(net === 'wired' ? "Operator dialed into the WIRED. No carrier." : "Operator returned to Agent Directory.");
    });
});

// On phones the AGENTS / WIRED tabs sit at the top of the page and scroll away
// with it. The page is whichever view is showing: the directory's screen, or
// WIRED over it. Only phones use the value (see .main-tabs in index.html).
const mainTabsEl = document.querySelector('.main-tabs');
function followPageScroll() {
    const page = wiredContent.classList.contains('open') ? wiredContent : screenEl;
    // Past 60px they're well off the top; no need to keep counting
    mainTabsEl.style.setProperty('--page-scroll', Math.min(page.scrollTop, 60));
}
screenEl.addEventListener('scroll', followPageScroll, { passive: true });
wiredContent.addEventListener('scroll', followPageScroll, { passive: true });

// A chat or System Configuration open on AGENTS: on phones the AGENTS / WIRED
// tabs step aside there (see .agent-view in index.html). Both views are shown
// and hidden through their inline display, so that's what is watched.
const agentViews = [document.getElementById('chat-interface'), configPanel];
const syncAgentView = () => document.body.classList.toggle('agent-view',
    agentViews.some(el => el && el.style.display && el.style.display !== 'none'));
agentViews.forEach(el => el && new MutationObserver(syncAgentView).observe(el, { attributes: true, attributeFilter: ['style'] }));

// Each page has its own side tabs beside LOGS: TAPE and VIEW on AGENTS, AVATAR
// (yours) and EVALUATION (the avatar you're evaluating) on WIRED. Each page
// remembers which was open, and switching pages reopens that one (LOGS the
// first time). The tape keeps playing while hidden. Open phone drawers close
// on the way.
const lastPanel = { agents: 'log', wired: 'log' };
function sidePanelFor(net) {
    const from = net === 'wired' ? 'agents' : 'wired';
    lastPanel[from] = document.querySelector('.panel-tab.active')?.dataset.panel ?? 'log';
    document.body.classList.toggle('on-wired', net === 'wired');
    document.querySelector(`.panel-tab[data-panel="${lastPanel[net]}"]`)?.click();
    closeAllDrawers();
}

function showModelIn(container) {
    initModelViewer(container);
    modelViewerResize();
    if (activeAgentId && MODEL_REGISTRY[activeAgentId]) loadAgentModel(activeAgentId);
}

// There is one viewer. The drawer claims it when opened; hand it back when the
// window widens past the breakpoint with the VIEW tab showing.
window.matchMedia('(max-width: 850px)').addEventListener('change', (e) => {
    if (!e.matches && panelModel.style.display === 'flex') showModelIn(panelModel);
});

// ============================================================================
// MOBILE LOG DRAWER
// ============================================================================
function openLogDrawer() {
    closeAllDrawers();
    logDrawer.classList.add('open');
    logOverlay.classList.add('open');
    logDrawerOutput.scrollTop = logDrawerOutput.scrollHeight;
}
function closeLogDrawer() {
    logDrawer.classList.remove('open');
    logOverlay.classList.remove('open');
}

logTab.addEventListener('click', openLogDrawer);
logDrawerClose.addEventListener('click', closeLogDrawer);
logOverlay.addEventListener('click', closeLogDrawer);

// Expose for core.js VALA easter egg
document.addEventListener('close-log-drawer', closeLogDrawer);

// ============================================================================
// MOBILE TAPE DRAWER
// ============================================================================
function openTapeDrawer() {
    closeAllDrawers();
    tapeDrawer.classList.add('open');
    tapeOverlay.classList.add('open');
}
function closeTapeDrawer() {
    tapeDrawer.classList.remove('open');
    tapeOverlay.classList.remove('open');
}

tapeTab.addEventListener('click', openTapeDrawer);
tapeDrawerClose.addEventListener('click', closeTapeDrawer);
tapeOverlay.addEventListener('click', closeTapeDrawer);

// ============================================================================
// MOBILE MODEL DRAWER
// ============================================================================
function openModelDrawer() {
    closeAllDrawers();
    modelDrawer.classList.add('open');
    modelOverlay.classList.add('open');
    setTimeout(() => showModelIn(modelDrawerOutput), 300);
}
function closeModelDrawer() {
    modelDrawer.classList.remove('open');
    modelOverlay.classList.remove('open');
}

modelTab.addEventListener('click', openModelDrawer);
modelDrawerClose.addEventListener('click', closeModelDrawer);
modelOverlay.addEventListener('click', closeModelDrawer);

// ============================================================================
// MOBILE WIRED DRAWERS — AVATAR and EVALUATION, placeholders for now
// ============================================================================
const wiredDrawers = ['avatar', 'evaluation'].map(name => {
    const drawer  = document.getElementById(`${name}-drawer`);
    const overlay = document.getElementById(`${name}-overlay`);
    const close   = () => { drawer.classList.remove('open'); overlay.classList.remove('open'); };
    document.getElementById(`${name}-tab`).addEventListener('click', () => {
        closeAllDrawers();
        drawer.classList.add('open');
        overlay.classList.add('open');
    });
    document.getElementById(`${name}-drawer-close`).addEventListener('click', close);
    overlay.addEventListener('click', close);
    return close;
});

function closeAllDrawers() {
    closeLogDrawer();
    closeTapeDrawer();
    closeModelDrawer();
    wiredDrawers.forEach(close => close());
}

// The 3D model belongs to the agent's evaluation — tear it down on exit so the
// viewer sits at its default empty state back on the directory grid.
document.addEventListener('chat-opened', (e) => {
    const { agentId } = e.detail;
    if (!MODEL_REGISTRY[agentId]) unloadAgentModel();
    // Preload on desktop only — mobile waits for the drawer
    if (!isMobile) showModelIn(panelModel);
});

document.addEventListener('chat-closed', () => {
    closeModelDrawer();
    unloadAgentModel();
});

// ============================================================================
// MAIN SCREEN — shown immediately on load (boot sequence removed)
// ============================================================================
function showMain() {
    mainScreen.style.display = 'flex';
    screenEl.scrollTop       = 0;
    const migrated = migrateLegacyApiKey();
    loadStoredDates();
    initSystemConfig();
    if (!isMobile) initModelViewer(panelModel);
    returnToGrid();     // a reload can land on a chat's entry
    sysLog("SYSTEM BOOT COMPLETE.", "sys");
    sysLog("Operator logged in to agent directory.", "warn");
    if (migrated) {
        sysLog("API key moved out of local storage — it now lasts for this session only.", "warn");
        sysLog("Re-enable retention in System Configuration if wanted.", "warn");
    }
}

// ============================================================================
// CONFIGURATION
// ============================================================================
// The wording lives in core.js so the panel and the system log can never drift
// apart — the operator should read the same sentence wherever it surfaces.
function setModelError(show) {
    cfgModelError.textContent = show ? MODEL_GATE_MSG : "";
    cfgModelError.hidden      = !show;
    // Either field resolves it, so both are flagged — the operator picks one.
    cfgProxyUrl.classList.toggle('flag-required', show || !cfgEndpointError.hidden);
    cfgApiKey.classList.toggle('flag-required', show);
}

function setEndpointError(show) {
    cfgEndpointError.textContent = show ? ENDPOINT_MSG : "";
    cfgEndpointError.hidden      = !show;
    cfgProxyUrl.classList.toggle('flag-required', show || !cfgModelError.hidden);
}

function initSystemConfig() {
    cfgProxyUrl.value       = local.get('or_proxy_url') || "";
    cfgApiKey.value         = getApiKey();
    cfgRememberKey.checked  = isRememberApiKey();
    cfgModel.value          = local.get('or_model')     || "";
    cfgOpName.value         = local.get('cfg_op_name')  || "";
    cfgUserInfo.value       = local.get('cfg_user_info') || "";
    setEndpointError(false);
    setModelError(false);
}

// Clear the complaint the moment the operator starts satisfying it, from any of
// the three fields involved — a message that outlives the problem reads as a bug.
[cfgModel, cfgApiKey, cfgProxyUrl].forEach(field =>
    field.addEventListener('input', () => { if (!cfgModelError.hidden) setModelError(false); })
);

cfgProxyUrl.addEventListener('input', () => { if (!cfgEndpointError.hidden) setEndpointError(false); });

// Unticking the box is itself the instruction to stop persisting — it takes
// effect now, not on save, so the key never outlives the operator's intent.
cfgRememberKey.addEventListener('change', () => {
    setApiKey(cfgApiKey.value.trim(), cfgRememberKey.checked);
    sysLog(cfgRememberKey.checked
        ? "API key will be retained on this device."
        : "API key retention disabled — key cleared from local storage.", "warn");
});

// ============================================================================
// FAILSAFE — wipe this device back to factory defaults
// ============================================================================
let failsafeArmed = false;

function setFailsafeMode(on) {
    failsafeArmed = on;
    configFields.style.display    = on ? 'none'  : 'flex';
    failsafeWarning.style.display = on ? 'flex'  : 'none';
    btnFailsafe.style.display     = on ? 'none'  : 'block';
    btnSaveConfig.style.display   = on ? 'none'  : 'block';
    btnResetConfig.style.display  = on ? 'block' : 'none';
    // While armed, RESET is the only red control — CANCEL steps back to neutral
    // so the destructive button is not one of two identical-looking options.
    btnCloseConfig.style.color       = on ? '#888' : '#ff5555';
    btnCloseConfig.style.borderColor = on ? '#888' : '#ff5555';
}

// Only ever the keys this app owns. localStorage is shared with every other
// page on this origin, so localStorage.clear() would take out unrelated
// projects' data — see SITE-NOTES.md.
const APP_KEYS     = ['or_proxy_url', 'or_model', 'or_api_key', 'or_api_key_remember', 'cfg_op_name', 'cfg_user_info', 'wired_avatar', 'wired_avatar_name'];
const APP_PREFIXES = ['chat_log_', 'eval_date_'];
// Each tab has its own session storage, so a wipe leaves a timestamp for the others.
// Open tabs get it as an event, sleeping ones compare it when they next load.
const FAILSAFE_AT   = 'failsafe_at';
const FAILSAFE_SEEN = 'failsafe_seen';

// Only this tab's copies: the event can arrive late, after new data was saved elsewhere
function honourFailsafe(at) {
    if (!at || session.get(FAILSAFE_SEEN) === at) return false;
    session.remove('or_api_key');
    session.set(FAILSAFE_SEEN, at);
    return true;
}

window.addEventListener('storage', (e) => {
    if (e.key !== FAILSAFE_AT || !honourFailsafe(e.newValue)) return;
    sealChatLogs();
    location.reload();
});
honourFailsafe(local.get(FAILSAFE_AT));
// A tab restored from the page cache got neither the event nor a load
window.addEventListener('pageshow', (e) => {
    if (!e.persisted || !honourFailsafe(local.get(FAILSAFE_AT))) return;
    sealChatLogs();
    location.reload();
});

function purgeDeciderFiles() {
    // By prefix: other projects on this origin share Cache Storage too
    try {
        globalThis.caches?.keys()
            .then(names => Promise.all(names.filter(n => n.startsWith('prxjectdive-decider-')).map(n => caches.delete(n))))
            .catch(() => {});
    } catch { /* storage is blocked, so there is nothing to delete */ }
}

function wipeLocalData() {
    const doomed = local.keys().filter(k => APP_KEYS.includes(k) || APP_PREFIXES.some(p => k.startsWith(p)));
    doomed.forEach(k => local.remove(k));
    forgetApiKey();   // also clears the session copy
    purgeDeciderFiles();
    sealChatLogs();
    const at = String(Date.now());
    session.set(FAILSAFE_SEEN, at);
    local.set(FAILSAFE_AT, at);
    return doomed.length;
}

btnFailsafe.addEventListener('click', () => {
    setFailsafeMode(true);
    sysLog("FAILSAFE ARMED. Awaiting confirmation.", "warn");
});

btnResetConfig.addEventListener('click', () => {
    const wiped = wipeLocalData();
    sysLog(`FAILSAFE ENGAGED. ${wiped} record(s) purged. Rebooting terminal...`, "err");
    // Full reload so every view, card date and in-memory link returns to default
    setTimeout(() => location.reload(), 600);
});

btnOpenConfig.addEventListener('click', () => {
    sysLog("Operator accessed System Configuration.");
    setGridScrollPosition(screenEl.scrollTop);
    agentGrid.style.display       = 'none';
    blacksiteBanner.style.display = 'none';
    btnOpenConfig.style.display   = 'none';
    configPanel.style.display     = 'flex';
    setFailsafeMode(false);
    // Re-read storage on the way in as well as on the way out, so the fields can
    // never show something storage no longer agrees with. Also clears any leftover
    // validation state, so the panel always opens clean.
    initSystemConfig();
    history.pushState({ view: 'config', depth: (history.state?.depth ?? 0) + 1 }, '');
});

btnCloseConfig.addEventListener('click', () => {
    // While the failsafe is armed, CANCEL backs out of it rather than leaving
    // the panel — the operator is answering the warning, not closing settings.
    if (failsafeArmed) {
        setFailsafeMode(false);
        sysLog("Failsafe aborted.", "sys");
        return;
    }
    sysLog("Operator closed System Configuration.");
    configPanel.style.display     = 'none';
    agentGrid.style.display       = 'grid';
    blacksiteBanner.style.display = 'block';
    btnOpenConfig.style.display   = 'block';
    screenEl.scrollTop            = gridScrollPosition;
    initSystemConfig();
    returnToGrid();
});

btnSaveConfig.addEventListener('click', () => {
    const proxyUrl = cfgProxyUrl.value.trim();
    const apiKey   = cfgApiKey.value.trim();
    const model    = cfgModel.value.trim();

    // Refuse the whole save, not just the model field. Writing the rest would
    // leave the panel showing a model the site is not going to use. The panel
    // stays open with every entry intact, so nothing typed is lost.
    if (proxyUrl && !isValidEndpoint(proxyUrl)) {
        setEndpointError(true);
        cfgProxyUrl.focus();
        return;
    }
    if (model && !isCustomModelAllowed(apiKey, proxyUrl)) {
        setModelError(true);
        cfgModel.focus();
        return;
    }

    local.set('or_proxy_url', proxyUrl);
    setApiKey(apiKey, cfgRememberKey.checked);
    local.set('or_model',     model);
    local.set('cfg_op_name',  cfgOpName.value.trim());
    local.set('cfg_user_info', cfgUserInfo.value.trim());
    sysLog("Operator modified System Configuration settings.", "warn");
    btnCloseConfig.click();
});

// ============================================================================
// AGENT DIRECTORY
// ============================================================================
function loadStoredDates() {
    document.querySelectorAll('.card').forEach(card => {
        const saved = local.get(`eval_date_${card.getAttribute('data-agent-id')}`);
        const span  = card.querySelector('.eval-date');
        if (saved && span) span.textContent = saved;
    });
}

evalButtons.forEach(button => {
    button.addEventListener('click', function(e) {
        e.preventDefault();
        setGridScrollPosition(screenEl.scrollTop);
        const card    = this.closest('.card');
        const agentId = card.getAttribute('data-agent-id');
        const dateSpan = card.querySelector('.eval-date');
        sysLog(`Operator initiated evaluation protocol for agent ${agentId}.`);
        if (dateSpan) {
            const d       = new Date();
            const dateStr = `${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}/${d.getFullYear()}`;
            dateSpan.textContent = dateStr;
            local.set(`eval_date_${agentId}`, dateStr);
        }
        openChatInterface(agentId);
    });
});

// ============================================================================
// DECIDER HOST
// ============================================================================
// Everything the decider may touch on this site. Anything it turns out to need
// is added here and in decider/README.md.
// iPadOS says it's a Mac, and no Mac has a touchscreen. Only the decider cares: the
// layout stays desktop there.
const isPhoneOrTablet = () => isMobile || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
connectDecider({ isMobile: isPhoneOrTablet });

// Voice input is all that uses it, so the 200 MB waits for comms, and phones and
// iPads skip it (untested there). Until it's ready, voice messages send as cleaned.
document.addEventListener('comms-changed', (e) => {
    if (!e.detail.enabled) decider.unload();
    else if (!isPhoneOrTablet()) decider.load();
});

// ============================================================================
// INIT
// ============================================================================
await Promise.all([loadAllPrompts(), initMusicPlayer()]);
showMain();

// ============================================================================
// HISTORY ROUTER — single popstate listener for all views
// ============================================================================
window.addEventListener('popstate', (e) => {
    const view = e.state?.view;
    if (returning) {
        returning = false;
        if (view === 'grid' && !activeAgentId && configPanel.style.display !== 'flex') return;
    }

    if (view === 'grid') {
        // Back from chat or config
        mainScreen.style.display      = 'flex';
        configPanel.style.display     = 'none';
        blacksiteBanner.style.display = 'block';
        btnOpenConfig.style.display   = 'block';
        agentGrid.style.display       = 'grid';
        screenEl.scrollTop            = gridScrollPosition;
        if (activeAgentId) {
            // Coming from chat
            document.dispatchEvent(new CustomEvent('nav-back-to-grid'));
        } else {
            // Coming from config
            sysLog("Operator returned to Agent Directory.");
            initSystemConfig();
        }

    } else if (view === 'config') {
        // Back from save, or forward from grid
        mainScreen.style.display      = 'flex';
        if (activeAgentId) document.dispatchEvent(new CustomEvent('nav-close-chat'));
        sysLog("Operator accessed System Configuration.");
        setGridScrollPosition(screenEl.scrollTop);
        agentGrid.style.display       = 'none';
        blacksiteBanner.style.display = 'none';
        btnOpenConfig.style.display   = 'none';
        configPanel.style.display     = 'flex';
        setFailsafeMode(false);

    } else if (view === 'chat') {
        // Forward to chat
        mainScreen.style.display = 'flex';
        sysLog(`Operator resumed evaluation of Agent ${e.state.agentId}.`);
        document.dispatchEvent(new CustomEvent('nav-open-chat', { detail: { agentId: e.state.agentId } }));
    }
});