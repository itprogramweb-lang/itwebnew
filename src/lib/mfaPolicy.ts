// MFA enrollment policy. Optional is what the owner wants for ordinary viewing. Required can be switched back on by
// the host operator (itweb-config apply MFA_ENROLLMENT_POLICY=required, which is audited there) without a code change.
// Step-up for sensitive actions does not depend on this setting: it is always on.
export type MfaEnrollmentPolicy = "optional" | "required";

export function mfaEnrollmentPolicy(env: Record<string, string | undefined> = process.env): MfaEnrollmentPolicy {
  return env.MFA_ENROLLMENT_POLICY?.trim().toLowerCase() === "required" ? "required" : "optional";
}

/** Must the session prove aal2 before looking? Enrolled accounts always; everyone when enrollment is required. */
export const mustVerifyToLook = (policy: MfaEnrollmentPolicy, enrolled: boolean) => policy === "required" || enrolled;
