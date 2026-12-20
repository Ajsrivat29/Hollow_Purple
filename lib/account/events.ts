/** Tells the header (and anything else listening) that someone signed in or out on this page. */
export const AUTH_CHANGED = "el:auth";

export const announceAuth = () => window.dispatchEvent(new Event(AUTH_CHANGED));
