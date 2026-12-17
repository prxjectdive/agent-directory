// ============================================================================
// STORAGE: localStorage and sessionStorage that can't throw
// ============================================================================
// Storage can be full (the quota is shared by the whole origin) or blocked. A value
// that can't be written is kept in memory until reload, so what is read back is
// always what was last written. The site never uses either storage directly.
let warned = false;

function report(err) {
    console.error('Could not write to storage:', err);
    if (warned) return;
    warned = true;
    document.dispatchEvent(new CustomEvent('storage-failed'));   // boot.js tells the operator
}

// `area` is a function, because just reading window.localStorage throws when blocked
function createStore(area) {
    const unsaved = new Map();      // null is a removal that couldn't be written
    return {
        get(key) {
            if (unsaved.has(key)) return unsaved.get(key);
            try { return area().getItem(key); } catch { return null; }
        },
        set(key, value) {
            try {
                area().setItem(key, value);
                unsaved.delete(key);
            } catch (err) {
                unsaved.set(key, value);
                report(err);
            }
        },
        remove(key) {
            try {
                area().removeItem(key);
                unsaved.delete(key);
            } catch {
                unsaved.set(key, null);
            }
        },
        keys() {
            const keys = new Set(unsaved.keys());
            try {
                const store = area();
                for (let i = 0; i < store.length; i++) keys.add(store.key(i));
            } catch { /* blocked, so there is only what's in memory */ }
            return [...keys];
        },
    };
}

export const local   = createStore(() => localStorage);
export const session = createStore(() => sessionStorage);
