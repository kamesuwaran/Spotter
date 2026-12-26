// Visual behaviour only: the home paste box hands text to the existing scanner.
const byId = (id) => document.getElementById(id);
byId('quickGo').addEventListener('click', () => {
  const text = byId('quickText').value.trim();
  if (text) { byId('evidenceInput').value = text; byId('evidenceInput').dispatchEvent(new Event('input')); }
  document.querySelector('[data-go="investigate"]').click();
});
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const panel = byId('resultPanel');
new MutationObserver(() => {
  const heading = panel.querySelector('.report-heading > div');
  const score = panel.querySelector('.risk-gauge strong');
  if (!heading || heading.querySelector('.shield')) return;
  heading.insertAdjacentHTML('afterbegin', '<svg class="shield" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6z"/></svg>');
  const target = Number(score?.textContent) || 0;
  if (still || !target) return;
  const start = performance.now();
  const step = (now) => { const t = Math.max(0, Math.min(1, (now - start) / 900)); score.textContent = Math.round(target * t); if (t < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}).observe(panel, { childList: true });

byId('quickFile').addEventListener('click', () => { byId('quickGo').click(); byId('evidenceFiles').click(); });
// Final review: show what will be sent before the scanner's own handler runs.
let reviewed = false;
document.addEventListener('click', (event) => {
  const button = event.target.closest('#analyzeButton');
  if (!button || reviewed) return;
  const text = byId('evidenceInput').value.trim();
  const concern = byId('concernInput').value.trim();
  const files = [...document.querySelectorAll('.file-chip-copy b')].map((el) => el.textContent);
  if (!byId('consentCheck').checked || !(text || concern || files.length)) return;
  event.stopImmediatePropagation();
  const lines = [concern && `Your concern: ${concern.slice(0, 120)}`, text && `Text: ${text.slice(0, 160)}`, ...files.map((name) => `File: ${name}`), `Mode: ${byId('analysisDepth').selectedOptions[0].textContent}`].filter(Boolean);
  byId('reviewList').replaceChildren(...lines.map((line) => Object.assign(document.createElement('li'), { textContent: line })));
  byId('review').showModal();
}, true);
byId('reviewBack').addEventListener('click', () => byId('review').close());
byId('reviewSend').addEventListener('click', () => {
  byId('review').close();
  reviewed = true;
  byId('analyzeButton').click();
  reviewed = false;
});

// Optional location, step shortcuts and history search.
const location_ = document.querySelector('.location-grid');
const optional = Object.assign(document.createElement('details'), { className: 'optional-location', innerHTML: '<summary>Add a location (optional)</summary>' });
location_.before(optional);
optional.append(location_);

const cards = [...document.querySelectorAll('#view-investigate .form-card')];
if (cards.length === 3) {
  const steps = Object.assign(document.createElement('nav'), { className: 'steps' });
  steps.setAttribute('aria-label', 'Investigation steps');
  ['1. Your concern', '2. Evidence', '3. Context and send'].forEach((label, i) => {
    const button = Object.assign(document.createElement('button'), { type: 'button', textContent: label });
    button.addEventListener('click', () => cards[i].scrollIntoView({ block: 'start' }));
    steps.append(button);
  });
  cards[0].before(steps);
}

const list = byId('historyList');
const tools = Object.assign(document.createElement('div'), { className: 'history-tools', innerHTML: '<input type="search" placeholder="Search reports" aria-label="Search reports"><select aria-label="Filter by risk"><option value="">All risk levels</option><option>high</option><option>medium</option><option>low</option><option>uncertain</option></select><p hidden>No reports match.</p>' });
list.before(tools);
const [search, level, none] = tools.children;
const filter = () => {
  let shown = 0;
  const rows = list.querySelectorAll('.history-row');
  rows.forEach((row) => {
    const match = row.textContent.toLowerCase().includes(search.value.toLowerCase()) && (!level.value || row.querySelector('.history-level').textContent.trim().toLowerCase() === level.value);
    row.hidden = !match;
    if (match) shown += 1;
  });
  none.hidden = !rows.length || shown > 0;
};
search.addEventListener('input', filter);
level.addEventListener('change', filter);
new MutationObserver(filter).observe(list, { childList: true });

// Result effects: confetti for low concern, a slow red alert for high concern.
function banner(className, title, text) {
  const note = Object.assign(document.createElement('div'), { className: `verdict ${className}` });
  note.setAttribute('role', 'status');
  note.append(Object.assign(document.createElement('b'), { textContent: title }), Object.assign(document.createElement('span'), { textContent: text }));
  document.body.append(note);
  setTimeout(() => note.remove(), 4500);
}
function confetti() {
  if (still) return;
  const colours = ['#4d7cff', '#19c3c9', '#ffd166', '#ff6a4d', '#7ee081', '#ffffff'];
  for (let i = 0; i < 140; i += 1) {
    const piece = Object.assign(document.createElement('i'), { className: 'confetti' });
    piece.style.background = colours[i % colours.length];
    document.body.append(piece);
    const side = i % 2 ? 1 : -1;
    const x = side * (innerWidth / 2) * (1 - Math.random());
    const y = -innerHeight * (0.35 + Math.random() * 0.55);
    piece.animate([
      { transform: `translate(${side * innerWidth / 2}px, 0) rotate(0)`, opacity: 1 },
      { transform: `translate(${x}px, ${y}px) rotate(${Math.random() * 720}deg)`, opacity: 1, offset: 0.45 },
      { transform: `translate(${x * 0.9}px, 40px) rotate(${Math.random() * 1440}deg)`, opacity: 0 }
    ], { duration: 2200 + Math.random() * 1400, easing: 'cubic-bezier(.2,.7,.4,1)' }).onfinish = () => piece.remove();
  }
}
function alarm() {
  const glow = Object.assign(document.createElement('div'), { className: 'alarm' });
  glow.setAttribute('aria-hidden', 'true');
  document.body.append(glow);
  setTimeout(() => glow.remove(), 4200);
}
let celebrated = '';
new MutationObserver(() => {
  const badge = panel.querySelector('.risk-badge');
  if (!badge) return;
  const level = badge.textContent.trim().split(' ')[0].toLowerCase();
  const key = `${level}|${panel.querySelector('.report-heading h2')?.textContent}`;
  if (key === celebrated) return;
  celebrated = key;
  if (level === 'low') { confetti(); banner('good', 'Few warning signs found', 'Still confirm before you pay or share anything.'); }
  if (level === 'high' || level === 'critical') { alarm(); banner('bad', 'Warning: high concern', 'Don’t pay or share OTPs. Call 1930 if you already paid.'); }
}).observe(panel, { childList: true });

// Floating colour drops behind the glass make the refraction visible.
const drops = Object.assign(document.createElement('div'), { className: 'drops' });
drops.setAttribute('aria-hidden', 'true');
drops.innerHTML = '<i></i><i></i><i></i><i></i>';
document.body.prepend(drops);
