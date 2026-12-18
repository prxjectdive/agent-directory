// ============================================================================
// MODEL VIEWER — the VIEW tab: which agent is loaded, and its labels
// ============================================================================
// The 3D window itself is panels/stage-viewer.js, shared with the AVATAR panel.
import { createViewer } from './stage-viewer.js';

// ============================================================================
// MODEL REGISTRY — add agents here as models become available
// ============================================================================
export const MODEL_REGISTRY = {
    "D1-VE": "models/D1-VE.glb",
    // "X8-G":  "models/X8-G.glb",
    // "S-0L":  "models/S-0L.glb",
    // "SK-1N": "models/SK-1N.glb",
};

// ============================================================================
// STATE
// ============================================================================
let viewer         = null;
let wrapperEl      = null;
let viewerEls      = [];     // moved as a set between side panel and drawer
let modelAgentId   = null;   // loaded, or loading

// ============================================================================
// INIT — lazy, called once when the MODEL tab is first opened
// ============================================================================
export function initModelViewer(container) {
    if (wrapperEl) {
        if (wrapperEl.parentNode !== container) mountViewer(container);
        handleResize();
        return;
    }

    // -- The window (takes remaining space)
    wrapperEl = document.createElement('div');
    wrapperEl.className = 'avatar-view model-view';

    // -- Info bar
    const infoBar = document.createElement('div');
    infoBar.style.cssText = `
        flex-shrink:0; display:flex; justify-content:space-between; align-items:center;
        padding:8px 0 6px; font-size:0.75em; color:#555;
        text-transform:uppercase; letter-spacing:1px;
        border-top:1px dashed #1a1a1a; margin-top:6px;
    `;
    // Fixed markup, no interpolation — both spans are filled via textContent.
    infoBar.innerHTML = `
        <span id="mv-label">UNIT: NONE</span>
        <span id="mv-status">IDLE</span>
    `;

    // -- Controls hint
    const hint = document.createElement('div');
    hint.style.cssText = `
        flex-shrink:0; font-size:0.65em; color:#555;
        padding-top:8px; letter-spacing:1px; text-transform:uppercase;
    `;
    const onMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || window.innerWidth <= 850;
    hint.textContent = onMobile
        ? 'DRAG: ROTATE  //  PINCH: ZOOM'
        : 'DRAG: ROTATE  //  SCROLL: ZOOM';
    viewerEls = [wrapperEl, infoBar, hint];
    mountViewer(container);

    // boot.js calls this before it registers the history router, so it must not
    // throw: without WebGL the viewer is null and every load is a no-op
    viewer = createViewer(wrapperEl);
    if (!viewer) infoBar.querySelector('#mv-status').textContent = 'UNAVAILABLE';
}

function mountViewer(container) {
    container.style.flexDirection = 'column';
    container.style.gap           = '0';
    container.style.padding       = '1.5vw';
    container.style.overflow      = 'hidden';
    container.append(...viewerEls);
}

export function handleResize() {
    viewer?.resize();
}

function setStatus(unit, status, colour) {
    const label = document.getElementById('mv-label');
    const state = document.getElementById('mv-status');
    if (label) label.textContent = unit;
    if (state) { state.textContent = status; state.style.color = colour; }
}

// ============================================================================
// UNLOAD — return the viewer to its default empty state
// ============================================================================
export function unloadAgentModel() {
    modelAgentId = null;
    if (!viewer) return;
    viewer.unload();
    setStatus('UNIT: NONE', 'IDLE', '#555');
}

// ============================================================================
// LOAD MODEL
// ============================================================================
export async function loadAgentModel(agentId) {
    const path = MODEL_REGISTRY[agentId];
    if (!path || !viewer || modelAgentId === agentId) return;
    modelAgentId = agentId;
    setStatus(`UNIT: ${agentId}`, 'SYNCING...', '#ffaa00');

    try {
        // false: the operator left the evaluation while this was downloading
        if (await viewer.load(path, 'LOADING MODEL...')) setStatus(`UNIT: ${agentId}`, 'LOADED', '#a3ffaa');
    } catch (err) {
        modelAgentId = null;
        console.error('[MODEL VIEWER] Failed to load:', path, err);
        wrapperEl.querySelector('.avatar-view-message').textContent = 'ERROR: MODEL NOT FOUND';
        setStatus('// LOAD FAILED //', 'ERROR', '#ff5555');
    }
}
