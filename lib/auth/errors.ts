export function isTemporaryAuthError(error: { status?: number; name?: string }) {
  return error.name === "AuthRetryableFetchError" || error.status === 429 ||
    (error.status !== undefined && error.status >= 500)
}
