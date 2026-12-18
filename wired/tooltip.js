// ============================================================================
// TOOLTIP — a small label just above the element
// ============================================================================
// Shows the element's data-tip. It lives on <body> with fixed positioning, so
// no panel's edges can clip it, and it is kept inside the window. Touch gets no
// tooltip. The element needs its own aria-label: this is for the eyes only.

const GAP = 6;          // px between the element and the label
let tip = null;

function place(el) {
    if (!el.dataset.tip) return;
    if (!tip) {
        tip = Object.assign(document.createElement('div'), { className: 'wired-tip' });
        tip.setAttribute('aria-hidden', 'true');
        document.body.append(tip);
    }
    tip.textContent = el.dataset.tip;
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const { offsetWidth: w, offsetHeight: h } = tip;
    tip.style.left = `${Math.max(4, Math.min(r.left + r.width / 2 - w / 2, innerWidth - w - 4))}px`;
    // Under the element only when there is no room above it
    tip.style.top = `${r.top - GAP - h >= 0 ? r.top - GAP - h : r.bottom + GAP}px`;
}

const hide = () => { if (tip) tip.hidden = true; };

export function attachTip(el) {
    el.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') place(el); });
    el.addEventListener('focus', () => { if (el.matches(':focus-visible')) place(el); });
    // A click changes what the element does, or removes it
    for (const type of ['pointerleave', 'blur', 'click']) el.addEventListener(type, hide);
}
