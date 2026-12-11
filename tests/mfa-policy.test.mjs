import test from "node:test";
import assert from "node:assert/strict";
import { mfaEnrollmentPolicy, mustVerifyToLook } from "../src/lib/mfaPolicy.ts";

test("optional is the default and only an exact 'required' turns enrollment on", () => {
  for (const v of [undefined, "", "optional", "off", "true", "requiredd", " optional "]) assert.equal(mfaEnrollmentPolicy({ MFA_ENROLLMENT_POLICY: v }), "optional", String(v));
  for (const v of ["required", " Required ", "REQUIRED"]) assert.equal(mfaEnrollmentPolicy({ MFA_ENROLLMENT_POLICY: v }), "required");
});

test("who must verify before looking", () => {
  assert.equal(mustVerifyToLook("optional", false), false);
  assert.equal(mustVerifyToLook("optional", true), true);
  assert.equal(mustVerifyToLook("required", false), true);
  assert.equal(mustVerifyToLook("required", true), true);
});
