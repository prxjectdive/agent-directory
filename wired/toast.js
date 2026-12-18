// ============================================================================
// WIRED TOAST — a short notice at the bottom of the WIRED screen
// ============================================================================
// One toast at a time:
//   - nothing showing: it rises into view
//   - a different one showing: the old message turns into the new one, letter
//     by letter, each passing through a few scrambled characters on the way
//     (VALA's matrix effect, much quicker). A line that grows changes from
//     the middle out; one that shrinks, from the ends in.
//   - the same one showing: it hops and glows, so a repeat press visibly lands
// Every show restarts the timer.
//
// The element is a polite live region, so screen readers announce it without
// moving focus. They're given the real text in a hidden copy; the scrambling
// letters on screen are hidden from them, so they hear the message once rather
// than every frame of the change.

const SHOW_MS   = 4000;
const MORPH_MS  = 320;      // the whole change, however long the message
const SCRAMBLE  = 0.5;      // share of that each letter spends scrambled (here 160 ms)
const GLYPH_MS  = 50;       // how often the scrambled letters change (VALA's: 40)
const GLYPHS    = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*';

let timer = null;
let morph = null;           // requestAnimationFrame id while the text is changing

export function showWiredToast(title, body) {
    const toast = document.getElementById('wired-toast');
    if (!toast) return;

    const showing = toast.classList.contains('show');
    const next    = title + '\n' + body;
    const same    = showing && toast.dataset.message === next;
    toast.dataset.message = next;

    if (same) {
        // Restart the hop even if the last one hasn't finished
        toast.classList.remove('nudge');
        void toast.offsetWidth;
        toast.classList.add('nudge');
    } else {
        toast.classList.remove('nudge');
        // What's on screen now, mid-change included, is what turns into the new text
        const old = showing ? lines(toast).map(s => s?.textContent ?? '') : null;
        build(toast, title, body);
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (old && !still) morphInto(toast, old, [title, body]);
        toast.classList.add('show');
    }
    clearTimeout(timer);
    timer = setTimeout(hideWiredToast, SHOW_MS);
}

export function hideWiredToast() {
    clearTimeout(timer);
    stopMorph();
    const toast = document.getElementById('wired-toast');
    if (!toast) return;
    toast.classList.remove('show', 'nudge');
    delete toast.dataset.message;
}

const lines = toast => [toast.querySelector('.wired-toast-title'), toast.querySelector('.wired-toast-body')];

// Visible title and body (hidden from screen readers), and the real text for them
function build(toast, title, body) {
    stopMorph();
    const line = (cls, text) => Object.assign(document.createElement('span'), { className: cls, textContent: text });
    const t = line('wired-toast-title', title);
    const b = line('wired-toast-body', body);
    t.setAttribute('aria-hidden', 'true');
    b.setAttribute('aria-hidden', 'true');
    toast.replaceChildren(t, b, line('wired-toast-sr', `${title}. ${body}`));
}

// Old and new are lined up on their middles (the toast is centred), the shorter
// padded with spaces. Two waves cross each line: the first turns old letters to
// noise, the second, SCRAMBLE behind it, settles the noise into the new letters,
// so every letter scrambles for as long as every other. A line getting longer
// is crossed from the middle out, spreading to its new width; one getting
// shorter, from the ends in, closing on its new width.
function morphInto(toast, olds, news) {
    const spans = lines(toast);
    const pairs = olds.map((o, n) => {
        const nw = news[n];
        const len = Math.max(o.length, nw.length);
        const pad = s => {
            const left = Math.floor((len - s.length) / 2);
            return ' '.repeat(left) + s + ' '.repeat(len - s.length - left);
        };
        return { from: pad(o), to: pad(nw), mid: (len - 1) / 2, inward: nw.length < o.length, noise: [] };
    });
    const start = performance.now();
    let rolled  = -Infinity;

    const step = (t) => {
        const p = Math.min(1, Math.max(0, (t - start) / MORPH_MS));
        const reroll = t - rolled >= GLYPH_MS;
        if (reroll) rolled = t;
        // Wave fronts as a share of the way across (middle to ends, or ends to middle)
        const scrambled = Math.min(1, p / (1 - SCRAMBLE));
        const settled   = Math.max(0, (p - SCRAMBLE) / (1 - SCRAMBLE));

        spans.forEach((span, n) => {
            const { from, to, mid, inward, noise } = pairs[n];
            const edge = mid / (mid + 1);
            let out = '';
            for (let i = 0; i < to.length; i++) {
                // How far the waves travel to reach this letter: from 0 where
                // they start to just under 1 where they end (under 1, so the
                // last letters get their scramble too before the end)
                const fromMiddle = Math.abs(i - mid) / (mid + 1);
                const d = inward ? edge - fromMiddle : fromMiddle;
                if (p >= 1 || d < settled) out += to[i];
                else if (d >= scrambled)   out += from[i];
                else if (from[i] === ' ' && to[i] === ' ') out += ' ';
                else {
                    if (reroll || !noise[i]) noise[i] = GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
                    out += noise[i];
                }
            }
            // The padding at the ends is trimmed, so the toast's width follows
            // the text as it changes; centring keeps the middle in place
            span.textContent = out.trim();
        });
        morph = p < 1 ? requestAnimationFrame(step) : null;
    };
    step(start);              // starts from the old text, never a flash of the new
}

function stopMorph() {
    if (morph) cancelAnimationFrame(morph);
    morph = null;
}
