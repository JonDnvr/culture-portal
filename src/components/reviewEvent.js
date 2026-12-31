/** Opens the Culture review's screens (App listens): 'setup', 'settle', or 'recap'. */
export const openReview = (mode, id = null) => window.dispatchEvent(new CustomEvent('cp-review', { detail: { mode, id } }));
/** Opens "How to practice it" for every behavior, at one of them when given (App listens). */
export const openHowto = (id = null) => window.dispatchEvent(new CustomEvent('cp-howto', { detail: { id } }));
