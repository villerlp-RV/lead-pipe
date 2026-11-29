import { createFileRoute } from "@tanstack/react-router";
import Billing from "@/components/lcri/Billing";

export const Route = createFileRoute("/_authed/billing")({
  head: () => ({ meta: [{ title: "Billing — LineTally" }] }),
  component: Billing,
});
