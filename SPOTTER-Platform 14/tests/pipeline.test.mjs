import test from 'node:test';
import assert from 'node:assert/strict';

// Simulated Supabase and Gemini: checks that a successful analysis ends as "completed".
test('a successful text analysis marks the job completed', async () => {
  Object.assign(process.env, { GEMINI_API_KEY: 'test', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' });
  const statuses = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (u.includes('/auth/v1/user')) return reply({ id: 'user-1' });
    if (u.includes('/rest/v1/analysis_jobs')) { statuses.push(JSON.parse(options.body).status); return reply([{}]); }
    if (u.includes(':generateContent')) assert.equal(JSON.parse(options.body).generationConfig.thinkingConfig.thinkingLevel, 'low');
    if (u.includes(':generateContent')) return reply({ candidates: [{ content: { parts: [{ text: '{"risk_score":10,"risk_level":"low"}' }] } }] });
    if (u.includes('/rest/v1/investigations')) return reply({}, 201);
    throw new Error(`Unexpected request: ${u}`);
  };
  try {
    const { default: handler } = await import('../netlify/functions/process-analysis.mjs');
    await handler(new Request('https://site/api/process-analysis', {
      method: 'POST', headers: { authorization: 'Bearer t' },
      body: JSON.stringify({ jobId: '123e4567-e89b-42d3-a456-426614174000', evidence: 'hello' })
    }));
    assert.deepEqual(statuses, ['processing', 'completed']);
  } finally { globalThis.fetch = realFetch; }
});

test('a busy primary model falls back to the backup model', async () => {
  Object.assign(process.env, { GEMINI_API_KEY: 'test', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'service' });
  const statuses = [];
  const models = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const u = String(url);
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (u.includes('/auth/v1/user')) return reply({ id: 'user-1' });
    if (u.includes('/rest/v1/analysis_jobs')) { statuses.push(JSON.parse(options.body).status); return reply([{}]); }
    if (u.includes(':generateContent')) models.push(u.split('/models/')[1].split(':')[0]);
    if (u.includes('gemini-3.5-flash-lite:generateContent')) return reply({ error: { message: 'high demand' } }, 503);
    if (u.includes(':generateContent')) assert.equal(JSON.parse(options.body).generationConfig.thinkingConfig.thinkingLevel, 'low');
    if (u.includes(':generateContent')) return reply({ candidates: [{ content: { parts: [{ text: '{"risk_score":10,"risk_level":"low"}' }] } }] });
    if (u.includes('/rest/v1/investigations')) return reply({}, 201);
    throw new Error(`Unexpected request: ${u}`);
  };
  try {
    const { default: handler } = await import('../netlify/functions/process-analysis.mjs');
    await handler(new Request('https://site/api/process-analysis', {
      method: 'POST', headers: { authorization: 'Bearer t' },
      body: JSON.stringify({ jobId: '123e4567-e89b-42d3-a456-426614174000', evidence: 'hello' })
    }));
    assert.deepEqual(statuses, ['processing', 'completed']);
    assert.deepEqual(models, ['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
  } finally { globalThis.fetch = realFetch; }
});

test('a video is downloaded, sent to Gemini with a supported type, and cleaned up', async () => {
  const seen = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, options = {}) => {
    const u = String(url); const method = options.method || 'GET';
    const reply = (data, status = 200, headers) => new Response(JSON.stringify(data), { status, headers });
    if (u.includes('/auth/v1/user')) return reply({ id: 'user-1' });
    if (u.includes('/rest/v1/analysis_jobs')) { seen.push(JSON.parse(options.body).status); return reply([{}]); }
    if (u.includes('/storage/v1/object')) { if (method === 'DELETE') { seen.push('removed'); return reply({}); } return new Response(new Uint8Array([1, 2, 3])); }
    if (u.endsWith('/upload/v1beta/files')) { seen.push(options.headers['X-Goog-Upload-Header-Content-Type']); return reply({}, 200, { 'x-goog-upload-url': 'https://upload.test/x' }); }
    if (u === 'https://upload.test/x') return reply({ file: { name: 'files/1', uri: 'u' } });
    if (u.includes('/v1beta/files/1')) return reply({ state: 'ACTIVE' });
    if (u.includes(':generateContent')) return reply({ candidates: [{ content: { parts: [{ text: '{"risk_score":10}' }] } }] });
    if (u.includes('/rest/v1/investigations')) return reply({}, 201);
    throw new Error(`Unexpected request: ${u}`);
  };
  try {
    const { default: handler } = await import('../netlify/functions/process-analysis.mjs');
    await handler(new Request('https://site/api/process-analysis', {
      method: 'POST', headers: { authorization: 'Bearer t' },
      body: JSON.stringify({ jobId: '123e4567-e89b-42d3-a456-426614174000', files: [{ path: 'user-1/a.mov', filename: 'a.mov', mimeType: 'video/quicktime', size: 3 }] })
    }));
    assert.ok(seen.includes('video/mov'), seen.join());
    assert.ok(seen.includes('completed'), seen.join());
    assert.ok(seen.includes('removed'), seen.join());
  } finally { globalThis.fetch = realFetch; }
});

test('a slow first model does not delay the answer', async () => {
  const { firstAnswer } = await import('../netlify/functions/process-analysis.mjs');
  const wait = (ms, value) => new Promise((resolve) => setTimeout(() => resolve(value), ms));
  const answer = await firstAnswer(['slow', 'quick'], (model) => (model === 'slow' ? wait(300, 'late') : wait(10, 'ok')), 30);
  assert.deepEqual(answer, { result: 'ok', model: 'quick' });
});
