// ============================================================================
// WIRED PROFILE — the operator's own panel at the top of the WIRED screen
// ============================================================================
// The button in the panel's top right reads REGISTER AVATAR until the operator
// has registered one (locking the avatar for the first time, avatar-lock.js),
// then EDIT. Seen, the label changes with the matrix effect, left to right;
// unseen, at once.
import { morphText } from './toast.js';

// The width where index.html swaps the side panel for drawers
const narrow = window.matchMedia('(max-width: 850px)');

let stopMorph = null;

export function initWiredProfile() {
    // Either label opens the AVATAR panel, by way of the tab that already does:
    // the side tab on desktop, the drawer tab on narrow screens
    document.getElementById('wired-user-action')?.addEventListener('click', () => {
        document.querySelector(narrow.matches ? '#avatar-tab' : '.panel-tab[data-panel="avatar"]')?.click();
    });
}

// `instant` skips the effect, for setting the label as the page loads
export function setWiredRegistered(registered, instant = false) {
    const btn = document.getElementById('wired-user-action');
    const state = registered ? 'edit' : 'register';
    if (!btn || btn.dataset.state === state) return;
    btn.dataset.state = state;
    btn.setAttribute('aria-label', registered ? 'Edit your avatar' : 'Register your avatar');

    const label = registered ? 'EDIT' : 'REGISTER AVATAR';
    const old = btn.textContent;
    stopMorph?.();
    stopMorph = null;
    if (instant || !isSeen(btn) || matchMedia('(prefers-reduced-motion: reduce)').matches) btn.textContent = label;
    else stopMorph = morphText([btn], [old], [label], { sweep: true });
}

// On screen and not under anything, such as a drawer
function isSeen(el) {
    const box = el.getBoundingClientRect();
    if (document.hidden || !box.width) return false;
    return el.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
}
