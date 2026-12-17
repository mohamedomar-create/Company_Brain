import { redirect } from "next/navigation";
import { currentMember } from "@/lib/supabase/server";

/** Home: managers and admins start on the dashboard, everyone else in the chat. */
export default async function Home() {
  const member = await currentMember();
  if (!member) redirect("/login");
  redirect(member.role === "employee" ? "/chat" : "/dashboard");
}
