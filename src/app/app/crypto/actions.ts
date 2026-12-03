"use server";

import { redirect } from "next/navigation";
import { requireMember } from "@/lib/auth";
import { act, messageFor, str, withNotice } from "@/lib/forms";
import { OPTIONS } from "@/lib/crypto-rules";
import { saveCryptoChoice, saveWallets, savePartnerBank, startPartnerAccount, refreshPartnerStatus } from "@/lib/services/crypto-payments";

const PAGE = "/app/crypto";

export async function choiceAction(form: FormData) {
  return act(PAGE, async () => {
    const m = await requireMember("settings.manage");
    const enabled = str(form, "enabled") === "on";
    const mode = str(form, "mode") === "LOCAL_CURRENCY" ? "LOCAL_CURRENCY" : "WALLET";
    await saveCryptoChoice(m, enabled, mode);
    return withNotice(PAGE, !enabled ? "Crypto payments are off for your company." : mode === "WALLET" ? "Saved. Buyers pay straight to your own wallets." : "Saved. Buyers' crypto is converted and paid to your bank.");
  });
}

export async function walletsAction(form: FormData) {
  return act(`${PAGE}#wallets-h`, async () => {
    const m = await requireMember("settings.manage");
    await saveWallets(m, OPTIONS.map((o) => ({ key: o.key, address: str(form, o.key) })));
    return `${withNotice(PAGE, "Wallets saved. Send yourself a small test payment before sharing a link with a buyer.")}#wallets-h`;
  });
}

/** Opens Busha's own identity-check page (outside Housy) once the company's account there exists. */
export async function partnerStartAction(form: FormData) {
  const m = await requireMember("settings.manage");
  let url = "";
  try {
    url = await startPartnerAccount(m, { email: str(form, "email"), phone: str(form, "phone"), incorporatedOn: str(form, "incorporatedOn"), addressLine: str(form, "addressLine"), city: str(form, "city"), state: str(form, "state"), postalCode: str(form, "postalCode") });
  } catch (err) {
    console.error(err);
    redirect(`${PAGE}?error=${encodeURIComponent(messageFor(err))}#partner-h`);
  }
  // Only the partner's own secure pages are followed.
  if (!/^https:\/\/([a-z0-9-]+\.)*busha\.(io|co|so)\//i.test(url)) redirect(`${PAGE}?error=${encodeURIComponent("The identity check page could not be opened. Try again shortly.")}#partner-h`);
  redirect(url);
}

export async function partnerRefreshAction() {
  return act(`${PAGE}#partner-h`, async () => {
    const m = await requireMember("settings.manage");
    const s = await refreshPartnerStatus(m);
    return `${withNotice(PAGE, s === "verified" ? "Your identity check is approved." : s === "rejected" ? "The identity check was not approved. Open it again to see what Busha needs." : "The identity check is not finished yet.")}#partner-h`;
  });
}

export async function partnerBankAction(form: FormData) {
  return act(`${PAGE}#partner-h`, async () => {
    const m = await requireMember("settings.manage");
    const label = await savePartnerBank(m, { bankCode: str(form, "bankCode"), accountNumber: str(form, "accountNumber") });
    return `${withNotice(PAGE, `Payouts will go to ${label}.`)}#partner-h`;
  });
}
