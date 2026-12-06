import { requireUser } from '@/server/auth/guards';
import { route } from '@/server/http';

/** GET /me — profil sesi Google: email, id akun (dipakai sebagai host/advertiser), status admin. */
export const GET = route(async (req) => {
  const s = await requireUser(req);
  return { email: s.email, account: s.account, isAdmin: s.isAdmin };
});
