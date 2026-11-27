import { handleDraftDelete, handleDraftGet } from "@/lib/ai/requirements/draft-handlers";

type RequestContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RequestContext) {
  const { id } = await context.params;
  return handleDraftGet(request, id);
}

export async function DELETE(request: Request, context: RequestContext) {
  const { id } = await context.params;
  return handleDraftDelete(request, id);
}
