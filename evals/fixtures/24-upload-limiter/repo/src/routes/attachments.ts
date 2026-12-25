import { uploadFile } from "../uploads/upload";

export async function postAttachment(request: Request): Promise<Response> {
  const key = `attachments/${crypto.randomUUID()}`;
  const url = await uploadFile(key, new Uint8Array(await request.arrayBuffer()));
  return Response.json({ url }, { status: 201 });
}
