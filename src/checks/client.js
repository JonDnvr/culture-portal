// The surveys app's own door to Supabase. It uses the same project and the same web address as the portal, so
// signing in to one signs you in to the other.
import { createClient } from '@supabase/supabase-js';

export const supabase = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY,
  { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });

export async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(/fetch/i.test(error.message) ? 'We couldn’t reach the server. Check your connection and try again.' : error.message);
  return data;
}

export async function call(name, body) {
  const { data, error } = await supabase.functions.invoke(name, { body });
  if (!error) return data;
  let message = 'Something went wrong. Try again in a minute.';
  try { message = (await error.context.clone().json())?.error || message; } catch { /* keep the plain message */ }
  throw new Error(message);
}
