const JSON_HEADERS = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };

export function json(statusCode, body) {
  return new Response(JSON.stringify(body), { status: statusCode, headers: JSON_HEADERS });
}

export function getEnv() {
  return {
    geminiKey: process.env.GEMINI_API_KEY || '',
    primaryModel: process.env.GEMINI_MODEL || 'gemini-3.8-flash',
    deepModel: process.env.GEMINI_DEEP_MODEL || 'gemini-4-carbon',
    supabaseUrl: (process.env.SUPABASE_URL || '').replace(/\/$/, ''),
    supabaseAnonKey: process.env.SUPABASE_ANON_KEY || '',
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    webRiskKey: process.env.GOOGLE_WEBRISK_API_KEY || '',
    groundingEnabled: process.env.GEMINI_ENABLE_WEB_GROUNDING === 'true',
    dailyLimit: Math.max(1, Math.min(100, Number(process.env.MAX_DAILY_ANALYSES || 15)))
  };
}

export function requireConfig(env) {
  const missing = [];
  if (!env.geminiKey) missing.push('GEMINI_API_KEY');
  if (!env.supabaseUrl) missing.push('SUPABASE_URL');
  if (!env.supabaseAnonKey) missing.push('SUPABASE_ANON_KEY');
  if (!env.supabaseServiceKey) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  return missing;
}

export async function authenticate(request, env) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return { error: 'No private session. Reload the page and try again.', status: 401 };
  const response = await fetch(`${env.supabaseUrl}/auth/v1/user`, {
    headers: { apikey: env.supabaseAnonKey, Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) return { error: 'Your session expired. Reload the page and try again.', status: 401 };
  const user = await response.json();
  if (!user?.id) return { error: 'Could not verify your account.', status: 401 };
  return { user, token };
}

export async function claimUsage(userId, env) {
  const response = await fetch(`${env.supabaseUrl}/rest/v1/rpc/claim_spotter_usage`, {
    method: 'POST',
    headers: {
      apikey: env.supabaseServiceKey,
      Authorization: `Bearer ${env.supabaseServiceKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ p_user_id: userId, p_daily_limit: env.dailyLimit }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) {
    const message = await response.text().catch(() => '');
    throw new Error(`Usage control is not ready. Run the Supabase SQL setup first. ${message.slice(0, 180)}`);
  }
  const result = await response.json();
  return result === true || result?.allowed === true;
}

export async function downloadTemporaryObject(path, env) {
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const response = await fetch(`${env.supabaseUrl}/storage/v1/object/spotter-temp/${encodedPath}`, {
    headers: { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}` },
    signal: AbortSignal.timeout(25000)
  });
  if (!response.ok) throw new Error(`Could not retrieve an uploaded evidence file (${response.status}).`);
  const arrayBuffer = await response.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

export async function removeTemporaryObject(path, env) {
  const response = await fetch(`${env.supabaseUrl}/storage/v1/object/spotter-temp`, {
    method: 'DELETE',
    headers: {
      apikey: env.supabaseServiceKey,
      Authorization: `Bearer ${env.supabaseServiceKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ prefixes: [path] }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) console.error('Temporary object cleanup failed:', path, response.status, await response.text().catch(() => ''));
}

export async function saveInvestigation(userId, report, category, model, jobId, env) {
  const response = await fetch(`${env.supabaseUrl}/rest/v1/investigations`, {
    method: 'POST',
    headers: {
      apikey: env.supabaseServiceKey,
      Authorization: `Bearer ${env.supabaseServiceKey}`,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    },
    body: JSON.stringify({
      user_id: userId,
      job_id: jobId,
      category,
      risk_level: report.risk_level,
      risk_score: report.risk_score,
      headline: report.headline,
      summary: report.summary,
      report,
      model_id: model
    }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error('Could not save investigation metadata:', response.status, detail);
    throw new Error('The analysis completed, but the private report could not be saved. Please retry.');
  }
}

export async function createAnalysisJob(userId, jobId, env) {
  const response = await fetch(`${env.supabaseUrl}/rest/v1/analysis_jobs`, {
    method: 'POST',
    headers: { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ id: jobId, user_id: userId, status: 'queued', status_message: 'Your evidence is queued for secure analysis.' }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error(`Could not create the analysis job (${response.status}).`);
}

export async function claimAnalysisJob(userId, jobId, env) {
  const query = new URLSearchParams({ id: `eq.${jobId}`, user_id: `eq.${userId}`, status: 'eq.queued' });
  const response = await fetch(`${env.supabaseUrl}/rest/v1/analysis_jobs?${query}`, {
    method: 'PATCH',
    headers: { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    body: JSON.stringify({ status: 'processing', status_message: 'SPOTTER is reviewing your submitted evidence.', updated_at: new Date().toISOString() }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error('Could not claim this analysis job.');
  const rows = await response.json();
  return Array.isArray(rows) && rows.length === 1;
}

export async function updateAnalysisJob(userId, jobId, fields, env) {
  const query = new URLSearchParams({ id: `eq.${jobId}`, user_id: `eq.${userId}` });
  const response = await fetch(`${env.supabaseUrl}/rest/v1/analysis_jobs?${query}`, {
    method: 'PATCH',
    headers: { apikey: env.supabaseServiceKey, Authorization: `Bearer ${env.supabaseServiceKey}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error(`Could not update analysis status (${response.status}).`);
}

export function parseJsonText(text) {
  if (!text || typeof text !== 'string') return null;
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(cleaned); } catch { /* Try a bounded JSON object extraction below. */ }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { return null; }
  }
  return null;
}

export function normalizeReport(report) {
  const allowedLevels = new Set(['low', 'medium', 'high', 'uncertain']);
  const level = String(report?.risk_level || 'uncertain').toLowerCase();
  return {
    headline: String(report?.headline || 'SPOTTER investigation results').slice(0, 180),
    risk_level: allowedLevels.has(level) ? level : 'uncertain',
    risk_score: Math.max(0, Math.min(100, Math.round(Number(report?.risk_score) || 0))),
    verdict: String(report?.verdict || 'Review the evidence and verify independently.').slice(0, 500),
    summary: String(report?.summary || 'The analysis did not return a detailed summary.').slice(0, 2500),
    confidence: ['low', 'medium', 'high', 'limited'].includes(String(report?.confidence || '').toLowerCase()) ? String(report.confidence).toLowerCase() : 'limited',
    findings: Array.isArray(report?.findings) ? report.findings.slice(0, 15).map((item) => ({
      title: String(item?.title || 'Potential warning sign').slice(0, 180),
      severity: ['low', 'medium', 'high'].includes(String(item?.severity || '').toLowerCase()) ? String(item.severity).toLowerCase() : 'medium',
      evidence: String(item?.evidence || '').slice(0, 700),
      reason: String(item?.reason || '').slice(0, 900),
      recommendation: String(item?.recommendation || '').slice(0, 500)
    })) : [],
    next_steps: Array.isArray(report?.next_steps) ? report.next_steps.slice(0, 10).map((x) => String(x).slice(0, 500)) : [],
    locality_scope: Array.isArray(report?.locality_scope) ? report.locality_scope.slice(0, 5).map((x) => ({
      level: String(x?.level || '').slice(0, 80),
      status: String(x?.status || x?.note || '').slice(0, 400)
    })) : [],
    sources: Array.isArray(report?.sources) ? report.sources.slice(0, 10).map((x) => ({
      title: String(x?.title || 'Source').slice(0, 200),
      url: String(x?.url || '').slice(0, 1000),
      publisher: String(x?.publisher || '').slice(0, 150)
    })) : [],
    limitations: Array.isArray(report?.limitations) ? report.limitations.slice(0, 12).map((x) => String(x).slice(0, 500)) : []
  };
}
