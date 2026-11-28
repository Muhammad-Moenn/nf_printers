import { AdminServiceKnowledge } from "@/components/admin-service-knowledge";
import { requireAdminPage } from "@/lib/auth-guards";

export default async function AdminServiceKnowledgePage() {
  await requireAdminPage();
  return <AdminServiceKnowledge />;
}
