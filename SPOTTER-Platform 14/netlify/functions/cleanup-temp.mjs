import { getEnv } from './_shared.mjs';

export const config = { schedule: '17 * * * *' };

async function listPrefix(env, prefix) {
  const response = await fetch(`${env.supabaseUrl}/storage/v1/object/list/spotter-temp`, {
    method: 'POST',
    headers: { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ prefix, limit: 1000, offset: 0, sortBy: { column: 'created_at', order: 'asc' } }),
    signal: AbortSignal.timeout(12000)
  });
  if (!response.ok) throw new Error(`Storage listing returned ${response.status}`);
  return response.json();
}

export default async () => {
  const env = getEnv();
  if (!env.supabaseUrl || !env.supabaseServiceKey) return new Response('Supabase not configured', { status: 200 });
  const cutoff = Date.now() - 60 * 60 * 1000;
  try {
    const staleJobTime = new Date(Date.now() - 45 * 60 * 1000).toISOString();
    const staleJobsQuery = new URLSearchParams({ status: 'in.(queued,processing)', updated_at: `lt.${staleJobTime}` });
    const staleJobs = await fetch(`${env.supabaseUrl}/rest/v1/analysis_jobs?${staleJobsQuery}`, {
      method: 'PATCH',
      headers: { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify({ status: 'failed', status_message: 'This job did not finish. Please start a new investigation.', error_message: 'Processing timed out or the background task did not complete.', updated_at: new Date().toISOString() }),
      signal: AbortSignal.timeout(10000)
    });
    if (!staleJobs.ok) console.error('Could not mark stale SPOTTER jobs:', staleJobs.status);

    const oldJobsTime = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const oldJobsQuery = new URLSearchParams({ created_at: `lt.${oldJobsTime}` });
    const oldJobs = await fetch(`${env.supabaseUrl}/rest/v1/analysis_jobs?${oldJobsQuery}`, {
      method: 'DELETE',
      headers: { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}` },
      signal: AbortSignal.timeout(10000)
    });
    if (!oldJobs.ok) console.error('Could not prune old SPOTTER job records:', oldJobs.status);
    const roots = await listPrefix(env, '');
    const prefixes = roots.filter((item) => !item.id && item.name).map((item) => item.name);
    let removed = 0;
    for (const prefix of prefixes) {
      const files = await listPrefix(env, prefix);
      const stalePaths = files.filter((item) => {
        const created = new Date(item.created_at || item.updated_at || 0).getTime();
        return item.id && item.name && created > 0 && created < cutoff;
      }).map((item) => `${prefix}/${item.name}`);
      if (stalePaths.length) {
        const deleted = await fetch(`${env.supabaseUrl}/storage/v1/object/spotter-temp`, {
          method: 'DELETE', headers: { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ prefixes: stalePaths }), signal: AbortSignal.timeout(12000)
        });
        if (deleted.ok) removed += stalePaths.length;
      }
    }
    console.log(`SPOTTER temporary cleanup removed ${removed} stale objects.`);
    return new Response(`Removed ${removed} stale temporary objects.`, { status: 200 });
  } catch (error) {
    console.error('SPOTTER scheduled cleanup failed:', error);
    return new Response('Cleanup attempted; inspect function logs.', { status: 200 });
  }
};
