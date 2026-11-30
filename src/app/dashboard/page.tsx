import { redirect } from "next/navigation";
import { getAuthenticatedUserWithRole } from "@/lib/admin";
import { TradingDashboard } from "@/components/TradingDashboard";

export default async function DashboardPage() {
  const authUser = await getAuthenticatedUserWithRole();
  if (!authUser) {
    redirect("/sign-in");
  }

  return (
    <TradingDashboard
      user={{
        id: authUser.id,
        name: authUser.name,
        email: authUser.email,
        isAdmin: authUser.isAdmin,
      }}
    />
  );
}
