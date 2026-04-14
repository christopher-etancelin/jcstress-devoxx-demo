// Vote Pizza — JCStress Devoxx demo
// Endpoints:
//   GET    /votes                                    → { itemId: count, … }
//   POST   /votes/{itemId}                           → { votes: newCount }
//   DELETE /votes                                    → 204
//   GET    /info                                     → { impl: string }
//   POST   /storm?count=N&concurrency=C          → { expected, actual, lost, breakdown }

const API_BASE = (() => {
  const p = new URLSearchParams(window.location.search).get('api' +
      '');
  if (p && p.trim()) return p.endsWith('/') ? p : p + '/';
  if (window.location.port === '7070') return '/';
  return 'http://localhost:7070/';
})();

const PIZZAS = [
  { id: 'margherita', name: 'Margherita',      ingredients: 'Tomate · Mozzarella · Basilic',     image: 'images/margherita.svg' },
  { id: 'pepperoni',  name: 'Pepperoni',        ingredients: 'Tomate · Mozzarella · Pepperoni',    image: 'images/pepperoni.svg'  },
  { id: 'funghi',     name: 'Funghi',           ingredients: 'Tomate · Mozzarella · Champignons',  image: 'images/funghi.svg'     },
  { id: 'quattro',    name: 'Quattro Formaggi', ingredients: 'Mozzarella · Gorgonzola · Parmesan', image: 'images/quattro.svg'    },
];

const BUGGY_IMPLS = new Set(['memory', 'db']);
const SAFE_IMPLS  = new Set();

let currentImpl  = '';
let stormHistory = [];
let cardsBuilt   = false;   // DOM built once, then only values update

const q = sel => document.querySelector(sel);

// ── API ───────────────────────────────────────────────────────

const apiFetch = (path, opts) =>
  fetch(API_BASE + path, opts).then(r => { if (!r.ok) throw new Error(r.status); return r; });

const getVotes  = ()    => apiFetch('votes').then(r => r.json());
const postVote  = id    => apiFetch('votes/' + encodeURIComponent(id), { method: 'POST' }).then(r => r.json());
const getImpl     = ()     => apiFetch('info').then(r => r.json()).then(j => j.impl || 'unknown').catch(() => 'unknown');
const switchImpl  = name  => apiFetch(`impl/${encodeURIComponent(name)}`, { method: 'POST' }).then(r => r.json());
const deleteAll = ()    => apiFetch('votes', { method: 'DELETE' });
const postStorm = (c,t) => apiFetch(`storm?count=${c}&concurrency=${t}`, { method: 'POST' }).then(r => r.json());
const getJcstressReports = () => apiFetch('jcstress/reports').then(r => r.json()).catch(() => []);

// ── Render ────────────────────────────────────────────────────
// buildCards() is called ONCE; updateCounts() on every poll.

function buildCards(container) {
  container.innerHTML = '';
  PIZZAS.forEach(p => {
    const art = document.createElement('article');
    art.className = 'item';
    art.dataset.pizza = p.id;
    art.innerHTML = `
      <div class="pizza-top">
        <img class="pizza-img" src="${p.image}" alt="${p.name}" loading="lazy">
        <div>
          <p class="pizza-name">${p.name}</p>
          <p class="pizza-ingredients">${p.ingredients}</p>
        </div>
      </div>
      <div class="vote-display">
        <span class="vote-num">0</span>
        <span class="vote-pct">0%</span>
      </div>
      <div class="bar-track"><div class="bar-fill" style="width:0%"></div></div>
      <button class="vote-btn" data-id="${p.id}">Voter</button>
    `;
    container.appendChild(art);
  });

  // Wire vote buttons once — they stay in the DOM
  container.querySelectorAll('.vote-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      btn.disabled = true;
      try {
        await postVote(id);
        toast('Vote enregistré !');
        await safeRefresh();
      } catch {
        toast('Erreur réseau', true);
      } finally {
        btn.disabled = false;
      }
    });
  });
}

function updateCounts(container, map, total) {
  PIZZAS.forEach(p => {
    const card = container.querySelector(`[data-pizza="${p.id}"]`);
    if (!card) return;
    const count = map[p.id] || 0;
    const pct   = total > 0 ? Math.round(count / total * 100) : 0;
    card.querySelector('.vote-num').textContent  = count;
    card.querySelector('.vote-pct').textContent  = pct + '%';
    card.querySelector('.bar-fill').style.width  = pct + '%';
  });
}

function render(map) {
  const total = Object.values(map).reduce((a, b) => a + b, 0);
  q('#totalVotes').textContent = total;

  const container = q('#items');
  if (!cardsBuilt) {
    buildCards(container);
    cardsBuilt = true;
  }
  updateCounts(container, map, total);
}

// ── Refresh ───────────────────────────────────────────────────

let refreshing = false;

async function safeRefresh() {
  if (refreshing) return;
  refreshing = true;
  try { render(await getVotes()); } catch { /* ignore poll errors */ }
  finally { refreshing = false; }
}

// ── Auto-refresh ──────────────────────────────────────────────

let timer = null;
const startPoll = () => { stopPoll(); timer = setInterval(() => { if (!document.hidden) safeRefresh(); }, 1500); };
const stopPoll  = () => { clearInterval(timer); timer = null; };

document.addEventListener('visibilitychange', () => { document.hidden ? stopPoll() : startPoll(); });

// ── Impl switcher ─────────────────────────────────────────────

function updateImpl(impl) {
  currentImpl = impl.toLowerCase();
  q('#implSwitcher').querySelectorAll('.impl-btn').forEach(btn => {
    const isActive = btn.dataset.impl === currentImpl;
    btn.classList.toggle('active', isActive);
    if (isActive) {
      btn.classList.remove('buggy', 'safe');
      if      (BUGGY_IMPLS.has(currentImpl)) btn.classList.add('buggy');
      else if (SAFE_IMPLS.has(currentImpl))  btn.classList.add('safe');
    }
  });
}

q('#implSwitcher').addEventListener('click', async e => {
  const btn = e.target.closest('.impl-btn');
  if (!btn || btn.classList.contains('active')) return;
  const name = btn.dataset.impl;
  try {
    await switchImpl(name);
    updateImpl(name);
    toast(`Implémentation : ${name}`);
  } catch {
    toast('Erreur lors du changement', true);
  }
});

// ── Toast ─────────────────────────────────────────────────────

function toast(msg, err = false, ms = 2400) {
  const el = q('#toast');
  el.textContent = msg;
  el.style.borderColor = err ? 'rgba(240,68,68,.4)' : '';
  el.classList.add('visible');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('visible'), ms);
}

// ── Animated counter ──────────────────────────────────────────

function countTo(el, target, dur = 900) {
  const from = parseInt(el.textContent) || 0;
  const diff = target - from;
  const t0   = performance.now();
  const step = now => {
    const p = Math.min((now - t0) / dur, 1);
    const e = 1 - (1 - p) ** 3;
    el.textContent = Math.round(from + diff * e);
    if (p < 1) requestAnimationFrame(step);
    else el.textContent = target;
  };
  requestAnimationFrame(step);
}

// ── Storm ─────────────────────────────────────────────────────

async function launchStorm() {
  const count       = parseInt(q('#stormCount').value)       || 1000;
  const concurrency = parseInt(q('#stormConcurrency').value) || 50;

  const btn = q('#stormBtn');
  btn.disabled = true;
  q('#stormBtnText').textContent = '⏳ Tempête en cours…';

  q('#stormResults').classList.add('hidden');
  q('#stormProgress').classList.remove('hidden');
  q('#progressFill').style.width = '0%';
  q('#progressText').textContent = `${count} votes · ${concurrency} threads…`;

  let pct = 0;
  const ticker = setInterval(() => { pct = Math.min(pct + 1.2, 88); q('#progressFill').style.width = pct + '%'; }, 80);

  try {
    const data = await postStorm(count, concurrency);

    clearInterval(ticker);
    q('#progressFill').style.width = '100%';
    q('#progressText').textContent = 'Terminé !';
    await sleep(350);

    q('#stormProgress').classList.add('hidden');
    revealStats(data);
    addHistory({ impl: currentImpl, ...data });
    await safeRefresh();

  } catch (err) {
    clearInterval(ticker);
    q('#stormProgress').classList.add('hidden');
    toast('Erreur serveur : ' + err.message, true);
  } finally {
    btn.disabled = false;
    q('#stormBtnText').textContent = '⚡ Lancer la tempête de votes';
  }
}

function revealStats({ expected, actual, lost }) {
  const card  = q('#statLostCard');
  const label = q('#statLostLabel');

  q('#stormResults').classList.remove('hidden');
  card.className = 'stat-card';
  label.textContent = 'PERDUS';

  countTo(q('#statSent'),    expected, 700);
  countTo(q('#statCounted'), actual,   900);
  countTo(q('#statLost'),    lost,    1100);

  if (lost > 0) {
    card.classList.add('s-has-loss');
    label.textContent = 'PERDUS ⚠️';
    setTimeout(() => {
      card.classList.add('shake', 'danger-pulse');
      setTimeout(() => card.classList.remove('shake'), 600);
    }, 1200);
  } else {
    card.classList.add('s-no-loss');
    label.textContent = 'PERDUS ✓';
  }
}

function addHistory({ impl, expected, actual, lost }) {
  stormHistory.unshift({ impl, expected, actual, lost, ts: new Date() });
  if (stormHistory.length > 6) stormHistory.pop();

  q('#historySection').classList.remove('hidden');
  q('#historyList').innerHTML = stormHistory.map(r => `
    <li class="h-item">
      <span class="h-num">${r.expected}</span>
      <span style="color:var(--t3)">→</span>
      <span class="h-num">${r.actual}</span>
      ${r.lost > 0
        ? `<span class="h-badge loss">${r.lost} perdus</span>`
        : `<span class="h-badge ok">0 perdu ✓</span>`}
      <span class="h-meta">${r.impl} · ${r.ts.toLocaleTimeString('fr')}</span>
    </li>
  `).join('');
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── Controls ──────────────────────────────────────────────────

q('#stormCount').addEventListener('input',       () => { q('#stormCountDisplay').textContent       = q('#stormCount').value; });
q('#stormConcurrency').addEventListener('input', () => { q('#stormConcurrencyDisplay').textContent = q('#stormConcurrency').value; });
q('#stormBtn').addEventListener('click', launchStorm);

q('#reset').addEventListener('click', () => {
  q('#modalBackdrop').classList.remove('hidden');
});
q('#modalCancel').addEventListener('click', () => {
  q('#modalBackdrop').classList.add('hidden');
});
q('#modalBackdrop').addEventListener('click', e => {
  if (e.target === q('#modalBackdrop')) q('#modalBackdrop').classList.add('hidden');
});
q('#modalConfirm').addEventListener('click', async () => {
  q('#modalBackdrop').classList.add('hidden');
  try   { await deleteAll(); await safeRefresh(); toast('Votes réinitialisés'); }
  catch { toast('Échec du reset', true); }
});

// ── JCStress Reports ──────────────────────────────────────────

const getJcstressStatus = () =>
  apiFetch('jcstress/status').then(r => r.json()).catch(() => ({ lastModified: 0 }));

let jcsLastModified  = 0;
let jcsLoading       = false;
let jcsPollTimer     = null;

async function loadJcstressReports({ flash = false } = {}) {
  if (jcsLoading) return;
  jcsLoading = true;

  const loadingEl = q('#jcsLoading');
  const contentEl = q('#jcsContent');
  const dot       = q('#jcsLiveDot');
  const btn       = q('#jcsRefreshBtn');

  dot.classList.remove('watching');
  dot.classList.add('refreshing');
  btn.classList.add('spinning');

  const reports = await getJcstressReports();

  if (reports.length === 0) {
    loadingEl.innerHTML = '<p class="jcstress-empty">Aucun rapport disponible.<br>Lancez <code>./gradlew jcstress</code> pour en générer.</p>';
    loadingEl.classList.remove('hidden');
    contentEl.classList.add('hidden');
    dot.classList.remove('refreshing');
    dot.classList.add('watching');
    btn.classList.remove('spinning');
    jcsLoading = false;
    return;
  }

  const summaryReport = reports.find(r => r.type === 'summary');
  const testReports   = reports.filter(r => r.type === 'test');

  let summary = null;
  if (summaryReport) {
    try {
      const html = await apiFetch('jcstress/reports/' + encodeURIComponent(summaryReport.file)).then(r => r.text());
      summary = parseJcstressSummary(html);
    } catch { /* ignore */ }
  }

  const tests = [];
  for (const r of testReports) {
    try {
      const html = await apiFetch('jcstress/reports/' + encodeURIComponent(r.file)).then(r => r.text());
      tests.push(parseJcstressTest(html));
    } catch { /* ignore */ }
  }

  loadingEl.classList.add('hidden');
  contentEl.classList.remove('hidden');

  renderJcsSummary(summary, tests);
  renderJcsTests(tests);

  // Flash animation on hot reload
  if (flash) {
    const panel = q('#jcstressSection');
    panel.classList.remove('flash');
    void panel.offsetWidth; // reflow
    panel.classList.add('flash');
    toast('Rapport JCStress mis à jour 🔬');
  }

  // Update "last updated" label
  const now = new Date();
  q('#jcsLastUpdated').textContent = `màj ${now.toLocaleTimeString('fr', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;

  dot.classList.remove('refreshing');
  dot.classList.add('watching');
  btn.classList.remove('spinning');
  jcsLoading = false;
}

async function pollJcstressStatus() {
  const { lastModified } = await getJcstressStatus();
  if (lastModified > 0 && lastModified !== jcsLastModified) {
    const isUpdate = jcsLastModified > 0; // not the first load
    jcsLastModified = lastModified;
    await loadJcstressReports({ flash: isUpdate });
  }
}

function startJcsPoll() {
  pollJcstressStatus(); // immediate first check
  jcsPollTimer = setInterval(pollJcstressStatus, 3000);
}

q('#jcsRefreshBtn').addEventListener('click', async () => {
  jcsLastModified = 0; // force reload
  const { lastModified } = await getJcstressStatus();
  jcsLastModified = lastModified;
  await loadJcstressReports({ flash: false });
});

/* ── Parsing ─────────────────────────────────────────────────── */

function parseJcstressSummary(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');

  // Pass rate text (e.g. "100%")
  const endResult = doc.querySelector('.endResult');
  const passRate  = endResult ? endResult.textContent.trim() : '?';

  // Overall ratio from text (e.g. "Overall pass rate: 1/1")
  const bodyText     = doc.body.textContent;
  const overallMatch = bodyText.match(/Overall pass rate:\s*(\d+)\/(\d+)/);
  const passed = overallMatch ? parseInt(overallMatch[1]) : 0;
  const total  = overallMatch ? parseInt(overallMatch[2]) : 0;

  // isPassed: use the progress bar class — most reliable signal in JCStress HTML.
  // .passedProgress = green bar, .failedProgress = red bar.
  // Fallback: ratio equals 100 %.
  const hasFailedBar  = !!doc.querySelector('.failedProgress');
  const hasPassedBar  = !!doc.querySelector('.passedProgress');
  const isPassed = hasPassedBar && !hasFailedBar
                    || (!hasPassedBar && !hasFailedBar && total > 0 && passed === total);

  // Environment table (second <table> in the page)
  const envTable = doc.querySelectorAll('table')[1];
  const env = {};
  if (envTable) {
    envTable.querySelectorAll('tr').forEach(tr => {
      const cells = tr.querySelectorAll('td');
      if (cells.length >= 2) env[cells[0].textContent.trim()] = cells[1].textContent.trim();
    });
  }


  return { passRate, isPassed, passed, total, env };
}

function parseJcstressTest(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');

  const h1 = doc.querySelector('h1');
  const fullName = h1 ? h1.textContent.trim() : 'Unknown';

  // Description: <p> right after "Description and references" h3
  let description = '';
  doc.querySelectorAll('h3').forEach(h3 => {
    if (h3.textContent.includes('Description')) {
      let el = h3.nextElementSibling;
      if (el && el.tagName === 'P') description = el.textContent.trim();
    }
  });

  // Results table: <table cellpadding=5 border=1>
  const resultsTable = doc.querySelector('table[cellpadding="5"][border="1"]');
  const outcomes = [];
  let status = 'PASSED';

  if (resultsTable) {
    const rows = Array.from(resultsTable.querySelectorAll('tr'));

    // Row 1: state IDs (th after the colspan=4 placeholder)
    const stateHeaders = rows[1] ? Array.from(rows[1].querySelectorAll('th')).filter(th => !th.getAttribute('colspan')) : [];
    const stateIds = stateHeaders.map(th => th.textContent.trim());

    // Row 2: expectations
    const expectCells = rows[2] ? Array.from(rows[2].querySelectorAll('td')).filter(td => !td.getAttribute('colspan')) : [];
    const expects = expectCells.map(td => td.textContent.trim());

    // Row 3: descriptions
    const descCells = rows[3] ? Array.from(rows[3].querySelectorAll('td')).filter(td => !td.getAttribute('colspan')) : [];
    const descriptions = descCells.map(td => td.textContent.trim());

    // Data rows (4+): sum counts per state across all forks
    const totals = new Array(stateIds.length).fill(0);
    for (let i = 4; i < rows.length; i++) {
      const cells = Array.from(rows[i].querySelectorAll('td'));
      const countCells = cells.slice(-stateIds.length);
      countCells.forEach((cell, j) => {
        totals[j] += parseInt(cell.textContent.trim().replace(/,/g, '')) || 0;
      });
      // Check if any row has a non-green status
      const statusCell = cells.find(c => c.getAttribute('bgcolor'));
      if (statusCell && statusCell.textContent.trim() === 'FAILED') status = 'FAILED';
    }

    stateIds.forEach((id, i) => {
      const expect = (expects[i] || '').toLowerCase();
      outcomes.push({
        id,
        expect: expects[i] || 'Unknown',
        expectClass: expect.includes('acceptable') ? 'acceptable' : expect.includes('forbidden') ? 'forbidden' : 'interesting',
        description: descriptions[i] || '',
        count: totals[i]
      });
    });

    // If any FORBIDDEN outcome was observed, it's a failure
    outcomes.forEach(o => {
      if (o.expectClass === 'forbidden' && o.count > 0) status = 'FAILED';
    });
  }

  const totalObs = outcomes.reduce((s, o) => s + o.count, 0);

  return { fullName, description, status, outcomes, totalObs };
}

/* ── Rendering ───────────────────────────────────────────────── */

function renderJcsSummary(summary, tests) {
  const rateCard   = q('#jcsRateCard');
  const rateNum    = q('#jcsRateNum');
  const rateDetail = q('#jcsRateDetail');

  // Reset state from previous render
  rateCard.classList.remove('passed', 'failed');
  rateNum.classList.remove('passed', 'failed');

  if (summary) {
    const cls = summary.isPassed ? 'passed' : 'failed';
    rateCard.classList.add(cls);
    rateNum.classList.add(cls);
    rateNum.textContent   = summary.passRate;
    rateDetail.textContent = `${summary.passed} / ${summary.total} tests`;

    // Counts
    const passed = tests.filter(t => t.status === 'PASSED').length;
    const failed = tests.filter(t => t.status === 'FAILED').length;
    q('#jcsCounts').innerHTML = `
      <div class="jcs-count-pill"><span class="dot green"></span><span class="cnt">${passed}</span><span class="lbl">Passed</span></div>
      ${failed > 0 ? `<div class="jcs-count-pill"><span class="dot red"></span><span class="cnt">${failed}</span><span class="lbl">Failed</span></div>` : ''}
      <div class="jcs-count-pill"><span class="dot blue"></span><span class="cnt">${tests.length}</span><span class="lbl">Total</span></div>
    `;

    // Environment pills
    const envKeys = ['java.version', 'java.vendor', 'java.vm.name', 'os.name', 'os.arch'];
    q('#jcsEnv').innerHTML = envKeys
      .filter(k => summary.env[k])
      .map(k => `<span class="jcs-env-pill"><span class="k">${k.replace('java.', '').replace('os.', '')}</span><span class="v">${summary.env[k]}</span></span>`)
      .join('');
  } else {
    rateNum.textContent = '?';
    rateDetail.textContent = `${tests.length} test(s) parsé(s)`;
  }
}

function renderJcsTests(tests) {
  const container = q('#jcsTests');

  container.innerHTML = tests.map((t, idx) => {
    const shortName = t.fullName.includes('.') ? t.fullName.split('.').pop() : t.fullName;
    const pkg = t.fullName.includes('.') ? t.fullName.substring(0, t.fullName.lastIndexOf('.')) + '.' : '';
    const statusCls = t.status === 'PASSED' ? 'passed' : 'failed';
    const statusIcon = t.status === 'PASSED' ? '✓ Passed' : '✗ Failed';

    return `
      <div class="jcs-test ${statusCls}" style="animation-delay:${idx * 80}ms" data-idx="${idx}">
        <div class="jcs-test-head">
          <span class="jcs-test-status ${statusCls}">${statusIcon}</span>
          <span class="jcs-test-name"><span class="pkg">${pkg}</span>${shortName}</span>
          <span class="jcs-test-toggle">▾</span>
        </div>
        <div class="jcs-test-body">
          ${t.description ? `<p class="jcs-test-desc">${t.description}</p>` : ''}
          <div class="jcs-outcomes">
            ${t.outcomes.map((o, oi) => {
              const pct = t.totalObs > 0 ? (o.count / t.totalObs * 100) : 0;
              const barPct = Math.max(pct, o.count > 0 ? 2 : 0);
              const observed = o.expectClass === 'forbidden' && o.count > 0 ? ' observed' : '';
              return `
                <div class="jcs-outcome" style="animation-delay:${idx * 80 + oi * 60}ms">
                  <span class="jcs-outcome-id">${o.id}</span>
                  <span class="jcs-outcome-expect ${o.expectClass}">${o.expect}</span>
                  <div class="jcs-outcome-bar">
                    <div class="jcs-outcome-fill ${o.expectClass}${observed}" data-pct="${barPct}"></div>
                  </div>
                  <span class="jcs-outcome-count">${o.count.toLocaleString('fr')}</span>
                  <span class="jcs-outcome-pct">${pct.toFixed(1)}%</span>
                </div>`;
            }).join('')}
          </div>
        </div>
      </div>`;
  }).join('');

  // Expand/collapse
  container.querySelectorAll('.jcs-test-head').forEach(head => {
    head.addEventListener('click', () => {
      const card = head.closest('.jcs-test');
      const wasOpen = card.classList.contains('open');
      card.classList.toggle('open');
      // Trigger bar animations when opening
      if (!wasOpen) {
        setTimeout(() => {
          card.querySelectorAll('.jcs-outcome-fill').forEach(fill => {
            fill.style.width = fill.dataset.pct + '%';
          });
        }, 50);
      }
    });
  });

  // Auto-expand first test
  if (tests.length > 0) {
    setTimeout(() => {
      const first = container.querySelector('.jcs-test');
      if (first) {
        first.classList.add('open');
        setTimeout(() => {
          first.querySelectorAll('.jcs-outcome-fill').forEach(fill => {
            fill.style.width = fill.dataset.pct + '%';
          });
        }, 100);
      }
    }, 400);
  }
}

// ── Boot ──────────────────────────────────────────────────────

(async () => {
  updateImpl(await getImpl());
  await safeRefresh();
  startPoll();
  startJcsPoll();
})();
