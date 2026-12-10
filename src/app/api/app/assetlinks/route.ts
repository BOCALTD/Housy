import { runtimeEnv } from "@/lib/runtime-env";
import { assetLinks } from "@/lib/app-links";

export const dynamic = "force-dynamic";

/** /.well-known/assetlinks.json (rewritten here): lets links to this site open in the Android app. */
export async function GET() {
  const body = assetLinks(await runtimeEnv());
  if (!body) return new Response("Not set up", { status: 404 });
  return Response.json(body, { headers: { "Cache-Control": "public, max-age=3600" } });
}
