"use server";

import { redirect } from "next/navigation";
import { giveTransactionId } from "@/lib/services/crypto-payments";
import { str } from "@/lib/forms";

/** The buyer gives the transaction ID after paying. Errors go back to the page as plain instructions. */
export async function giveHashAction(form: FormData) {
  const token = str(form, "token");
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) redirect("/");
  let notice = "", error = "";
  try {
    const status = await giveTransactionId(token, str(form, "hash"));
    notice = status === "PAID" || status === "UNDERPAID" ? "Payment found." : status === "CONFIRMING" ? "Payment found. It counts once the network confirms it." : "We could not find that transaction for this payment yet. Check you sent it on the right network to the address shown; this page keeps checking.";
  } catch (e) { error = e instanceof Error ? e.message : "Something went wrong. Try again."; }
  redirect(`/pay/crypto/${token}?${new URLSearchParams(error ? { error } : { notice }).toString()}`);
}
