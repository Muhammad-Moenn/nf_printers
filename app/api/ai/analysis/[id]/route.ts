import { handleAnalysisGet } from "@/lib/ai/requirements/api-handlers";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return handleAnalysisGet(request, context);
}
