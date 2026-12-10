import { headers } from "next/headers";
import { appPlatformOf, IOS_NO_DIGITAL_SALES } from "./app-links";

/** Which phone app this request comes from, if any. */
export async function appPlatform(): Promise<"ios" | "android" | null> {
  try { return appPlatformOf((await headers()).get("user-agent")); } catch { return null; }
}

/** Server-side guard for digital purchases (plans, boosts, promotions): refused inside the iPhone app. */
export async function refuseDigitalSaleOnIos(): Promise<void> {
  if ((await appPlatform()) === "ios") throw new Error(IOS_NO_DIGITAL_SALES);
}
