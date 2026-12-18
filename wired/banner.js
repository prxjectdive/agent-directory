// ============================================================================
// WIRED UPDATE BANNER — a ticker that only scrolls when its text doesn't fit
// ============================================================================
// The updates are the <li> items in index.html. When they are wider than the
// window, a copy is appended and the track slides left by exactly one copy's
// width, so the loop has no seam. Short text sits still.
//
// Pointing at it (or focusing it) holds the text at its beginning, so the start
// is readable without waiting for the loop; letting go scrolls on from there.
// Clicking it opens every update in full, in a popup over the WIRED screen.
//
// While it scrolls, letters passing through the faded ends are scrambled, like
// the toast's matrix effect: they decode as they slide in on the right and
// break up as they slide out on the left. Each letter has its own point in the
// zone where it turns, so they don't all flip in a line.

const SPEED    = 60;    // px per second, whatever the length
const ZONE     = 24;    // px at each end where letters scramble: the faded ends, no further
const GLYPH_MS = 50;    // how often scrambled letters change, as the toast
const GLYPHS   = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*';

let closePopup = () => {};

/** Close the updates popup if it's open (the tabs call this on switching). */
export function closeWiredUpdates() { closePopup(); }

export function initWiredBanner() {
    const banner = document.querySelector('.wired-banner');
    const win    = banner?.querySelector('.wired-banner-window');
    const track  = win?.querySelector('.wired-banner-track');
    if (!track) return;

    const items = [...track.children];
    let clones = [];
    // The real text, for the popup: what's on screen may be mid-scramble
    items.forEach(li => { li.dataset.text = li.textContent; });
    splitLetters(items);

    // ---- ticker -------------------------------------------------------------
    function layout() {
        clones.forEach(c => c.remove());
        clones = [];
        win.classList.remove('scrolling');

        // Hidden (WIRED not open): measure again once it has a size
        if (win.clientWidth === 0) return;

        const oneCopy = track.scrollWidth;
        if (oneCopy <= win.clientWidth) return;

        clones = items.map(li => {
            const c = li.cloneNode(true);
            c.setAttribute('aria-hidden', 'true');
            track.append(c);
            return c;
        });
        track.style.setProperty('--ticker-duration', `${oneCopy / SPEED}s`);
        win.classList.add('scrolling');
        measureLetters();
    }

    new ResizeObserver(layout).observe(win);

    // ---- scrambling at the ends ---------------------------------------------
    // Every letter's centre along the track, measured when the layout changes
    // (positions inside the track never move; the track does)
    let letters = [];
    function measureLetters() {
        restoreLetters();
        const left = track.getBoundingClientRect().left;
        letters = [...track.querySelectorAll('.wired-letter')].map(el => {
            const r = el.getBoundingClientRect();
            return { el, ch: el.dataset.ch, x: r.left + r.width / 2 - left, turn: Math.random(), shown: el.dataset.ch };
        });
    }
    function restoreLetters() {
        for (const l of letters) if (l.shown !== l.ch) { l.el.textContent = l.ch; l.shown = l.ch; }
    }
    document.fonts?.ready.then(() => { if (clones.length) measureLetters(); });

    let rolled = -Infinity;
    const scramble = (now) => {
        requestAnimationFrame(scramble);
        if (win.clientWidth === 0) return;                // WIRED closed
        if (!win.classList.contains('scrolling')) { restoreLetters(); return; }
        const w    = win.clientWidth;
        const held = win.classList.contains('held');     // at its start, unfaded on the left
        // Where the track is now, sliding, relative to the window
        const tx   = track.getBoundingClientRect().left - win.getBoundingClientRect().left;
        const reroll = now - rolled >= GLYPH_MS;
        if (reroll) rolled = now;
        for (const l of letters) {
            const x = l.x + tx;
            // How deep into an end zone: 0 at its inner edge, 1 at the banner's edge
            const depth = x > w - ZONE ? (x - (w - ZONE)) / ZONE
                        : x < ZONE && !held ? (ZONE - x) / ZONE
                        : 0;
            let want = l.ch;
            if (depth > l.turn && x > -ZONE && x < w + ZONE) {
                want = reroll || l.shown === l.ch
                    ? GLYPHS[Math.floor(Math.random() * GLYPHS.length)]
                    : l.shown;
            }
            if (want !== l.shown) { l.el.textContent = want; l.shown = want; }
        }
    };
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) requestAnimationFrame(scramble);

    // ---- hold at the beginning ----------------------------------------------
    // `held` switches the animation off, which puts the track back at its
    // start; switching it back on restarts the loop from there.
    // Only focus from the keyboard holds it. Focus that returns here when the
    // popup closes, or that a click leaves behind, must not, or the ticker
    // stays frozen until something else is clicked.
    let hovered = false, focused = false, returningFocus = false;
    const syncHeld = () => win.classList.toggle('held', hovered || focused);
    banner.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') { hovered = true; syncHeld(); } });
    banner.addEventListener('pointerleave', () => { hovered = false; syncHeld(); });
    banner.addEventListener('focus', () => {
        focused = !returningFocus && banner.matches(':focus-visible');
        syncHeld();
    });
    banner.addEventListener('blur',  () => { focused = false; syncHeld(); });

    // ---- popup --------------------------------------------------------------
    const overlay  = document.getElementById('wired-updates-popup');
    const list     = overlay.querySelector('.wired-popup-list');
    const popup    = overlay.querySelector('.wired-popup');
    const closeBtn = overlay.querySelector('.wired-popup-close');

    function open() {
        list.replaceChildren(...items.map(li => {
            const row = document.createElement('li');
            row.textContent = li.dataset.text;
            return row;
        }));
        overlay.hidden = false;
        closeBtn.focus();
        // Added during the opening click, after its own pointerdown: it can't
        // catch the press that opened it.
        document.addEventListener('pointerdown', onOutside, true);
        document.addEventListener('keydown', onEscape);
    }

    // restoreFocus: back to the banner after the X or Escape. A click elsewhere
    // keeps its own focus, so it isn't given back here.
    function close(restoreFocus) {
        if (overlay.hidden) return;
        const hadFocus = overlay.contains(document.activeElement);
        overlay.hidden = true;
        document.removeEventListener('pointerdown', onOutside, true);
        document.removeEventListener('keydown', onEscape);
        if (restoreFocus && hadFocus) {
            returningFocus = true;
            banner.focus();
            returningFocus = false;
        }
    }
    closePopup = () => close(false);

    // Any press outside the popup closes it: the backdrop, the side panel, the
    // tabs, the page around the monitor. Capture phase, so it runs before
    // whatever was pressed, and the press still goes through to it.
    function onOutside(e) {
        if (!popup.contains(e.target)) close(false);
    }

    // On the document, not the popup: clicking the popup's text moves focus
    // off the X, and Escape still has to work then.
    function onEscape(e) {
        if (e.key === 'Escape') { e.preventDefault(); close(true); }
    }

    banner.addEventListener('click', open);
    banner.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); }
    });
    closeBtn.addEventListener('click', () => close(true));
    overlay.addEventListener('keydown', (e) => {
        // One control inside: keep Tab from leaving the dialog
        if (e.key === 'Tab') { e.preventDefault(); closeBtn.focus(); }
    });
}

// Each letter in its own span, so the ends can scramble them one by one.
// Spaces stay as they are. The copies made for the loop are cloned from these.
function splitLetters(items) {
    for (const li of items) {
        const text = li.textContent;
        li.replaceChildren(...[...text].map(ch => {
            if (ch === ' ') return document.createTextNode(' ');
            const span = document.createElement('span');
            span.className = 'wired-letter';
            span.dataset.ch = ch;
            span.textContent = ch;
            return span;
        }));
    }
}
