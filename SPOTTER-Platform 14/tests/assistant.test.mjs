import test from 'node:test';
import assert from 'node:assert/strict';

test('follow-up chat moves to the second model when the first fails', async () => {
  Object.assign(process.env, { GEMINI_API_KEY: 'k', SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 's' });
  let calls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status });
    if (String(url).includes('/auth/v1/user')) return reply({ id: 'u' });
    if (String(url).includes('/rpc/')) return reply(true);
    if (++calls === 1) throw Object.assign(new Error('slow'), { name: 'TimeoutError' });
    return reply({ candidates: [{ content: { parts: [{ text: 'Answer' }] } }] });
  };
  try {
    const { default: handler } = await import('../netlify/functions/assistant.mjs');
    const res = await handler(new Request('https://site/api/assistant', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ question: 'Why?', report: {} }) }));
    assert.equal((await res.json()).reply, 'Answer');
  } finally { globalThis.fetch = realFetch; }
});
