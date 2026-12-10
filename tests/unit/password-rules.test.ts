import { test } from "node:test";
import assert from "node:assert/strict";
import { leakCountIn, leakQuery, passwordProblem, passwordRoot, PERSONAL_PASSWORD, WEAK_PASSWORD } from "../../src/lib/password-rules";

test("common passwords and their padded or look-alike variants are refused", () => {
  for (const p of ["Password123!", "P@ssw0rd2024", "iloveyou1234", "michael12345", "nigeria12345", "qwerty123456", "letmein2026!"]) assert.equal(passwordProblem(p), WEAK_PASSWORD, p);
});

test("repeats, runs and digits only are refused", () => {
  for (const p of ["1234567890", "0987654321", "qwertyuiop", "abcabcabca", "1111111111", "passwordpassword", "dogsdogs12", "08031234567"]) assert.equal(passwordProblem(p), WEAK_PASSWORD, p);
});

test("the person's own name or email is refused", () => {
  const who = { email: "ada.obi@example.test", name: "Ada Obi" };
  for (const p of ["Ada.Obi2024", "adaobi12345", "ADAOBI!!!!"]) assert.equal(passwordProblem(p, who), PERSONAL_PASSWORD, p);
});

test("ordinary long passwords and passphrases pass", () => {
  const who = { email: "ada.obi@example.test", name: "Ada Obi" };
  for (const p of ["correct horse battery staple", "Chioma@Lekki2025", "Lagos2026house!", "integration-test-pw", "a-long-password-123", "blue mango 7 kettle"]) assert.equal(passwordProblem(p, who), null, p);
});

test("root trims padding first, then reads look-alikes", () => {
  assert.equal(passwordRoot("P@ssw0rd!2"), "password");
  assert.equal(passwordRoot("2024Welcome!!"), "welcome");
});

test("leak lookup sends only the hash prefix and reads the count", () => {
  const { prefix, suffix } = leakQuery("password");
  assert.equal(prefix + suffix, "5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8");
  assert.equal(prefix.length, 5);
  assert.equal(leakCountIn(`0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n${suffix}:9545824\r\nFFFF:0`, suffix), 9545824);
  assert.equal(leakCountIn("ABC:3", suffix), 0);
});
