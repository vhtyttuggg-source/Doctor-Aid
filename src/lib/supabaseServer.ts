import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export class SupabaseServerNotConfiguredError extends Error {
  constructor(
    message = 'Supabase is not configured on the server. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (or SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY).',
  ) {
    super(message);
    this.name = 'SupabaseServerNotConfiguredError';
  }
}

function resolveSupabaseServerEnv(): { url: string; key: string } {
  const url = (
    process.env['SUPABASE_URL'] ||
    process.env['VITE_SUPABASE_URL'] ||
    process.env['NEXT_PUBLIC_SUPABASE_URL'] ||
    ''
  ).trim();
  const key = (
    process.env['SUPABASE_SERVICE_ROLE_KEY'] ||
    process.env['VITE_SUPABASE_ANON_KEY'] ||
    process.env['NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'] ||
    process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'] ||
    ''
  ).trim();

  if (!url || !key) {
    throw new SupabaseServerNotConfiguredError();
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SupabaseServerNotConfiguredError('SUPABASE_URL must be a valid URL.');
  }

  if (
    parsed.protocol !== 'https:' &&
    parsed.hostname !== 'localhost' &&
    parsed.hostname !== '127.0.0.1'
  ) {
    throw new SupabaseServerNotConfiguredError('SUPABASE_URL must use https://.');
  }

  return { url, key };
}

export function createSupabaseServerClient(accessToken?: string): SupabaseClient {
  const { url, key } = resolveSupabaseServerEnv();
  return createClient(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    ...(accessToken
      ? {
          global: {
            headers: {
              Authorization: `Bearer ${accessToken}`,
            },
          },
        }
      : {}),
  });
}
