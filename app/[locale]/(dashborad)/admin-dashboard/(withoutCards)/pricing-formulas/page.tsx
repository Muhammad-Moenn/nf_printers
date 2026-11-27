import { AdminPricingFormulas } from "@/components/admin-pricing-formulas";
import { requireAdminPage } from "@/lib/auth-guards";

export default async function AdminPricingFormulasPage() {
  await requireAdminPage();
  return <AdminPricingFormulas />;
}
