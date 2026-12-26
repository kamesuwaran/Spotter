import { json, getEnv, authenticate } from './_shared.mjs';

export default async (request) => {
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed.' });
  const env = getEnv();
  const missing = [];
  if (!env.supabaseUrl) missing.push('SUPABASE_URL');
  if (!env.supabaseAnonKey) missing.push('SUPABASE_ANON_KEY');
  if (!env.supabaseServiceKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (missing.length) return json(503, { error: `Missing backend configuration: ${missing.join(', ')}` });
  let auth;
  try { auth = await authenticate(request, env); } catch { return json(503, { error: 'Could not verify account.' }); }
  if (auth.error) return json(auth.status, { error: auth.error });
  const userId = auth.user.id;
  try {
    const listResponse = await fetch(`${env.supabaseUrl}/storage/v1/object/list/spotter-temp`, {
      method: 'POST',
      headers: { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix: userId, limit: 1000, offset: 0 }),
      signal: AbortSignal.timeout(10000)
    });
    if (listResponse.ok) {
      const objects = await listResponse.json();
      const paths = objects.filter((item) => item.id && item.name).map((item) => `${userId}/${item.name}`);
      if (paths.length) await fetch(`${env.supabaseUrl}/storage/v1/object/spotter-temp`, {
        method: 'DELETE', headers: { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ prefixes: paths }), signal: AbortSignal.timeout(10000)
      });
    }
    const deletion = await fetch(`${env.supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE', headers: { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}` }, signal: AbortSignal.timeout(15000)
    });
    if (!deletion.ok) throw new Error(`Supabase account deletion returned ${deletion.status}.`);
    return json(200, { deleted: true });
  } catch (error) {
    console.error('Account deletion failed:', error);
    return json(502, { error: 'Account deletion could not be completed. Contact the site administrator.' });
  }
};
