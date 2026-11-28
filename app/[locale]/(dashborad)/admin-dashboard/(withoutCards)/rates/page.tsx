import { AdminMarketRates } from "@/components/admin-market-rates";
import { requireAdminPage } from "@/lib/auth-guards";

export default async function AdminMarketRatesPage() {
  await requireAdminPage();
  return <AdminMarketRates />;
}
