import { runtimeEnv } from "@/lib/runtime-env";
import { appleAssociation } from "@/lib/app-links";

export const dynamic = "force-dynamic";

/** /.well-known/apple-app-site-association (rewritten here): lets links to this site open in the iPhone app. */
export async function GET() {
  const body = appleAssociation(await runtimeEnv());
  if (!body) return new Response("Not set up", { status: 404 });
  return Response.json(body, { headers: { "Cache-Control": "public, max-age=3600" } });
}
