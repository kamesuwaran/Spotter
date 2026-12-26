import { json, getEnv, requireConfig } from './_shared.mjs';

let cache = { at: 0, body: null };

// "ok" is reported only after the service actually answered.
async function probe(url, headers) {
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(6000) });
    return response.ok ? 'ok' : 'unavailable';
  } catch { return 'unavailable'; }
}

export default async () => {
  const env = getEnv();
  const missing = requireConfig(env);
  if (!cache.body || Date.now() - cache.at > 60000) {
    const gemini = (model) => probe(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}`, { 'x-goog-api-key': env.geminiKey });
    const service = { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}` };
    const [ai, database, files] = missing.length ? ['unavailable', 'unavailable', 'unavailable'] : await Promise.all([
      gemini(env.primaryModel),
      probe(`${env.supabaseUrl}/rest/v1/analysis_jobs?select=id&limit=1`, service),
      probe(`${env.supabaseUrl}/storage/v1/bucket/spotter-temp`, service)
    ]);
    cache = { at: Date.now(), body: { services: { 'AI model': ai, Database: database, 'File storage': files, 'Link reputation': env.webRiskKey ? 'not checked' : 'not set up' } } };
  }
  return json(200, {
    ...cache.body,
    status: missing.length ? 'setup_required' : 'configured',
    geminiConfigured: Boolean(env.geminiKey),
    supabaseConfigured: Boolean(env.supabaseUrl && env.supabaseAnonKey && env.supabaseServiceKey),
    webRiskConfigured: Boolean(env.webRiskKey),
    webGroundingEnabled: Boolean(env.groundingEnabled),
    primaryModel: env.primaryModel,
    deepModel: env.deepModel,
    missing
  });
};
