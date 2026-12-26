const CONFIG = window.SPOTTER_CONFIG || {};
const SUPABASE_URL = String(CONFIG.SUPABASE_URL || '').replace(/\/$/, '');
const SUPABASE_ANON_KEY = String(CONFIG.SUPABASE_ANON_KEY || '');
const SUPABASE_READY = (/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(SUPABASE_URL) || /^http:\/\/(localhost|127\.0\.0\.1):54321$/.test(SUPABASE_URL)) && SUPABASE_ANON_KEY.length > 20 && !SUPABASE_ANON_KEY.includes('YOUR_');
const BUCKET = 'spotter-temp';
const MAX_FILES = 5;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_BYTES = 40 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set(['txt', 'csv', 'json', 'html', 'htm', 'log']);
const $ = (id) => document.getElementById(id);
let supabase = null;
let currentSession = null;
let selectedMedia = [];
let currentResult = null;

if (SUPABASE_READY && window.supabase?.createClient) {
  supabase = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
  });
}

function showToast(message, type = 'normal') {
  const toast = $('toast');
  toast.textContent = message;
  toast.className = `toast show ${type}`;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), 3400);
}
function setBusy(active, title = 'Reviewing your evidence', message = 'Securely preparing your investigation…') {
  $('busyOverlay').classList.toggle('hidden', !active);
  $('busyTitle').textContent = title;
  $('busyText').textContent = message;
  $('analyzeButton').disabled = active;
}
function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function safeUrl(raw) {
  try { const u = new URL(raw); return ['http:', 'https:'].includes(u.protocol) ? u.href : null; } catch { return null; }
}
function humanSize(bytes) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
function extension(fileName) { return String(fileName).split('.').pop().toLowerCase(); }

function navigate(view) {
  const valid = ['dashboard', 'investigate', 'communications', 'intelligence', 'history', 'account'];
  if (!valid.includes(view)) return;
  document.querySelectorAll('.page-view').forEach((el) => el.classList.toggle('active', el.id === `view-${view}`));
  document.querySelectorAll('.nav-item[data-view]').forEach((el) => el.classList.toggle('active', el.dataset.view === view));
  const labels = { dashboard: 'Overview', investigate: 'New investigation', communications: 'Communication scan', intelligence: 'Locality intelligence', history: 'My investigations', account: 'Privacy' };
  $('currentSection').textContent = labels[view];
  $('sidebar').classList.remove('open');
  if (view === 'history') loadHistory();
  if (view === 'dashboard') loadDashboardHistory();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

document.querySelectorAll('[data-view]').forEach((button) => button.addEventListener('click', () => navigate(button.dataset.view)));
document.querySelectorAll('[data-go]').forEach((button) => button.addEventListener('click', () => navigate(button.dataset.go)));
document.querySelectorAll('[data-kind]').forEach((button) => button.addEventListener('click', () => {
  navigate('investigate');
  const kind = button.dataset.kind;
  const hints = {
    message: 'I want to check this message or link for scam indicators.',
    communication: 'I want to review this communication history for scam patterns.',
    media: 'Please inspect the attached image or video for suspicious claims and visible warning signs.',
    documents: 'Please review this audio or document for suspicious requests or inconsistencies.'
  };
  $('concernInput').value = hints[kind] || '';
  updateCounters();
}));
$('menuToggle').addEventListener('click', () => $('sidebar').classList.toggle('open'));
$('themeToggle').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
  document.documentElement.dataset.theme = next;
  localStorage.setItem('spotter-theme', next);
  $('themeToggle').textContent = next === 'light' ? '☾' : '☼';
});
const storedTheme = localStorage.getItem('spotter-theme');
if (storedTheme === 'light') { document.documentElement.dataset.theme = 'light'; $('themeToggle').textContent = '☾'; }

function updateCounters() {
  $('concernCount').textContent = `${$('concernInput').value.length} / 3000`;
  $('evidenceCount').textContent = `${$('evidenceInput').value.length} / 30000`;
}
$('concernInput').addEventListener('input', updateCounters);
$('evidenceInput').addEventListener('input', updateCounters);

// No login screen: each browser gets a private anonymous Supabase session.
function setSession(session) {
  currentSession = session;
  $('dataPanel').classList.toggle('hidden', !session?.user);
  if (session?.user) { loadHistory(); loadDashboardHistory(); }
  else {
    $('statTotal').textContent = '—';
    $('dashboardHistory').textContent = 'Your saved reports will appear here.';
    $('historyList').innerHTML = '<div class="empty-state">Your saved reports will appear here.</div>';
  }
}
async function ensureSession() {
  const { data } = await supabase.auth.getSession();
  if (data.session) { currentSession = data.session; return; }
  const result = await supabase.auth.signInAnonymously();
  if (result.error) throw new Error('Could not start a private session. The site owner needs to allow anonymous sign-ins in Supabase.');
  currentSession = result.data.session;
}
if (supabase) {
  // setTimeout keeps Supabase calls outside the auth callback.
  supabase.auth.onAuthStateChange((_event, session) => setTimeout(() => setSession(session), 0));
}

async function checkServices() {
  const pill = $('serviceStatus');
  const show = (state, label, detail) => { pill.innerHTML = `<i class="${state}"></i> ${label}`; pill.title = detail; };
  try {
    const response = await fetch('/api/health', { headers: { 'Accept': 'application/json' } });
    const { services } = await response.json();
    if (!response.ok || !services) throw new Error('No health data');
    const down = ['AI model', 'Database', 'File storage'].filter((name) => services[name] !== 'ok');
    const detail = Object.entries(services).map(([name, state]) => `${name}: ${state}`).join(' · ');
    show(down.length ? 'offline' : 'online', down.length ? `${down.join(', ')} unavailable` : 'Services reachable', detail);
  } catch {
    show('offline', 'Status unavailable', 'The status check did not respond.');
  }
}
checkServices();

async function readTextFile(file) {
  const ext = extension(file.name);
  if (ext === 'docx') {
    if (!window.mammoth) throw new Error('DOCX reader could not load. Please export this document as PDF or TXT.');
    const arrayBuffer = await file.arrayBuffer();
    const converted = await window.mammoth.extractRawText({ arrayBuffer });
    return converted.value;
  }
  const text = await file.text();
  if (ext === 'html' || ext === 'htm') {
    const doc = new DOMParser().parseFromString(text, 'text/html');
    doc.querySelectorAll('script,style,noscript').forEach((el) => el.remove());
    return doc.body?.innerText || doc.body?.textContent || text;
  }
  if (ext === 'json') {
    try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
  }
  return text;
}
function fileTypeLabel(file) {
  const ext = extension(file.name);
  if (ext === 'txt' || ext === 'json' || ext === 'html' || ext === 'htm') return 'Chat / text export';
  if (ext === 'csv' || ext === 'log') return 'Call log / data';
  if (ext === 'docx') return 'Word document · text extracted locally';
  if (file.type === 'text/plain') return 'Imported conversation / call-log text';
  if (file.type.startsWith('image/')) return 'Image evidence';
  if (file.type.startsWith('video/')) return 'Video evidence';
  if (file.type.startsWith('audio/')) return 'Audio evidence';
  if (file.type === 'application/pdf') return 'PDF document';
  return file.type || 'Document';
}
const TYPE_BY_EXTENSION = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', gif: 'image/gif',
  mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
  mp4: 'video/mp4', mov: 'video/quicktime', mpeg: 'video/mpeg', mpg: 'video/mpeg', webm: 'video/webm', avi: 'video/x-msvideo', '3gp': 'video/3gpp',
  pdf: 'application/pdf'
};
function withKnownType(file) {
  const ext = extension(file.name);
  // Keep audio-only WebM as audio; otherwise trust the extension over the browser's label.
  const type = ext === 'webm' && file.type.startsWith('audio/') ? file.type : TYPE_BY_EXTENSION[ext];
  return type && type !== file.type ? new File([file], file.name, { type, lastModified: file.lastModified }) : file;
}
async function addFiles(files) {
  const incoming = Array.from(files || []).map(withKnownType);
  let total = selectedMedia.reduce((sum, file) => sum + file.size, 0);
  for (const file of incoming) {
    const ext = extension(file.name);
    const isText = TEXT_EXTENSIONS.has(ext) || ext === 'docx';
    const allowed = isText || file.type.startsWith('image/') || file.type.startsWith('video/') || file.type.startsWith('audio/') || file.type === 'application/pdf';
    if (!allowed) { showToast(`Unsupported file: ${file.name}. Save Office files as PDF or DOCX first.`, 'error'); continue; }
    if (file.size > MAX_FILE_BYTES) { showToast(`${file.name} exceeds the 20 MB per-file limit.`, 'error'); continue; }
    if (isText) {
      try {
        const contents = await readTextFile(file);
        // Keep the complete export as a text/plain evidence file instead of truncating it into the textarea.
        // Gemini can then examine the complete chronology as one attachment alongside other evidence.
        const textFile = new File([contents], `${file.name.replace(/\.[^.]+$/, '')}-imported.txt`, { type: 'text/plain', lastModified: file.lastModified });
        if (textFile.size > MAX_FILE_BYTES) { showToast(`${file.name} expands beyond the 20 MB per-file limit.`, 'error'); continue; }
        if (selectedMedia.length >= MAX_FILES) { showToast(`Maximum ${MAX_FILES} evidence files per investigation.`, 'error'); break; }
        if (total + textFile.size > MAX_TOTAL_BYTES) { showToast('Combined evidence size is over 40 MB.', 'error'); break; }
        selectedMedia.push(textFile); total += textFile.size;
        showToast(`Imported full ${file.name} history as text evidence`);
      } catch (error) { showToast(error.message, 'error'); }
      continue;
    }
    if (selectedMedia.length >= MAX_FILES) { showToast(`Maximum ${MAX_FILES} evidence files per investigation.`, 'error'); break; }
    if (total + file.size > MAX_TOTAL_BYTES) { showToast('Combined evidence size is over 40 MB.', 'error'); break; }
    selectedMedia.push(file); total += file.size;
  }
  renderFileList();
  $('evidenceFiles').value = '';
}
function renderFileList() {
  const container = $('fileList');
  if (!selectedMedia.length) { container.innerHTML = ''; return; }
  container.innerHTML = selectedMedia.map((file, index) => `<div class="file-chip"><span class="file-chip-icon">${file.type.startsWith('image/') ? `<img alt="" src="${URL.createObjectURL(file)}">` : file.type === 'text/plain' ? '≡' : file.type.startsWith('image/') ? '▧' : file.type.startsWith('video/') ? '▶' : file.type.startsWith('audio/') ? '♫' : '▱'}</span><span class="file-chip-copy"><b>${escapeHtml(file.name)}</b><small>${escapeHtml(fileTypeLabel(file))} · ${humanSize(file.size)}</small></span><button type="button" data-remove-file="${index}" aria-label="Remove ${escapeHtml(file.name)}">×</button></div>`).join('');
  container.querySelectorAll('[data-remove-file]').forEach((button) => button.addEventListener('click', () => { selectedMedia.splice(Number(button.dataset.removeFile), 1); renderFileList(); }));
}
$('evidenceFiles').addEventListener('change', (e) => addFiles(e.target.files));
const dropZone = $('dropZone');
['dragenter', 'dragover'].forEach((name) => dropZone.addEventListener(name, (event) => { event.preventDefault(); dropZone.classList.add('dragover'); }));
['dragleave', 'drop'].forEach((name) => dropZone.addEventListener(name, (event) => { event.preventDefault(); dropZone.classList.remove('dragover'); }));
dropZone.addEventListener('drop', (event) => addFiles(event.dataTransfer.files));
document.querySelectorAll('[data-import]').forEach((button) => button.addEventListener('click', () => {
  navigate('investigate');
  const labels = { whatsapp: 'WhatsApp exported conversation', telegram: 'Telegram exported conversation', calls: 'Call history, recording or transcript' };
  $('concernInput').value = `Please review this ${labels[button.dataset.import]} for scam indicators and explain any concerning patterns.`;
  updateCounters();
  $('evidenceFiles').click();
}));

async function uploadTemporaryFiles() {
  if (!selectedMedia.length) return [];
  if (!currentSession?.user) throw new Error('No private session. Reload the page and try again.');
  const uploaded = [];
  try {
    for (const file of selectedMedia) {
      const cleanName = file.name.normalize('NFKD').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-90) || 'evidence-file';
      const path = `${currentSession.user.id}/${crypto.randomUUID()}-${cleanName}`;
      const { error } = await supabase.storage.from(BUCKET).upload(path, file, {
        cacheControl: '0', upsert: false, contentType: file.type || 'application/octet-stream'
      });
      if (error) throw new Error(`Could not upload ${file.name}: ${error.message}`);
      uploaded.push({ path, filename: file.name, mimeType: file.type || 'application/octet-stream', size: file.size });
    }
    return uploaded;
  } catch (error) {
    // Clean up earlier successful uploads if a later upload fails.
    if (uploaded.length) {
      await supabase.storage.from(BUCKET).remove(uploaded.map((file) => file.path)).catch(() => {});
    }
    throw error;
  }
}

async function waitForAnalysisJob(jobId) {
  const deadline = Date.now() + 14 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2500));
    const { data: job, error } = await supabase
      .from('analysis_jobs')
      .select('status,status_message,error_message')
      .eq('id', jobId)
      .single();
    if (error) throw new Error('Could not read the private analysis status. Check that the Supabase SQL setup was run.');
    $('busyText').textContent = job.status_message || 'SPOTTER is processing the evidence…';
    if (job.status === 'failed') throw new Error(job.status_message || job.error_message || 'The analysis could not be completed.');
    if (job.status === 'completed') {
      const { data: saved, error: reportError } = await supabase
        .from('investigations')
        .select('report')
        .eq('job_id', jobId)
        .single();
      if (reportError || !saved?.report) throw new Error('SPOTTER finished, but the saved report could not be retrieved.');
      return saved.report;
    }
  }
  throw new Error('This investigation is taking longer than expected. Check My investigations before starting another one.');
}

$('analyzeButton').addEventListener('click', runInvestigation);
async function runInvestigation() {
  const concern = $('concernInput').value.trim();
  const evidence = $('evidenceInput').value.trim();
  if (!concern && !evidence && selectedMedia.length === 0) return showToast('Describe your concern or add evidence first.', 'error');
  if (!supabase) return showToast('Supabase browser setup is incomplete.', 'error');
  if (!$('consentCheck').checked) return showToast('Please confirm that you have permission to submit this evidence.', 'error');
  if (!SUPABASE_READY) return showToast('Supabase browser setup is incomplete.', 'error');
  const locality = {
    locality: $('localityInput').value.trim(),
    district_city: $('cityInput').value.trim(),
    state: $('stateInput').value.trim(),
    country: $('countryInput').value.trim()
  };
  setBusy(true, 'Preparing your evidence', 'Uploading to private temporary storage…');
  let uploaded = [];
  let backgroundAccepted = false;
  try {
    await ensureSession();
    uploaded = await uploadTemporaryFiles();
    setBusy(true, 'SPOTTER is analysing', 'Checking message context, media and connected evidence with Gemini…');
    const jobId = crypto.randomUUID();
    const jobPayload = { jobId, concern, evidence, locality, depth: $('analysisDepth').value, files: uploaded };
    const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${currentSession.access_token}` };
    const createResponse = await fetch('/api/analyze', { method: 'POST', headers, body: JSON.stringify(jobPayload) });
    const createResult = await createResponse.json().catch(() => ({}));
    if (!createResponse.ok) throw new Error(createResult.error || `Could not start analysis (${createResponse.status}).`);

    setBusy(true, 'SPOTTER is investigating', 'Starting the secure background analysis…');
    let processResponse;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      processResponse = await fetch('/api/process-analysis', { method: 'POST', headers, body: JSON.stringify(jobPayload) }).catch(() => null);
      if (processResponse?.ok) break;
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt));
    }
    if (!processResponse?.ok) throw new Error(`The analysis service could not be started (${processResponse?.status || 'network error'}). Please try again.`);
    backgroundAccepted = true;
    currentResult = await waitForAnalysisJob(jobId);
    renderReport(currentResult);
    selectedMedia = [];
    renderFileList();
    $('consentCheck').checked = false;
    showToast('Investigation completed', 'success');
    await loadHistory();
    navigate('investigate');
    $('resultPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    // If Netlify did not accept the background job, remove this user's temporary uploads now.
    if (!backgroundAccepted && uploaded.length && supabase) {
      await supabase.storage.from(BUCKET).remove(uploaded.map((file) => file.path)).catch(() => {});
    }
    showToast(error.message || 'Unable to complete the investigation.', 'error');
    console.error('SPOTTER investigation error:', error);
  } finally {
    setBusy(false);
  }
}

function renderReport(report) {
  const panel = $('resultPanel');
  const score = Math.max(0, Math.min(100, Number(report.risk_score) || 0));
  const level = String(report.risk_level || 'uncertain').toLowerCase();
  const levelClass = ['high', 'medium', 'low', 'uncertain'].includes(level) ? level : 'uncertain';
  const findings = Array.isArray(report.findings) ? report.findings : [];
  const actions = Array.isArray(report.next_steps) ? report.next_steps : [];
  const limitations = Array.isArray(report.limitations) ? report.limitations : [];
  const sources = Array.isArray(report.sources) ? report.sources : [];
  panel.innerHTML = `
    <div class="report-heading"><div><div class="eyebrow">SPOTTER INTELLIGENCE REPORT</div><h2>${escapeHtml(report.headline || 'Investigation results')}</h2><p>${escapeHtml(report.summary || '')}</p></div><button class="button secondary small-button" id="downloadReport">↓ Export report</button></div>
    <div class="report-score-row"><div class="risk-gauge ${levelClass}"><strong>${score}</strong><small>INDICATOR SCORE</small></div><div class="risk-summary"><span class="risk-badge ${levelClass}">${escapeHtml(level.toUpperCase())} CONCERN</span><h3>${escapeHtml(report.verdict || 'Review the findings below')}</h3><p>Confidence in this analysis: ${escapeHtml(report.confidence || 'limited')}. The score is a heuristic assessment, not a probability of fraud.</p></div></div>
    <div class="report-section"><div class="eyebrow">EVIDENCE-BASED FINDINGS</div>${findings.length ? findings.map((item, index) => `<article class="finding"><span class="finding-number">${String(index + 1).padStart(2, '0')}</span><div><div class="finding-title-row"><b>${escapeHtml(item.title || 'Potential warning sign')}</b><span class="severity ${escapeHtml(String(item.severity || 'medium').toLowerCase())}">${escapeHtml(item.severity || 'Medium')}</span></div><p>${escapeHtml(item.reason || '')}</p>${item.evidence ? `<blockquote>${escapeHtml(item.evidence)}</blockquote>` : ''}${item.recommendation ? `<small>Suggested check: ${escapeHtml(item.recommendation)}</small>` : ''}</div></article>`).join('') : '<p class="muted-text">No specific findings were returned. This does not establish that the content is safe.</p>'}</div>
    <div class="report-two-col"><div class="report-section"><div class="eyebrow">WHAT TO DO NEXT</div><ol class="next-steps">${actions.map((action) => `<li>${escapeHtml(action)}</li>`).join('') || '<li>Verify important requests independently using official contact details.</li>'}</ol></div><div class="report-section"><div class="eyebrow">INVESTIGATION SCOPE</div><div class="scope-result">${(report.locality_scope || []).map((item) => `<div><b>${escapeHtml(item.level || '')}</b><span>${escapeHtml(item.status || item.note || '')}</span></div>`).join('') || '<p class="muted-text">No locality information was provided.</p>'}</div></div></div>
    ${sources.length ? `<div class="report-section"><div class="eyebrow">REFERENCES / SOURCES</div><ul class="source-links">${sources.map((source) => { const url = safeUrl(source.url); return url ? `<li><a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(source.title || url)} ↗</a><small>${escapeHtml(source.publisher || '')}</small></li>` : ''; }).join('')}</ul></div>` : ''}
    <div class="report-section limitation-section"><div class="eyebrow">LIMITATIONS & VERIFICATION</div><ul>${limitations.map((item) => `<li>${escapeHtml(item)}</li>`).join('') || '<li>AI analysis can be mistaken. Independently verify the facts and sources.</li>'}</ul></div>
    <section class="report-section assistant-section"><div class="eyebrow">ASK SPOTTER</div><h3>Want help understanding this report?</h3><p class="muted-text">Ask a follow-up about the findings or recommended actions. This private chat uses the report summary and is not saved to your history.</p><div id="assistantMessages" class="assistant-messages" aria-live="polite"><div class="assistant-message assistant-reply">I can explain the risk indicators, clarify a finding or help you understand the next steps.</div></div><form id="assistantForm" class="assistant-form"><textarea id="assistantQuestion" maxlength="1800" rows="2" placeholder="Ask SPOTTER about this report…" required></textarea><button class="button primary" id="assistantSend" type="submit">Ask SPOTTER →</button></form><small class="muted-text">Follow-up questions use the standard Gemini model and count toward your daily AI request limit. No live web search is performed in this chat.</small></section>
    <div class="report-footer"><span>Raw media is not included in the saved report.</span><button class="text-button" id="newInvestigation">Start another investigation ↗</button></div>`;
  panel.classList.remove('hidden');
  $('downloadReport').addEventListener('click', () => exportReport(report));
  setupReportAssistant(report);
  $('newInvestigation').addEventListener('click', () => { $('concernInput').value = ''; $('evidenceInput').value = ''; $('resultPanel').classList.add('hidden'); updateCounters(); window.scrollTo({ top: 0, behavior: 'smooth' }); });
}

function setupReportAssistant(report) {
  const conversation = [];
  const form = $('assistantForm');
  const questionInput = $('assistantQuestion');
  const messages = $('assistantMessages');
  const send = $('assistantSend');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const question = questionInput.value.trim();
    if (!question) return;
    if (!currentSession?.access_token) return showToast('Reload the page to ask a follow-up.', 'error');
    send.disabled = true;
    const priorHistory = conversation.slice(-6);
    messages.insertAdjacentHTML('beforeend', `<div class="assistant-message assistant-question">${escapeHtml(question)}</div>`);
    questionInput.value = '';
    const pending = document.createElement('div');
    pending.className = 'assistant-message assistant-reply';
    pending.textContent = 'SPOTTER is thinking…';
    messages.appendChild(pending);
    messages.scrollTop = messages.scrollHeight;
    try {
      const response = await fetch('/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${currentSession.access_token}` },
        body: JSON.stringify({ question, history: priorHistory, report })
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || `Follow-up failed (${response.status}).`);
      pending.textContent = result.reply;
      conversation.push({ role: 'user', text: question }, { role: 'model', text: result.reply });
    } catch (error) {
      pending.textContent = error.message || 'The follow-up could not be completed.';
      pending.classList.add('assistant-error');
    } finally {
      send.disabled = false;
      messages.scrollTop = messages.scrollHeight;
    }
  });
}
function exportReport(report) {
  const text = [
    `SPOTTER REPORT — ${report.headline || 'Investigation'}`,
    `Risk: ${report.risk_level || 'Unknown'} (${report.risk_score ?? '—'}/100)`,
    `Confidence: ${report.confidence || 'Not stated'}`,
    '', report.summary || '', '', 'FINDINGS',
    ...(report.findings || []).map((f, i) => `${i + 1}. ${f.title} [${f.severity}]\n   ${f.reason}\n   Evidence: ${f.evidence || 'Not quoted'}\n   Next check: ${f.recommendation || 'Verify independently'}`),
    '', 'NEXT STEPS', ...(report.next_steps || []).map((s, i) => `${i + 1}. ${s}`),
    '', 'LIMITATIONS', ...(report.limitations || []).map((s) => `- ${s}`),
    '', 'SPOTTER provides risk indicators, not proof of fraud or safety.'
  ].join('\n');
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = `spotter-report-${new Date().toISOString().slice(0, 10)}.txt`; a.click(); URL.revokeObjectURL(url);
}

async function loadHistory() {
  if (!supabase || !currentSession?.user) { $('historySubtitle').textContent = 'No saved reports yet.'; return; }
  $('historySubtitle').textContent = 'Loading your private reports…';
  const { data, error, count } = await supabase.from('investigations').select('id,created_at,category,risk_level,risk_score,headline,summary', { count: 'exact' }).order('created_at', { ascending: false }).limit(50);
  if (error) { $('historySubtitle').textContent = 'Could not load reports. Check the Supabase SQL setup.'; $('historyList').innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`; return; }
  $('historySubtitle').textContent = `${count ?? data.length} saved report${(count ?? data.length) === 1 ? '' : 's'}`;
  $('statTotal').textContent = count ?? data.length;
  renderHistoryList(data, $('historyList'));
}
async function loadDashboardHistory() {
  if (!supabase || !currentSession?.user) return;
  const { data, error, count } = await supabase.from('investigations').select('id,created_at,category,risk_level,risk_score,headline,summary', { count: 'exact' }).order('created_at', { ascending: false }).limit(4);
  if (error) { $('dashboardHistory').textContent = 'Your history is temporarily unavailable.'; return; }
  $('statTotal').textContent = count ?? data.length;
  renderHistoryList(data, $('dashboardHistory'), true);
}
function renderHistoryList(items, container, compact = false) {
  if (!items.length) { container.innerHTML = '<div class="empty-state">No saved investigations yet. Start by checking a message or importing a conversation.</div>'; return; }
  container.innerHTML = items.map((item) => {
    const date = new Date(item.created_at).toLocaleString();
    const level = String(item.risk_level || 'unknown').toLowerCase();
    return `<article class="history-row"><div class="history-risk ${['high', 'medium', 'low'].includes(level) ? level : ''}">${Number(item.risk_score) || 0}</div><div class="history-copy"><b>${escapeHtml(item.headline || item.category || 'SPOTTER investigation')}</b><small>${escapeHtml(date)} · ${escapeHtml(item.category || 'General')}</small><p>${escapeHtml(item.summary || 'No summary saved.')}</p></div><span class="history-level ${['high', 'medium', 'low'].includes(level) ? level : ''}">${escapeHtml(level)}</span><button class="text-button open-report-button" type="button" data-open-report="${escapeHtml(item.id)}">Open</button>${compact ? '' : `<button class="text-button danger-text" type="button" data-delete-report="${escapeHtml(item.id)}" aria-label="Delete saved report">Delete</button>`}</article>`;
  }).join('');
  container.querySelectorAll('[data-open-report]').forEach((button) => button.addEventListener('click', () => openSavedReport(button.dataset.openReport)));
  container.querySelectorAll('[data-delete-report]').forEach((button) => button.addEventListener('click', () => deleteSavedReport(button.dataset.deleteReport)));
}
async function deleteSavedReport(id) {
  if (!supabase || !currentSession?.user) return;
  if (!window.confirm('Delete this saved SPOTTER report? This cannot be undone.')) return;
  const { error } = await supabase.from('investigations').delete().eq('id', id);
  if (error) return showToast('Could not delete this report. Check your account permissions.', 'error');
  showToast('Saved report deleted.', 'success');
  await loadHistory();
  await loadDashboardHistory();
}
async function openSavedReport(id) {
  if (!supabase || !currentSession?.user) return;
  const { data, error } = await supabase.from('investigations').select('report').eq('id', id).single();
  if (error || !data?.report) return showToast('Could not open this saved report.', 'error');
  currentResult = data.report;
  navigate('investigate');
  renderReport(data.report);
  $('resultPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('refreshHistory').addEventListener('click', loadHistory);

$('deleteAccountButton').addEventListener('click', async () => {
  if (!currentSession?.access_token) return;
  const approved = window.confirm('Delete your data and saved reports? This cannot be undone.');
  if (!approved) return;
  try {
    const response = await fetch('/api/delete-account', { method: 'POST', headers: { Authorization: `Bearer ${currentSession.access_token}` } });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || 'Could not delete your data.');
    await supabase.auth.signOut({ scope: 'local' });
    showToast('Your data and saved reports were deleted.', 'success');
  } catch (error) { showToast(error.message, 'error'); }
});

// Keyboard accessibility: Escape closes the mobile navigation.
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') $('sidebar').classList.remove('open'); });
