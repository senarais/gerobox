import { requireUser } from '@/server/auth/guards';
import { ApiError, json, route } from '@/server/http';
import { storeVenuePhoto } from '@/server/storage/storage';

export const POST = route(async (req) => {
  const user = await requireUser(req);
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new ApiError(415, 'MULTIPART_REQUIRED', 'Gunakan multipart/form-data dengan part "file".');
  }
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) throw new ApiError(400, 'FILE_REQUIRED', 'Part "file" wajib ada.');
  const out = await storeVenuePhoto(user.account, Buffer.from(await file.arrayBuffer()), file.type);
  return json(out, 201);
});
