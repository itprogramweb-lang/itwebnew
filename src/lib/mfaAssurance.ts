export const MFA_STEP_UP_MAX_AGE_SECONDS = 15 * 60;

export function hasRecentTotpVerification(input: {
  currentLevel?: string | null;
  currentAuthenticationMethods?: unknown;
}): boolean {
  if (input.currentLevel !== "aal2" || !Array.isArray(input.currentAuthenticationMethods)) return false;
  const cutoff = Math.floor(Date.now() / 1000) - MFA_STEP_UP_MAX_AGE_SECONDS;
  return input.currentAuthenticationMethods.some((entry) =>
    typeof entry === "object" && entry !== null &&
    "method" in entry && "timestamp" in entry &&
    entry.method === "totp" && typeof entry.timestamp === "number" &&
    Number.isFinite(entry.timestamp) && entry.timestamp >= cutoff && entry.timestamp <= Math.floor(Date.now() / 1000) + 60
  );
}
