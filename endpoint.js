// ============================================================================
// ENDPOINT: what counts as an endpoint the operator can save and send to
// ============================================================================
// It has to be absolute. Without a scheme, fetch treats it as a path on this site,
// and the API key would go to GitHub Pages.
export const ENDPOINT_MSG = "API Endpoint/Proxy URL must be a full URL, starting with https://";

export function isValidEndpoint(value) {
    const url = (value || "").trim();
    if (!/^https?:\/\//i.test(url)) return false;
    try { return !!new URL(url).hostname; } catch { return false; }
}
