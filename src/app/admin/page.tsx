import { redirect } from "next/navigation";
import { getAuthenticatedUserWithRole } from "@/lib/admin";
import { AdminDashboard } from "@/components/AdminDashboard";

export default async function AdminPage() {
  const authUser = await getAuthenticatedUserWithRole();
  if (!authUser) {
    redirect("/sign-in");
  }
  if (!authUser.isAdmin) {
    redirect("/dashboard");
  }

  return (
    <AdminDashboard
      admin={{
        name: authUser.name,
        email: authUser.email,
        isSuperAdmin: authUser.isSuperAdmin,
      }}
    />
  );
}
