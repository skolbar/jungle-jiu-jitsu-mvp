import "server-only"

export function isSetupRoutesEnabled() {
  return process.env.NODE_ENV === "development" && process.env.ENABLE_SETUP_ROUTES === "true"
}
