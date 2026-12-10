/** A second platform administrator: given only by an administrator with two-step sign-in, confirmed by email, never the last one removed. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma, withUser } from "../../src/lib/db";
import { registerSeeker } from "../../src/lib/services/community";
import { setPlatformAdmin } from "../../src/lib/services/account-moderation";
import { newCompany, newPlatformAdmin, PASSWORD } from "./helpers";

after(() => prisma.$disconnect());
const uid = () => Math.random().toString(36).slice(2, 8);

test("granting and removing platform administrator access", async () => {
  const admin = await newPlatformAdmin();
  const email = `second-${uid()}@example.test`;
  const { userId } = await registerSeeker({ name: "Second Admin", email, password: PASSWORD });

  await assert.rejects(setPlatformAdmin(admin.id, userId, true, email), /two-step sign-in/);
  await withUser(admin.id, (tx) => tx.user.update({ where: { id: admin.id }, data: { mfaEnabledAt: new Date(), mfaSecret: "test-secret" } }));
  await assert.rejects(setPlatformAdmin(admin.id, userId, true, "wrong@example.test"), /Type the person's email/);
  const co = await newCompany("adminco");
  const coUser = await prisma.user.findUniqueOrThrow({ where: { id: co.userId } });
  await assert.rejects(setPlatformAdmin(admin.id, co.userId, true, coUser.email), /separate email/);

  await setPlatformAdmin(admin.id, userId, true, email.toUpperCase());
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).isPlatformAdmin, true);
  await assert.rejects(setPlatformAdmin(admin.id, admin.id, false, (await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })).email), /your own/);

  await setPlatformAdmin(admin.id, userId, false, email);
  assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).isPlatformAdmin, false);
});
