import { handleMarketResearchPost } from "@/lib/ai/requirements/market-research-handler";

export async function POST(request: Request) {
  return handleMarketResearchPost(request);
}
