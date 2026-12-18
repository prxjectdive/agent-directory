// ============================================================================
// AVATAR OPTIONS — the customization selector under the AVATAR view window
// ============================================================================
// Categories across the top; the chosen one's options go in the grid below, five
// square images to a row, scrolling down. Choosing a category changes nothing
// about the avatar. Once choosing an option does, it has to go through
// the padlock's draft (avatar-lock.js), so it is only saved by locking.
const CATEGORIES = ['Head', 'Body', 'Face', 'Hair', 'Tops', 'Bottoms', 'Shoes'];
// TEST STAND-IN: blank squares per category until there are options with images.
// A category not listed here is empty. One with named parts shows a row of
// sub-categories over the chosen one's grid
const PLACEHOLDERS = { Head: 12, Body: 6, Tops: 23, Bottoms: 17, Shoes: 9, Hair: { Style: 10, Color: 14 },
    Face: { Eyes: 14, 'Eye Color': 12, Eyebrows: 9, Mouth: 11, Accessories: 16 } };

export function initAvatarOptions() {
    const box = document.getElementById('avatar-options');
    if (!box) return;

    const choices = Object.assign(document.createElement('div'), { className: 'avatar-choices', id: 'avatar-choices' });
    choices.setAttribute('role', 'tabpanel');

    // A row of tabs over one panel: click, or the arrow keys, chooses
    function tabRow(names, { className, label, idPrefix, panel, onChoose }) {
        const list = Object.assign(document.createElement('div'), { className });
        list.setAttribute('role', 'tablist');
        list.setAttribute('aria-label', label);
        const tabs = names.map(name => {
            const tab = Object.assign(document.createElement('button'), { type: 'button', className: 'avatar-cat', textContent: name });
            tab.id = `${idPrefix}-${name.toLowerCase().replace(' ', '-')}`;
            tab.setAttribute('role', 'tab');
            tab.setAttribute('aria-controls', panel.id);
            return tab;
        });
        function choose(chosen) {
            for (const tab of tabs) {
                tab.setAttribute('aria-selected', String(tab === chosen));
                tab.tabIndex = tab === chosen ? 0 : -1;     // one Tab stop; arrows move within
            }
            panel.setAttribute('aria-labelledby', chosen.id);
            onChoose(chosen.textContent);
        }
        list.addEventListener('click', (e) => {
            const tab = e.target.closest('.avatar-cat');
            if (tab) choose(tab);
        });
        list.addEventListener('keydown', (e) => {
            const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
            const at = tabs.indexOf(e.target);
            if (!step || at < 0) return;
            e.preventDefault();
            const next = tabs[(at + step + tabs.length) % tabs.length];
            choose(next);
            next.focus();
        });
        list.append(...tabs);
        choose(tabs[0]);
        return list;
    }

    function squares(count) {
        const tiles = Object.assign(document.createElement('div'), { className: 'avatar-grid' });
        for (let i = 0; i < count; i++) {
            tiles.append(Object.assign(document.createElement('div'), { className: 'avatar-option' }));
        }
        return tiles;
    }

    // The sub-category row, and the grid of the one chosen
    function subcategories(category, parts) {
        const grid = Object.assign(document.createElement('div'), { id: 'avatar-subchoices' });
        grid.setAttribute('role', 'tabpanel');
        const list = tabRow(Object.keys(parts), {
            className: 'avatar-subcats', label: `${category} part`, idPrefix: 'avatar-sub', panel: grid,
            onChoose: name => {
                grid.replaceChildren(squares(parts[name]));
                choices.scrollTop = 0;
            },
        });
        return [list, grid];
    }

    function contents(category) {
        const options = PLACEHOLDERS[category];
        if (!options) return [];
        if (typeof options === 'number') return [squares(options)];
        return subcategories(category, options);
    }

    const list = tabRow(CATEGORIES, {
        className: 'avatar-cats', label: 'Customization category', idPrefix: 'avatar-cat', panel: choices,
        onChoose: category => {
            choices.replaceChildren(...contents(category));
            choices.scrollTop = 0;
        },
    });
    box.append(list, choices);
}
