export const DELETE_TIMEOUT_SECONDS = 600;

/**
 * Time a cleanup lets the operator run a deletion before falling back to
 * force-removing the finalizers. Long enough for a healthy operator to destroy
 * the remote resources and clear the finalizer, short enough not to stall the
 * suite on a stuck CR.
 */
export const GRACEFUL_DELETE_TIMEOUT_SECONDS = 120;
