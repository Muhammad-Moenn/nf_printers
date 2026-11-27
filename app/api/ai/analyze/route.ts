import { handleAnalyzePost } from "@/lib/ai/requirements/api-handlers";

export async function POST(request: Request) {
  return handleAnalyzePost(request);
}
