// ============================================================================
// AVATAR LOCK — the name and the padlock in the AVATAR header
// ============================================================================
// The title is the avatar's name, and can be typed over. The padlock:
//   - not registered: open. Clicking asks for a username and password;
//     submitting registers and locks the avatar.
//   - locked: nothing to click. Making a change unlocks it, and putting things
//     back as they were locks it again, with no password.
//   - unlocked, with changes: clicking asks for the password to lock it again.
// An avatar can't be locked without a name: the name field bounces and stays
// red until it is clicked. Each keystroke counts as a change.
// The account remembers what was locked in, so locked is worked out, not stored.
// Changes that aren't locked in live in memory only: a refresh drops them.
//
// There is no account server yet, so the account lives on this device: the
// username, and a salted PBKDF2 hash to check the password against. The
// password itself is never stored or sent. Anyone with the browser's developer
// tools can still remove the lock: it is not real protection until a server
// does the checking.
import { local } from '../storage.js';
import { attachTip } from './tooltip.js';
import { setWiredRegistered } from './profile.js';

const KEY        = 'wired_avatar';
const OLD_NAME_KEY = 'wired_avatar_name';   // where unlocked edits used to be kept
const ITERATIONS = 600000;

function readAccount() {
    try {
        const a = JSON.parse(local.get(KEY));
        return a?.username && a.salt && a.hash ? a : null;
    } catch { return null; }
}

const toHex   = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
const fromHex = hex => Uint8Array.from(hex.match(/../g) ?? [], h => parseInt(h, 16));

async function hashPassword(password, salt) {
    const key  = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256);
    return toHex(new Uint8Array(bits));
}

export function initAvatarLock() {
    const buttons = document.querySelectorAll('.avatar-lock');
    const dialog  = document.getElementById('avatar-account');
    const form    = dialog.querySelector('form');
    const { username, password } = form.elements;
    const submit  = form.querySelector('[type="submit"]');
    const title   = dialog.querySelector('#avatar-account-title');
    const note    = dialog.querySelector('.avatar-account-note');
    const error   = dialog.querySelector('.config-error');

    const names = document.querySelectorAll('.avatar-name');
    let attempt = 0;            // a closed popup abandons the hashing it started

    // Everything the lock protects, as it stands on screen. It is written to the
    // account only by locking. Add customization choices here as they arrive.
    let draft = '';             // the avatar's name
    // Capitals don't count: the title shows the name in capitals either way
    const isLocked = () => readAccount()?.saved?.toUpperCase() === draft.toUpperCase();
    const save = account => local.set(KEY, JSON.stringify(account));

    function showName() {
        for (const input of names) input.value = draft;
    }
    // Back to what was last locked in
    function revert() {
        draft = readAccount()?.saved ?? '';
        showName();
    }

    // The name field bounces and glows red until it is clicked
    function askForName() {
        for (const input of names) {
            input.classList.remove('missing');
            void input.offsetWidth;             // so that a second press bounces again
            input.classList.add('missing');
        }
    }
    function stopAsking() {
        for (const input of names) input.classList.remove('missing');
    }

    for (const input of names) {
        let before = '';        // the name as it was, for Escape
        input.addEventListener('focus', () => {
            stopAsking();
            before = draft;
        });
        input.addEventListener('input', () => {
            const name = input.value.trim();
            if (name === draft) return;
            draft = name;
            for (const other of names) if (other !== input) other.value = name;
            show();             // the padlock follows each keystroke
        });
        input.addEventListener('blur', showName);       // tidy away stray spaces
        input.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter' && e.key !== 'Escape') return;
            e.preventDefault();
            if (e.key === 'Escape') {                   // undo
                draft = before;
                showName();
                show();
            }
            input.blur();
        });
    }

    function show() {
        const locked = isLocked();
        for (const button of buttons) {
            button.classList.toggle('locked', locked);
            button.setAttribute('aria-disabled', String(locked));
            button.setAttribute('aria-label', locked ? 'Avatar locked' : 'Lock avatar');
            button.dataset.tip = locked ? '' : 'Lock avatar';
        }
    }

    // The one popup, for registering or for locking again
    function open() {
        const account = readAccount();
        title.textContent  = account ? 'LOCK AVATAR' : 'CREATE ACCOUNT';
        note.textContent   = account ? 'Enter your password to lock in your changes.' : 'Submitting locks your avatar.';
        submit.textContent = account ? '[ LOCK ]' : '[ CREATE & LOCK ]';
        username.value     = account?.username ?? '';
        username.readOnly  = account !== null;
        password.autocomplete = account ? 'current-password' : 'new-password';
        dialog.showModal();
        if (account) password.focus();
    }

    // The whole title row is a way in to the name, not just the letters
    for (const row of document.querySelectorAll('.avatar-title-row')) {
        row.addEventListener('click', (e) => {
            if (e.target.closest('button, input')) return;
            const input = row.querySelector('.avatar-name');
            input.focus();
            input.setSelectionRange(input.value.length, input.value.length);
        });
    }

    for (const button of buttons) {
        attachTip(button);
        button.addEventListener('click', () => {
            if (isLocked()) return;
            if (draft) open();
            else askForName();
        });
    }

    form.addEventListener('submit', async (e) => {
        e.preventDefault();                 // nothing leaves the page
        const mine = ++attempt;
        const account = readAccount();
        const salt = account ? fromHex(account.salt) : crypto.getRandomValues(new Uint8Array(16));
        submit.disabled = true;
        error.hidden = true;
        let hash;
        try {
            hash = await hashPassword(password.value, salt);
        } catch (err) {
            console.error('Could not hash the password:', err);
            if (mine !== attempt) return;
            fail('This browser can\'t check passwords here.');
            return;
        }
        if (mine !== attempt) return;
        if (account && hash !== account.hash) {
            password.value = '';
            password.focus();
            fail('Wrong password.');
            return;
        }
        save(account ? { ...account, saved: draft }
                     : { username: username.value, salt: toHex(salt), hash, saved: draft });
        dialog.close();
        show();
        setWiredRegistered(true);           // after the popup is out of the way
    });

    function fail(message) {
        error.textContent = message;
        error.hidden = false;
        submit.disabled = false;
    }

    dialog.querySelector('.drawer-close').addEventListener('click', () => dialog.close());
    // The form fills the dialog, so a press on the dialog itself is the backdrop
    dialog.addEventListener('pointerdown', (e) => { if (e.target === dialog) dialog.close(); });
    dialog.addEventListener('close', () => {
        attempt++;
        form.reset();                       // no password left behind
        submit.disabled = false;
        error.hidden = true;
    });

    // Registered or wiped in another tab
    window.addEventListener('storage', (e) => {
        if (e.key !== null && e.key !== KEY) return;
        dialog.close();
        revert();
        show();
        setWiredRegistered(readAccount() !== null);
    });
    // Accounts saved before `saved` existed carried a locked flag instead
    const old = readAccount();
    if (old && old.saved === undefined && old.locked !== false) save({ ...old, saved: local.get(OLD_NAME_KEY) ?? '' });
    local.remove(OLD_NAME_KEY);
    revert();
    show();
    setWiredRegistered(readAccount() !== null, true);
}
