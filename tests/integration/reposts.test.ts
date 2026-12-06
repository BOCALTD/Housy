/**
 * Reposts: putting someone else's property in front of your followers on Housy. One per person per item, never your own,
 * the owner and your followers hear about it, and it shows on your profile list.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { prisma, withPlatformAdmin, withUser } from "../../src/lib/db";
import { createAsset } from "../../src/lib/services/assets";
import { reviewListing, saveListingDraft, setListingStatus } from "../../src/lib/services/listings";
import { follow, registerSeeker, saveAgentProfile } from "../../src/lib/services/community";
import { repostButtonFor, repostsBy, repostState, setReposted } from "../../src/lib/services/reposts";
import type { Ctx } from "../../src/lib/services/context";
import { newCompany, newPlatformAdmin, PASSWORD } from "./helpers";

after(() => prisma.$disconnect());

const uid = () => Math.random().toString(36).slice(2, 8);

async function published(admin: { id: string }, co: Ctx) {
  const asset = await createAsset(co, { name: `Flat ${uid()}`, assetClass: "RESIDENTIAL", category: "Flat", companyRelationship: "OWNER" });
  await saveListingDraft(co, asset.id, { title: `Repost flat ${uid()}`, purpose: "RENT", price: "2,000,000", bedrooms: "2", city: "Lagos", state: "Lagos" } as never);
  await setListingStatus(co, asset.id, "PENDING_REVIEW");
  const l = await withPlatformAdmin(admin.id, (tx) => tx.listing.findFirstOrThrow({ where: { assetId: asset.id } }));
  await reviewListing(admin.id, l.id, "approve", "ok");
  return l;
}

test("reposts: one per person, never your own, owner and followers told, listed on the profile, taken back", async () => {
  const admin = await newPlatformAdmin();
  const owner = await newCompany("repostowner");
  const agent = await newCompany("repostagent");
  await saveAgentProfile(agent, { displayName: `Repost Agent ${uid()}`, headline: "", bio: "", listed: true, acceptsMessages: true });
  const fan = (await registerSeeker({ name: `Fan ${uid()}`, email: `fan-${uid()}@example.test`, password: PASSWORD })).userId;
  await follow(fan, "AGENT", agent.userId);
  const l = await published(admin, owner);

  await assert.rejects(setReposted(owner.userId, "LISTING", l.id, true), /yours/, "you cannot repost your own property");
  assert.equal(await repostButtonFor("LISTING", l.id, owner.userId), null, "no repost button on your own property");

  const s = await setReposted(agent.userId, "LISTING", l.id, true);
  assert.deepEqual(s, { reposts: 1, mine: true });
  assert.deepEqual(await setReposted(agent.userId, "LISTING", l.id, true), { reposts: 1, mine: true }, "reposting again changes nothing");

  const ownerNotes = await withUser(owner.userId, (tx) => tx.notification.findMany({ where: { userId: owner.userId, kind: "listing.repost" } }));
  assert.equal(ownerNotes.length, 1, "the owner hears about it once");
  const fanNotes = await withUser(fan, (tx) => tx.notification.findMany({ where: { userId: fan, kind: "listing.repost.follow" } }));
  assert.equal(fanNotes.length, 1, "followers of the reposter see it");
  assert.match(fanNotes[0].title, /reposted a property/);

  assert.ok((await repostsBy(agent.userId)).some((r) => r.kind === "LISTING" && r.id === l.id), "listed on the reposter's profile");
  assert.deepEqual(await repostState("LISTING", l.id, null), { reposts: 1, mine: false });

  assert.deepEqual(await setReposted(agent.userId, "LISTING", l.id, false), { reposts: 0, mine: false });
  assert.equal((await repostsBy(agent.userId)).length, 0);

  // Reposting again after taking it back counts again but does not tell anyone a second time.
  assert.deepEqual(await setReposted(agent.userId, "LISTING", l.id, true), { reposts: 1, mine: true });
  assert.equal(await withUser(owner.userId, (tx) => tx.notification.count({ where: { userId: owner.userId, kind: "listing.repost" } })), 1);
  assert.equal(await withUser(fan, (tx) => tx.notification.count({ where: { userId: fan, kind: "listing.repost.follow" } })), 1);
});
