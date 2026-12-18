// ============================================================================
// WIRED PROFILE — the operator's own panel at the top of the WIRED screen
// ============================================================================
// The button in the panel's top right reads REGISTER AVATAR until the operator
// has registered one (registering is avatar creation), then EDIT AVATAR.
// Nobody can register yet, so it always starts unregistered; when accounts
// exist, call setWiredRegistered() with the real state.

import { showWiredToast } from './toast.js';

export function initWiredProfile() {
    setWiredRegistered(false);
    // Avatar creation does not exist yet, so either label only says so
    document.getElementById('wired-user-action')?.addEventListener('click', () => {
        showWiredToast('COMING SOON', 'Avatar creation is under construction.');
    });
}

export function setWiredRegistered(registered) {
    const btn = document.getElementById('wired-user-action');
    if (!btn) return;
    btn.textContent = registered ? 'EDIT AVATAR' : 'REGISTER AVATAR';
    btn.setAttribute('aria-label', registered ? 'Edit your avatar' : 'Register your avatar');
    btn.dataset.state = registered ? 'edit' : 'register';
}
