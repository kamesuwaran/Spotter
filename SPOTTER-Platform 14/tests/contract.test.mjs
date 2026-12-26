import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeReport, parseJsonText, requireConfig } from '../netlify/functions/_shared.mjs';

test('parseJsonText accepts plain and fenced JSON', () => {
  assert.deepEqual(parseJsonText('{"risk_score":20}'), { risk_score: 20 });
  assert.deepEqual(parseJsonText('```json\n{"risk_score":20}\n```'), { risk_score: 20 });
  assert.equal(parseJsonText('not json'), null);
});

test('normalizeReport clamps scores and limits user-facing fields', () => {
  const report = normalizeReport({
    headline: 'Test', risk_level: 'HIGH', risk_score: 150,
    findings: [{ title: 'Flag', severity: 'HIGH', reason: 'Evidence supports a concern', recommendation: 'Verify independently' }],
    next_steps: ['Check the official channel']
  });
  assert.equal(report.risk_level, 'high');
  assert.equal(report.risk_score, 100);
  assert.equal(report.findings[0].severity, 'high');
  assert.equal(report.confidence, 'limited');
});

test('backend requires Gemini and Supabase server credentials', () => {
  const missing = requireConfig({ geminiKey: '', supabaseUrl: '', supabaseAnonKey: '', supabaseServiceKey: '' });
  assert.deepEqual(missing, ['GEMINI_API_KEY', 'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']);
});
