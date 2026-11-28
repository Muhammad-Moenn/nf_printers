import { handleDraftListGet, handleDraftSavePost } from "@/lib/ai/requirements/draft-handlers";

export async function GET(request: Request) {
  return handleDraftListGet(request);
}

export async function POST(request: Request) {
  return handleDraftSavePost(request);
}
