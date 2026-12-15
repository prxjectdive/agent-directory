// ============================================================================
// COMMS UI — builds the comm module and owns every class and label on it
// ============================================================================
function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
}

export function createUI(mount) {
    document.head.append(el('link', {
        rel: 'stylesheet',
        href: new URL('./comms.css', import.meta.url).href,
    }));

    const status = el('span', { id: 'mute-status-text', textContent: 'COMMS: SLEEP' });
    const button = el('button', { id: 'btn-ptt', className: 'btn-ptt asleep', title: 'Push To Talk' });
    const panel  = el('div', { id: 'comm-module', className: 'comm-module' },
        el('div', { className: 'speaker-grill' }),
        button,
    );
    mount.replaceChildren(el('div', { className: 'mute-switch-wrapper' }, status), panel);

    const setStatus = (text) => { status.textContent = text; };
    // What push-to-talk is doing. Kept, because enabling again mid-message redraws it
    let activity = null;
    const showActivity = () => setStatus(`COMMS: ${activity ?? 'ENABLED'}`);

    return {
        setStatus,
        showListening()    { activity = 'LISTENING';    showActivity(); },
        showTranscribing() { activity = 'TRANSCRIBING'; showActivity(); },
        showIdle()         { activity = null;           showActivity(); },
        showSyncing() {
            setStatus('COMMS: SYNCING...');
            status.classList.add('enabled');
            status.classList.remove('muted');
        },
        showEnabled() {
            showActivity();
            status.classList.remove('muted');
            panel.classList.add('active');
            button.classList.remove('muted', 'asleep');
        },
        showFailed() {
            setStatus('COMMS: FAIL');
            status.classList.add('muted');
        },
        showDisabled() {
            setStatus('COMMS: DISABLED');
            status.classList.add('muted');
            status.classList.remove('enabled');
            panel.classList.remove('active');
            button.classList.add('muted', 'asleep');
        },
        setBusy:    (busy) => { button.classList.toggle('muted', busy); },
        setPressed: (down) => { button.classList.toggle('active', down); },

        onPushToTalk(press, release) {
            button.addEventListener('mousedown', (e) => { if (e.button === 0) press(); });
            button.addEventListener('touchstart', (e) => { e.preventDefault(); press(); });
            window.addEventListener('mouseup', release);
            button.addEventListener('touchend', (e) => { e.preventDefault(); release(); });
            // A call, notification or system gesture ends the touch without a touchend
            button.addEventListener('touchcancel', release);
            // Switching tabs while held means the mouseup never arrives
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') release();
            });
        },
    };
}
