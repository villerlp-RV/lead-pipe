import { createFileRoute } from "@tanstack/react-router";
import { requireUserRoute } from "@/lib/auth-middleware";
import { planDigests, sendAll } from "@/lib/digest-service";

// Called every Monday by the "Weekly Digest" workflow (base44/workflows/), which
// runs as an app admin. Anyone else gets 403. Uses the service role to read every
// team's data, then emails each opted-in owner and Edit member (all signed-up users).
export const Route = createFileRoute("/api/weekly-digest")({
  server: {
    middleware: [requireUserRoute],
    handlers: {
      POST: async ({ request, context }) => {
        if (context.user?.role !== "admin") return Response.json({ error: "Admins only" }, { status: 403 });
        const admin = context.getBase44().asServiceRole;
        const appUrl = new URL(request.url).origin;
        const emails = await planDigests(admin, { appUrl });
        const result = await sendAll(admin, emails);
        return Response.json({ planned: emails.length, ...result });
      },
    },
  },
});
