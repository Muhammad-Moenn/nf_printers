import { handleDraftSubmit } from "@/lib/ai/requirements/draft-handlers";

type RequestContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RequestContext) {
  const { id } = await context.params;
  return handleDraftSubmit(request, id);
}
