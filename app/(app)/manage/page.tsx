import { redirect } from "next/navigation";

/** The team view moved to the dashboard. */
export default function ManagePage() {
  redirect("/dashboard");
}
