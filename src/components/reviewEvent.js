/** Opens the Culture review's screens (App listens): 'setup', 'settle', or 'recap'. */
export const openReview = (mode, id = null) => window.dispatchEvent(new CustomEvent('cp-review', { detail: { mode, id } }));
