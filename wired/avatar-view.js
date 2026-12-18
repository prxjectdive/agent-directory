// ============================================================================
// AVATAR VIEW — the view window at the top of the AVATAR panel
// ============================================================================
// The window itself is panels/stage-viewer.js, the same one the VIEW tab uses.
// Its own copy, so what AGENTS has loaded in VIEW is left alone. There are no
// avatar models yet, so it shows the empty floor.
import { createViewer } from '../panels/stage-viewer.js';

// The one pair of sections moves to whichever of the side panel and the drawer
// is showing. Nothing is built until one of them is.
export function initAvatarView() {
    const sections = document.querySelector('.avatar-sections');
    const view = document.getElementById('avatar-view');
    if (!sections || !view) return;

    let built = false;
    const seen = new IntersectionObserver(entries => {
        for (const { isIntersecting, target } of entries) {
            if (!isIntersecting) continue;
            if (sections.parentNode !== target) target.append(sections);
            if (built) continue;
            built = true;                   // don't try again on every reopen
            createViewer(view)?.showStage();
        }
    });
    for (const id of ['panel-avatar', 'avatar-drawer']) seen.observe(document.getElementById(id));
}
