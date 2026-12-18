// ============================================================================
// WIRED USERS — the other operators' cards, a page at a time
// ============================================================================
// Placeholders until accounts exist: the card in <template id="wired-user-card">
// repeated once per user on the current page. The pager in the section heading
// reads  < 1 2 3 4 ... 8 >  and moves between pages.
//
// PAGE_LIMIT is a soft limit: a page never stops part-way through a row. Once
// it reaches the limit it finishes the row it is on, so with 6 cards a row a
// page holds 30 (five full rows), with 4 a row exactly 28. The page size follows
// the grid, which fits as many columns as the width allows, and the pages are
// redrawn whenever the number of columns changes.

import { showWiredToast } from './toast.js';

const PAGE_LIMIT = 28;

// Columns in the grid right now (1 until it has been laid out once)
let columns = 1;
const pageSize = () => Math.ceil(PAGE_LIMIT / columns) * columns;

// Filler: enough pretend users for several pages, with a part-filled last page
// so the end of the list can be seen. Replace with the real count from the server.
const PLACEHOLDER_TOTAL = 200;

let page = 1;

export function initWiredUsers() {
    showPage(1, false);
    watchColumns();
    // Evaluating needs an avatar of your own, and registering one is avatar
    // creation, which doesn't exist yet: every operator is unregistered for now
    document.getElementById('wired-users')?.addEventListener('click', e => {
        if (!e.target.closest('.wired-evaluate')) return;
        showWiredToast('REGISTRATION REQUIRED', 'You must register your avatar to conduct an evaluation.');
    });
}

const pageCount = () => Math.max(1, Math.ceil(PLACEHOLDER_TOTAL / pageSize()));

/**
 * Count the grid's columns, and re-page when the count changes: resizing the
 * window, or the grid first becoming visible when WIRED opens. The first card
 * on screen stays on screen, on whichever page now holds it.
 */
function watchColumns() {
    const grid = document.getElementById('wired-users');
    if (!grid || !('ResizeObserver' in window)) return;
    new ResizeObserver(() => {
        const tracks = getComputedStyle(grid).gridTemplateColumns;
        // Not laid out yet (WIRED closed): the value is the CSS as written,
        // repeat(...), rather than one width per column
        if (!tracks || tracks === 'none' || tracks.includes('(')) return;
        const now = tracks.trim().split(/\s+/).length;
        if (now === columns) return;
        const firstShown = (page - 1) * pageSize();
        columns = now;
        showPage(Math.floor(firstShown / pageSize()) + 1, false);
    }).observe(grid);
}

function showPage(n, scroll = true) {
    const grid = document.getElementById('wired-users');
    const tpl  = document.getElementById('wired-user-card');
    if (!grid || !tpl) return;

    page = Math.min(Math.max(1, n), pageCount());
    const onPage = Math.min(pageSize(), PLACEHOLDER_TOTAL - (page - 1) * pageSize());
    grid.replaceChildren(...Array.from({ length: onPage }, () => tpl.content.cloneNode(true)));
    renderPager();

    // Bring the top of the list back into view, if it's been scrolled past
    const scroller = document.getElementById('wired-content');
    const head     = document.querySelector('.wired-section-head');
    if (scroll && scroller && head && scroller.scrollTop > head.offsetTop) {
        scroller.scrollTop = head.offsetTop - 20;
    }
}

/**
 * Which page numbers to show, with null for a gap: the first four near the
 * start, the last four near the end, otherwise the first, the last and the
 * current page with its neighbours. Everything when there are seven or fewer.
 */
function pageItems(current, total) {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    let shown;
    if (current <= 3)              shown = [1, 2, 3, 4, total];
    else if (current >= total - 2) shown = [1, total - 3, total - 2, total - 1, total];
    else                           shown = [1, current - 1, current, current + 1, total];
    const out = [];
    shown.forEach((p, i) => {
        if (i > 0 && p - shown[i - 1] > 1) out.push(null);
        out.push(p);
    });
    return out;
}

function renderPager() {
    const nav = document.getElementById('wired-pager');
    if (!nav) return;
    const total = pageCount();

    const button = (label, target, { current = false, disabled = false, aria } = {}) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'wired-page' + (current ? ' current' : '');
        b.textContent = label;
        b.disabled = disabled;
        if (aria) b.setAttribute('aria-label', aria);
        if (current) b.setAttribute('aria-current', 'page');
        b.addEventListener('click', () => showPage(target));
        return b;
    };

    const parts = [button('<', page - 1, { disabled: page === 1, aria: 'Previous page' })];
    for (const p of pageItems(page, total)) {
        if (p === null) {
            const gap = document.createElement('span');
            gap.className = 'wired-page-gap';
            gap.textContent = '...';
            parts.push(gap);
        } else {
            parts.push(button(String(p), p, { current: p === page, aria: `Page ${p}` }));
        }
    }
    parts.push(button('>', page + 1, { disabled: page === total, aria: 'Next page' }));
    // The pressed button is replaced, so hand focus on rather than drop it
    const hadFocus = nav.contains(document.activeElement);
    nav.replaceChildren(...parts);
    if (hadFocus) nav.querySelector('.wired-page.current')?.focus();
}
