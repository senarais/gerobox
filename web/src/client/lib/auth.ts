import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | undefined;

/** Supabase Auth di browser (anon key publik). Hanya dipakai untuk login Google; data lewat API server. */
export function supabase() {
  client ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });
  return client;
}

export const signInWithGoogle = () =>
  supabase().auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.href } });

export const signOut = () => supabase().auth.signOut();

export async function accessToken() {
  const { data } = await supabase().auth.getSession();
  return data.session?.access_token ?? null;
}
