/** Every way of choosing a password refuses easy ones, with the plain message. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma } from "../../src/lib/db";
import { registerSeeker } from "../../src/lib/services/community";
import { changePassword } from "../../src/lib/services/account";
import { PASSWORD } from "./helpers";

after(() => prisma.$disconnect());
const uid = () => Math.random().toString(36).slice(2, 8);

test("sign-up and password change refuse common, patterned and personal passwords", async () => {
  await assert.rejects(registerSeeker({ name: "Ngozi Eze", email: `ngozi-${uid()}@example.test`, password: "Password123!" }), /too easy to guess/);
  await assert.rejects(registerSeeker({ name: "Ngozi Eze", email: `ngozi-${uid()}@example.test`, password: "NgoziEze2025" }), /your name or email/);
  const { userId } = await registerSeeker({ name: "Ngozi Eze", email: `ngozi-${uid()}@example.test`, password: PASSWORD });
  await assert.rejects(changePassword(userId, PASSWORD, "qwertyuiop", null), /too easy to guess/);
  await changePassword(userId, PASSWORD, "blue mango kettle 7", null);
});
