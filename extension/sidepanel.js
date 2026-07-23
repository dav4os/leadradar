/* LeadRadar side panel v1.0 — рендер из storage, статусы лидов, чекпойнты, бэкап */
const $ = (id) => document.getElementById(id);

const DEFAULT_ROLES = [
  'директор по цифровой трансформации', 'директор по цифровизации',
  'технический директор', 'CTO', 'CIO', 'директор по информационным технологиям',
  'ИТ директор', 'директор по инновациям', 'директор по продукту', 'CPO',
  'директор по маркетингу', 'CMO', 'Head of AI', 'CDO', 'директор по данным',
];
const DEFAULT_COMPANIES = ['Спортмастер', 'Ростелеком', 'Сибур', 'Совкомбанк', 'Softline'];
const DEFAULT_EXCLUDE = 'лизинг, страхование, факторинг, управление активами';
const LEAD_STATES = ['новый', 'в работе', 'в избранном hh', 'контакт куплен', 'передан в CRM', 'отказ'];
const HALT_TEXT = {
  CAPTCHA: 'hh показал капчу. Открой вкладку hh, пройди капчу и нажми «Продолжить прогон».',
  AUTH: 'Сессия hh истекла — залогинься заново во вкладке hh и нажми «Продолжить прогон».',
  DAILY_CAP: 'Достигнут дневной лимит запросов (см. Параметры). Продолжи завтра — прогресс сохранён.',
};

let leads = [];
let scanState = { active: false };
let hhTabId = null;
let uiRunning = false;
const normCo = (s) => (s || '').toLowerCase().replace(/[«»"'   ]/g, ' ').replace(/\s+/g, ' ').trim();

/* ---------- вкладки ---------- */
document.querySelectorAll('.tab').forEach((t) =>
  t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('on'));
    document.querySelectorAll('.screen').forEach((x) => x.classList.remove('on'));
    t.classList.add('on');
    $('t-' + t.dataset.t).classList.add('on');
  })
);

/* ---------- состояние из storage (единственный источник правды) ---------- */
async function loadState() {
  const st = await chrome.storage.local.get(['leads', 'config', 'scanState', 'reqCounter', 'checkoKey']);
  if (st.checkoKey) $('checkoKey').value = st.checkoKey;
  leads = st.leads || [];
  scanState = st.scanState || { active: false };
  const cfg = st.config || {};
  $('companies').value = (cfg.companies || DEFAULT_COMPANIES).join('\n');
  $('roles').value = (cfg.roles || DEFAULT_ROLES).join(', ');
  $('exclude').value = cfg.exclude != null ? cfg.exclude : DEFAULT_EXCLUDE;
  if (cfg.area) $('area').value = cfg.area;
  if (cfg.pages) $('pages').value = cfg.pages;
  if (cfg.fresh != null) $('fresh').value = cfg.fresh;
  if (cfg.dailyCap != null) $('dailyCap').value = cfg.dailyCap;
  renderCounter(st.reqCounter);
  renderResume();
  renderLeads();
  updateCoCount();
}

// живое обновление: лиды пишет content script напрямую в storage
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.leads) { leads = ch.leads.newValue || []; renderLeads(); }
  if (ch.scanState) { scanState = ch.scanState.newValue || { active: false }; renderResume(); }
  if (ch.reqCounter) renderCounter(ch.reqCounter.newValue);
});

function renderCounter(rc) {
  const today = new Date().toISOString().slice(0, 10);
  const n = rc && rc.date === today ? rc.count : 0;
  $('reqToday').textContent = n;
}

function renderResume() {
  const box = $('resumeBox');
  if (scanState.active && !uiRunning) {
    const cfg = scanState.config || {};
    const total = (cfg.companies || []).length;
    box.style.display = 'block';
    box.innerHTML = `Есть незавершённый прогон: компания ${(scanState.nextIndex || 0) + 1} из ${total}. `;
    const a = document.createElement('a');
    a.href = '#'; a.textContent = '▶ Продолжить прогон';
    a.addEventListener('click', (e) => { e.preventDefault(); resumeScan(); });
    box.appendChild(a);
  } else {
    box.style.display = 'none';
  }
}

/* ---------- вкладка hh ---------- */
async function findHhTab() {
  const tabs = await chrome.tabs.query({ url: 'https://*.hh.ru/*' });
  return tabs.length ? tabs[0].id : null;
}
async function ping(tabId) {
  return chrome.tabs.sendMessage(tabId, { __leadradarCmd: true, cmd: 'PING' });
}
async function checkConn() {
  hhTabId = await findHhTab();
  const el = $('connStatus');
  if (!hhTabId) {
    el.className = 'conn bad';
    el.innerHTML = 'Вкладка hh.ru не открыта. <a href="#" id="openHh">Открыть hh.ru →</a>';
    document.getElementById('openHh')?.addEventListener('click', async (e) => {
      e.preventDefault();
      await chrome.tabs.create({ url: 'https://hh.ru/search/resume?text=&area=113' });
      setTimeout(checkConn, 2500);
    });
    return false;
  }
  try {
    const r = await ping(hhTabId);
    el.className = 'conn ok';
    el.textContent = r.running ? 'Сессия hh.ru активна ✓ · прогон идёт' : 'Сессия hh.ru активна ✓ · готов к прогону';
    return true;
  } catch {
    try {
      await chrome.scripting.executeScript({ target: { tabId: hhTabId }, files: ['content.js'] });
      await new Promise((r) => setTimeout(r, 300));
      await ping(hhTabId);
      el.className = 'conn ok';
      el.textContent = 'Сессия hh.ru активна ✓ · готов к прогону';
      return true;
    } catch (e) {
      el.className = 'conn bad';
      el.textContent = 'Не удалось подключиться к вкладке hh.ru — обнови её (F5). ' + (e?.message || '');
      return false;
    }
  }
}

/* ---------- сбор конфига ---------- */
function gatherConfig() {
  const companies = $('companies').value.split('\n').map((s) => s.trim()).filter(Boolean);
  const roles = $('roles').value.split(',').map((s) => s.trim()).filter(Boolean);
  return {
    companies, roles,
    excludeWords: $('exclude').value.split(',').map((s) => s.trim()).filter(Boolean),
    area: $('area').value,
    pagesPerCompany: parseInt($('pages').value, 10),
    freshnessMonths: parseInt($('fresh').value, 10),
    dailyCap: parseInt($('dailyCap').value, 10) || 0,
    delayMin: parseFloat($('dmin').value) * 1000,
    delayMax: parseFloat($('dmax').value) * 1000,
    fetchTimeoutMs: 15000,
    maxRetries: 3,
  };
}
async function persistConfigUi(config) {
  await chrome.storage.local.set({
    config: {
      companies: config.companies, roles: config.roles, exclude: $('exclude').value,
      area: config.area, pages: $('pages').value, fresh: $('fresh').value, dailyCap: config.dailyCap,
    },
  });
}

/* ---------- запуск / резюм / стоп ---------- */
async function startCmd(cmd, config) {
  if (!(await checkConn())) return false;
  const r = await chrome.tabs.sendMessage(hhTabId, { __leadradarCmd: true, cmd, config });
  if (!r.started) { alert('Сканер занят — дождись окончания текущего прогона'); return false; }
  uiRunning = true;
  $('startBtn').disabled = true;
  $('stopBtn').disabled = false;
  renderResume();
  document.querySelector('[data-t="run"]').click();
  return true;
}

$('startBtn').addEventListener('click', async () => {
  const config = gatherConfig();
  if (!config.companies.length || !config.roles.length) { alert('Заполни компании и должности'); return; }
  await persistConfigUi(config);
  $('log').innerHTML = '';
  if (await startCmd('START', config)) {
    log(`Старт: ${config.companies.length} компаний, ${config.roles.length} должностей, свежесть ≤ ${config.freshnessMonths || '∞'} мес, лимит ${config.dailyCap || '∞'}/день`, 'dim');
  }
});

async function resumeScan() {
  const cfg = { ...scanState.config, startIndex: scanState.nextIndex || 0 };
  if (await startCmd('START', cfg)) {
    log(`Продолжаю прогон с компании ${cfg.startIndex + 1}/${cfg.companies.length}`, 'dim');
  }
}

$('stopBtn').addEventListener('click', async () => {
  if (hhTabId) await chrome.tabs.sendMessage(hhTabId, { __leadradarCmd: true, cmd: 'STOP' }).catch(() => {});
  log('Остановка после текущей компании… (прогресс сохранён, можно продолжить)', 'warn');
});

/* ---------- сообщения сканера (только лог/прогресс — данные идут через storage) ---------- */
chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || !msg.__leadradar) return;
  if (msg.type === 'PROGRESS') {
    const pct = Math.round((msg.index / msg.total) * 100);
    $('pbar').style.width = pct + '%';
    $('pPct').textContent = pct + '%';
    $('pCompany').textContent = msg.company;
    $('stDone').textContent = msg.index;
    $('stLeads').textContent = msg.totalNew;
    log(`[${msg.index}/${msg.total}] ${msg.company} — ${msg.error ? 'ОШИБКА ' + msg.error
      : companySummary(msg)}`, msg.error ? 'err' : null);
  }
  if (msg.type === 'LOG') log(msg.text, msg.level === 'warn' ? 'warn' : null);
  if (msg.type === 'PARSER_WARN') {
    log('⚠ Первая страница пришла без карточек, хотя hh показывает результаты. Возможно, hh временно ограничил доступ (открой вкладку hh, проверь капчу/сессию) или сменил вёрстку. Если повторяется по всем компаниям — нужно обновить расширение.', 'warn');
  }
  if (msg.type === 'HALT') {
    log('⏸ Прогон приостановлен на «' + msg.company + '»: ' + (HALT_TEXT[msg.reason] || msg.reason), 'err');
    finishRun();
  }
  if (msg.type === 'DONE') {
    log(msg.stopped ? `Остановлено. Новых лидов: ${msg.totalNew}. Можно продолжить кнопкой выше.` : `Готово! Новых лидов: ${msg.totalNew}`, 'dim');
    finishRun();
  }
});

function finishRun() {
  uiRunning = false;
  $('startBtn').disabled = false;
  $('stopBtn').disabled = true;
  renderResume();
}

/* Человеческая сводка по компании вместо счётчиков воронки: сколько лидов, из скольких
   резюме, и по каким причинам остальные не подошли (только ненулевые, по убыванию). */
const DROP_LABELS = {
  dropCompanyGate: 'в резюме указана другая компания',
  // проверка идёт ДО company-gate и по самому верхнему месту работы в резюме,
  // поэтому это «последняя запись в опыте не текущая», а не «ушёл из искомой компании»
  dropNotCurrent: 'последнее место работы не «по наст. время»',
  dropDedup: 'это резюме уже в базе',
  dropStale: 'резюме давно не обновляли',
  dropExclude: 'попали под минус-слова',
};

function plural(n, one, few, many) {
  const d10 = n % 10, d100 = n % 100;
  if (d10 === 1 && d100 !== 11) return one;
  if (d10 >= 2 && d10 <= 4 && (d100 < 12 || d100 > 14)) return few;
  return many;
}

function companySummary(msg) {
  const f = msg.funnel || {};
  const parsed = f.parsed || 0;
  if (!parsed) return 'резюме не найдено';

  // ВАЖНО: ok/check/weak считаются по passed (content.js), а msg.found — это только added.
  // passed === found + merged, поэтому разбивку подписываем к passed, а не к found:
  // иначе «1 новый лид (3 точных)» противоречит сам себе при склейке.
  const found = msg.found || 0;
  const passed = f.passed || 0;
  const parts = [`${found} ${plural(found, 'новый лид', 'новых лида', 'новых лидов')} из ${parsed} резюме`];
  if (msg.merged) parts[0] += `, ещё ${msg.merged} склеено с уже известными`;

  const kinds = [];
  if (f.ok) kinds.push(`${f.ok} точн${plural(f.ok, 'ый', 'ых', 'ых')}`);
  if (f.check) kinds.push(`${f.check} на проверку`);
  if (f.weak) kinds.push(`${f.weak} слаб${plural(f.weak, 'ый', 'ых', 'ых')}`);
  if (passed && kinds.length) parts.push(`Подошли по роли ${passed}: ${kinds.join(', ')}`);

  const drops = Object.keys(DROP_LABELS)
    .map((k) => [f[k] || 0, DROP_LABELS[k]])
    .filter(([n]) => n > 0)
    .sort((a, b) => b[0] - a[0])
    .map(([n, label]) => `${n} — ${label}`);
  if (drops.length) parts.push(`Не подошли: ${drops.join('; ')}`);
  return parts.join('. ');
}

function log(text, cls) {
  const time = new Date().toTimeString().slice(0, 8);
  const span = cls ? `<span class="${cls}">${esc(text)}</span>` : esc(text);
  $('log').innerHTML += `<span class="dim">${time}</span> ${span}\n`;
  $('log').scrollTop = 1e6;
}

/* ---------- лиды ---------- */
function esc(s) { return String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function freshLabel(ts) {
  if (!ts) return null;
  const days = Math.round((Date.now() - ts) / 864e5);
  if (days <= 0) return 'сегодня';
  if (days === 1) return 'вчера';
  if (days < 30) return days + ' дн. назад';
  return Math.round(days / 30) + ' мес. назад';
}

async function setLeadState(id, state) {
  const { leads: arr = [] } = await chrome.storage.local.get('leads');
  const l = arr.find((x) => x.id === id);
  if (l) { l.state = state; await chrome.storage.local.set({ leads: arr }); }
}

async function renderLeads() {
  $('leadCount').textContent = leads.length ? `(${leads.length})` : '';
  const q = ($('leadSearch').value || '').toLowerCase();
  const stateFilter = $('stateFilter').value;
  const matchFilter = $('matchFilter').value;
  const matchOf = (l) => l.match || (l.verify ? 'check' : 'ok'); // совместимость со старыми лидами
  const list = leads.filter((l) =>
    (!q || JSON.stringify(l).toLowerCase().includes(q)) &&
    (!stateFilter || (l.state || 'новый') === stateFilter) &&
    (!matchFilter || matchOf(l) === matchFilter));
  if (!list.length) {
    $('leadList').innerHTML = '<div class="empty">' + (leads.length ? 'Ничего не найдено по фильтру' : 'Лидов пока нет.<br>Запусти кампанию на вкладке «Кампания».') + '</div>';
    return;
  }

  // загружаем карту ИНН→ОГРН из Checko
  const { checkoCompanies = {} } = await chrome.storage.local.get('checkoCompanies');
  const byName = {};
  Object.values(checkoCompanies).forEach((c) => { byName[normCo(c.name)] = c; });

  const tagCls = (s) => s.includes('Активно') ? 'green' : s.includes('Рассматривает') ? 'blue' : 'gray';

  $('leadList').innerHTML = list.slice().reverse().map((l) => {
    const fresh = freshLabel(l.updatedAt);
    const stale = l.updatedAt && (Date.now() - l.updatedAt) > 180 * 864e5;
    const m = l.match || (l.verify ? 'check' : 'ok'); // совместимость со старыми лидами
    const options = LEAD_STATES.map((s) =>
      `<option value="${s}"${(l.state || 'новый') === s ? ' selected' : ''}>${s}</option>`).join('');

    const co = byName[normCo(l.company)];

    return `
    <div class="lead">
      <div class="co">${esc(l.company)}${co ? `<span class="tag gray" style="margin-left:6px;font-weight:400">${(co.revenue / 1e9).toFixed(1)} млрд</span>` : ''}</div>
      <div class="ti">${esc(l.title)}</div>
      <div class="jb">${esc(l.currentJob || '')}${l.city ? ' · ' + esc(l.city) : ''}${l.age ? ' · ' + esc(l.age) + ' лет' : ''}</div>
      <div class="meta">
        ${l.status ? `<span class="tag ${tagCls(l.status)}">${esc(l.status)}</span>` : ''}
        ${l.phone ? `<a class="tag green" style="text-decoration:none" href="tel:${esc(l.phone)}">📞 ${esc(l.phone)}</a>` : ''}
        ${l.email ? `<span class="tag gray">✉ ${esc(l.email)}</span>` : ''}
        ${m === 'check' ? '<span class="tag amber" title="Совпало частично (старшинство или домен роли) — открой резюме и проверь">⚠ проверить</span>' : ''}
        ${m === 'weak' ? '<span class="tag gray" title="Слабое совпадение с искомой ролью — вероятно, не ЛПР">слабый матч</span>' : ''}
        ${(l.resumes || 1) > 1 ? `<span class="tag gray">${l.resumes} резюме</span>` : ''}
        ${fresh ? `<span class="tag ${stale ? 'amber' : 'gray'}">обн. ${fresh}</span>` : ''}
        ${l.link ? `<a href="${esc(l.link)}" target="_blank">${l.source === 'checko' ? 'Checko ↗' : 'резюме ↗'}</a>` : ''}
      </div>
      <div class="meta">
        <select class="stateSel" data-id="${esc(l.id)}">${options}</select>
      </div>
    </div>`;
  }).join('');

  document.querySelectorAll('.stateSel').forEach((sel) =>
    sel.addEventListener('change', () => setLeadState(sel.dataset.id, sel.value)));
}

$('leadSearch').addEventListener('input', () => renderLeads());
$('stateFilter').addEventListener('change', () => renderLeads());
$('matchFilter').addEventListener('change', () => renderLeads());

/* ---------- автоподбор компаний через Checko API ---------- */
// пресеты отраслей (примеры — пользователь может задать свои коды ОКВЭД)
const OKVED_PRESETS = {
  '💻 Диджитал и ИТ': '62.01, 62.02, 62.09, 63.11, 63.12, 58.29',
  '📣 Реклама и медиа': '73.11, 73.20, 70.21, 58.11, 58.14, 59.11, 60.20, 63.91',
  '📡 Телеком и связь': '61.10, 61.20, 61.90',
  '🛒 Ритейл и e-com': '47.91, 47.11, 47.19, 46.90',
  '🏭 Промышленность и логистика': '10.13, 21.20, 41.20, 49.41, 52.29',
  '🏢 Холдинги и консалтинг': '70.10, 64.20, 70.22, 69.10, 69.20',
};
(() => {
  const box = $('okvedPresets');
  Object.entries(OKVED_PRESETS).forEach(([label, codes]) => {
    const c = document.createElement('div');
    c.className = 'chip';
    c.textContent = label;
    c.title = codes;
    c.addEventListener('click', () => { $('checkoOkved').value = codes; });
    box.appendChild(c);
  });
})();

// чистим имя юрлица для поиска на hh: убираем ОПФ и кавычки
function cleanCompanyName(s) {
  return (s || '')
    .replace(/^(ООО|АО|ПАО|ЗАО|ОАО|НАО|АНО|ФГУП|ГУП|МУП|ПК|ТСЖ)\s+/i, '')
    .replace(/[«»"']/g, '')
    .trim();
}

const checkoStatus = (text, ok) => {
  const el = $('checkoStatus');
  el.style.display = 'block';
  el.className = 'conn ' + (ok ? 'ok' : 'bad');
  el.textContent = text;
};

async function checkoFetch(endpoint, params) {
  const u = 'https://api.checko.ru/v2/' + endpoint + '?' + new URLSearchParams(params).toString();
  const r = await fetch(u);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const j = await r.json();
  if (j.meta && j.meta.status === 'error') throw new Error(j.meta.message || 'ошибка API Checko');
  return j;
}

// выручка (код 2110) за последний доступный год, руб.
function latestRevenue(finData) {
  if (!finData) return null;
  const years = Object.keys(finData).filter((k) => /^\d{4}$/.test(k)).sort();
  for (let i = years.length - 1; i >= 0; i--) {
    const v = finData[years[i]] && finData[years[i]]['2110'];
    if (v != null && Number(v) > 0) return { year: years[i], rev: Number(v) };
  }
  return null;
}

$('checkoBtn').addEventListener('click', async () => {
  const key = $('checkoKey').value.trim();
  const okveds = $('checkoOkved').value.split(',').map((s) => s.trim()).filter(Boolean);
  const region = $('checkoRegion').value.trim();
  const minRev = (parseFloat($('checkoMinRev').value) || 1) * 1e9;
  const maxCheck = Math.min(parseInt($('checkoMax').value, 10) || 50, 2000);
  if (!key) { alert('Вставь API-ключ Checko'); return; }
  if (!okveds.length) { alert('Укажи коды ОКВЭД-2 или выбери пресет'); return; }
  await chrome.storage.local.set({ checkoKey: key });

  const btn = $('checkoBtn');
  btn.disabled = true;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    // 1) собираем кандидатов поиском по каждому ОКВЭД (квота делится между кодами)
    const candidates = [];
    const seenOgrn = new Set();
    const perCode = Math.ceil(maxCheck / okveds.length);
    for (const okved of okveds) {
      let got = 0, page = 1;
      while (got < perCode && page <= 25) {
        const params = { key, by: 'okved', obj: 'org', query: okved, active: 'true', limit: '100', page: String(page) };
        if (region) params.region = region;
        checkoStatus(`ОКВЭД ${okved}: ищу организации… страница ${page} (кандидатов: ${candidates.length})`, true);
        const j = await checkoFetch('search', params);
        const recs = (j.data && j.data['Записи']) || [];
        for (const rec of recs) {
          if (got >= perCode) break;
          if (rec['ОГРН'] && !seenOgrn.has(rec['ОГРН'])) {
            seenOgrn.add(rec['ОГРН']);
            candidates.push(rec);
            got++;
          }
        }
        if (recs.length < 100 || (j.data['СтрВсего'] && page >= j.data['СтрВсего'])) break;
        page++;
        await sleep(500);
      }
    }
    if (!candidates.length) { checkoStatus('Ничего не найдено по этим фильтрам', false); btn.disabled = false; return; }

    // 2) проверяем выручку по каждому ОГРН
    // Кэш выручки по ОГРН (и прошедших, и НЕ прошедших): экономит запросы /finances
    // между прогонами и при смене порога — выручку пере-сравниваем локально.
    const REV_CACHE_TTL = 90 * 864e5; // 90 дней
    const passed = [];
    const toCheck = candidates.slice(0, maxCheck);
    const { checkoCompanies = {}, checkoRevenue = {} } = await chrome.storage.local.get(['checkoCompanies', 'checkoRevenue']);
    let lastMeta = null, fetched = 0, cachedHits = 0;
    for (let i = 0; i < toCheck.length; i++) {
      const c = toCheck[i];
      const ogrn = c['ОГРН'];
      const bal = lastMeta && lastMeta.balance != null ? `, баланс ${lastMeta.balance} ₽` : '';
      checkoStatus(`Проверяю выручку ${i + 1}/${toCheck.length}: ${c['НаимСокр'] || c['ИНН']}… (прошло: ${passed.length}, из кэша: ${cachedHits}${bal})`, true);
      try {
        // выручка: из кэша если свежая, иначе запрос (тратит баланс) + запись в кэш
        const cache = checkoRevenue[ogrn];
        let lr;
        if (cache && (Date.now() - cache.checkedAt) < REV_CACHE_TTL) {
          lr = cache.rev != null ? { rev: cache.rev, year: cache.year } : null;
          cachedHits++;
        } else {
          const j = await checkoFetch('finances', { key, ogrn });
          lastMeta = j.meta;
          lr = latestRevenue(j.data);
          checkoRevenue[ogrn] = { rev: lr ? lr.rev : null, year: lr ? lr.year : null, checkedAt: Date.now() };
          fetched++;
          await sleep(450); // пауза только на реальных запросах
        }
        if (lr && lr.rev >= minRev) {
          const name = cleanCompanyName(c['НаимСокр'] || c['НаимПолн']);
          if (name.length >= 3) {
            passed.push({ name, inn: c['ИНН'], ogrn, revenue: lr.rev, year: lr.year, okved: c['ОКВЭД'] });
            checkoCompanies[c['ИНН']] = passed[passed.length - 1];
          }
        }
      } catch (e) {
        if (/лимит|баланс|превы/i.test(e.message)) { checkoStatus('Checko: ' + e.message, false); break; }
      }
    }
    await chrome.storage.local.set({ checkoCompanies, checkoRevenue });

    // 3) добавляем в список кампании (без дублей)
    const cur = $('companies').value.split('\n').map((s) => s.trim()).filter(Boolean);
    const curNorm = new Set(cur.map(normCo));
    let added = 0;
    for (const p of passed) {
      if (!curNorm.has(normCo(p.name))) { cur.push(p.name); curNorm.add(normCo(p.name)); added++; }
    }
    $('companies').value = cur.join('\n');
    updateCoCount();
    const quota = lastMeta ? ` · запросов сегодня: ${lastMeta.today_request_count}${lastMeta.balance != null ? ', баланс: ' + lastMeta.balance + ' ₽' : ''}` : '';
    checkoStatus(`Готово: проверено ${toCheck.length} (запрошено ${fetched}, из кэша ${cachedHits}), прошло ≥${(minRev / 1e9).toFixed(1)} млрд: ${passed.length}, добавлено: ${added}${quota}`, true);
  } catch (e) {
    checkoStatus('Ошибка: ' + e.message, false);
  }
  btn.disabled = false;
});

/* ---------- импорт списка: разрешение названий в ИНН (Checko /search) ---------- */
async function resolveInns() {
  const key = $('checkoKey').value.trim() || ((await chrome.storage.local.get('checkoKey')).checkoKey || '');
  const rs = (t, ok) => { const el = $('resolveStatus'); el.style.display = 'block'; el.className = 'conn ' + (ok ? 'ok' : 'bad'); el.textContent = t; };
  if (!key) { rs('Нужен API-ключ Checko (переключись на «Автоподбор» и вставь ключ)', false); return; }
  const names = $('companies').value.split('\n').map((s) => s.trim()).filter(Boolean);
  if (!names.length) { rs('Список компаний пуст', false); return; }
  const { checkoCompanies = {} } = await chrome.storage.local.get('checkoCompanies');
  const byName = {};
  Object.values(checkoCompanies).forEach((c) => { byName[normCo(c.name)] = c; });
  const nrm = (s) => normCo(cleanCompanyName(s));
  const btn = $('resolveBtn'); btn.disabled = true;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let resolved = 0, exact = 0, fallback = 0, already = 0, failed = 0, lastMeta = null;
  const notFound = [];
  try {
    for (let i = 0; i < names.length; i++) {
      const name = names[i];
      if (byName[normCo(name)]) { already++; continue; }
      rs(`Ищу ИНН ${i + 1}/${names.length}: ${name}… (найдено: ${resolved})`, true);
      if (name.length < 4) { failed++; notFound.push(name); continue; }
      try {
        const j = await checkoFetch('search', { key, by: 'name', obj: 'org', query: name, active: 'true', limit: '5' });
        lastMeta = j.meta;
        const recs = (j.data && j.data['Записи']) || [];
        const exactRec = recs.find((r) => nrm(r['НаимСокр'] || r['НаимПолн']) === nrm(name));
        const rec = exactRec || recs[0];
        if (rec && rec['ИНН']) {
          // имя берём исходное (как в списке кампании) — чтобы контакты/лиды матчились по нему
          const resolvedBy = exactRec ? 'exact' : 'fallback';
          const entry = { name, inn: rec['ИНН'], ogrn: rec['ОГРН'], okved: rec['ОКВЭД'], resolvedBy };
          checkoCompanies[rec['ИНН']] = entry;
          byName[normCo(name)] = entry;
          resolved++;
          if (resolvedBy === 'exact') exact++; else fallback++;
        } else { failed++; notFound.push(name); }
      } catch (e) {
        if (/лимит|баланс|превы/i.test(e.message)) { rs('Checko: ' + e.message, false); break; }
        failed++; notFound.push(name);
      }
      await sleep(350);
    }
    // свой top-level ключ — content.js (funnelStats_hh) его не касается, гонки нет
    const funnelStats_resolveInns = { requested: names.length, resolved, exact, fallback, already, failed, notFound, updatedAt: Date.now() };
    await chrome.storage.local.set({ checkoCompanies, funnelStats_resolveInns });
    const quota = lastMeta && lastMeta.balance != null ? ` · баланс: ${lastMeta.balance} ₽` : '';
    const notFoundHint = notFound.length
      ? ` · не найдены: ${notFound.slice(0, 5).join(', ')}${notFound.length > 5 ? `… (ещё ${notFound.length - 5})` : ''}`
      : '';
    rs(`Готово: запрошено ${names.length}, ИНН найден у ${resolved} (точно ${exact} / по похожести ${fallback}), уже было ${already}, не найдено ${failed}${notFoundHint}${quota}`, resolved > 0 || already > 0);
  } catch (e) { rs('Ошибка: ' + e.message, false); }
  btn.disabled = false;
}
$('resolveBtn').addEventListener('click', resolveInns);

/* ---------- сбор ЛПР с телефоном (Checko /company) ---------- */
// Устойчивый парсер: имена полей Checko берём по кандидатам; первую сырую
// запись логируем в консоль для сверки на реальном ответе.
let companyRawLogged = false;
function parseCompany(data) {
  if (!data) return {};
  if (!companyRawLogged) { console.log('[LeadRadar] Checko /company пример ответа:', data); companyRawLogged = true; }
  const pick = (o, keys) => { if (!o) return null; for (const k of keys) if (o[k] != null && o[k] !== '') return o[k]; return null; };
  const flat = (v) => Array.isArray(v) ? v[0] : v;
  const val = (v) => (v && typeof v === 'object') ? (v['Значение'] || v['Номер'] || v['Адрес'] || v['Email'] || '') : (v || '');
  // руководитель
  let mgmt = data['Руковод'] || data['Управление'] || data['Руководитель'] || data['Директор'] || null;
  mgmt = flat(mgmt);
  const director = (mgmt && (pick(mgmt, ['ФИО', 'Имя', 'НаимПолн', 'Наименование']))) || '';
  const post = (mgmt && (pick(mgmt, ['Должность', 'НаимДолжн', 'Должн', 'Тип']))) || '';
  // контакты
  const con = data['Контакты'] || data['Контакт'] || data;
  const phone = val(flat(con['Телефоны'] || con['Телефон'] || data['Телефоны'] || data['Телефон']));
  const email = val(flat(con['Емэйлы'] || con['Емейлы'] || con['Email'] || con['Емэйл'] || data['Емэйлы'] || data['Email']));
  const link = pick(data, ['СтрКарточки', 'Ссылка', 'URL']) || '';
  return { director, post, phone: String(phone || ''), email: String(email || ''), link };
}

async function collectContacts() {
  const key = $('checkoKey').value.trim() || ((await chrome.storage.local.get('checkoKey')).checkoKey || '');
  const cs = (t, ok) => { const el = $('contactsStatus'); el.style.display = 'block'; el.className = 'conn ' + (ok ? 'ok' : 'bad'); el.textContent = t; };
  if (!key) { cs('Нужен API-ключ Checko (вкладка «Автоподбор»)', false); return; }
  const companies = $('companies').value.split('\n').map((s) => s.trim()).filter(Boolean);
  if (!companies.length) { cs('Список компаний пуст', false); return; }
  const { checkoCompanies = {}, leads: existing = [], contactCache = {} } = await chrome.storage.local.get(['checkoCompanies', 'leads', 'contactCache']);
  const byName = {};
  Object.values(checkoCompanies).forEach((c) => { byName[normCo(c.name)] = c; });
  const targets = companies.map((n) => ({ name: n, co: byName[normCo(n)] })).filter((x) => x.co && x.co.inn);
  if (!targets.length) { cs('Нет компаний с ИНН. Добавь из каталога или нажми «Найти ИНН».', false); return; }

  const btn = $('contactsBtn'); btn.disabled = true;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const TTL = 30 * 864e5;
  let lastMeta = null, fetched = 0, cached = 0, withPhone = 0, emptyPhone = 0, errCount = 0;
  const leads = existing.slice();
  const byId = new Map(leads.map((l, i) => [l.id, i]));
  try {
    for (let i = 0; i < targets.length; i++) {
      const { name, co } = targets[i];
      const bal = lastMeta && lastMeta.balance != null ? `, баланс ${lastMeta.balance} ₽` : '';
      cs(`Контакты ${i + 1}/${targets.length}: ${name}… (с телефоном: ${withPhone}, кэш: ${cached}${bal})`, true);
      let info;
      const c = contactCache[co.inn];
      if (c && (Date.now() - c.checkedAt) < TTL) { info = c; cached++; }
      else {
        try {
          const j = await checkoFetch('company', { key, inn: co.inn });
          lastMeta = j.meta;
          info = parseCompany(j.data);
          info.checkedAt = Date.now();
          contactCache[co.inn] = info;
          fetched++;
          await sleep(450);
        } catch (e) {
          if (/лимит|баланс|превы/i.test(e.message)) { cs('Checko: ' + e.message, false); break; }
          errCount++;
          continue;
        }
      }
      if (info.phone) withPhone++; else emptyPhone++;
      const id = 'checko_' + co.inn;
      const lead = {
        id, company: name, title: info.post || 'Руководитель', currentJob: info.director || '',
        phone: info.phone || '', email: info.email || '', inn: co.inn, ogrn: co.ogrn || '',
        link: info.link || '', source: 'checko', match: 'ok',
        state: (byId.has(id) ? leads[byId.get(id)].state : null) || 'новый',
        foundAt: Date.now(), updatedAt: Date.now(),
      };
      if (byId.has(id)) leads[byId.get(id)] = lead;
      else { byId.set(id, leads.length); leads.push(lead); }
    }
    // свой top-level ключ — content.js (funnelStats_hh) его не касается, гонки нет
    const funnelStats_collectContacts = { targets: targets.length, fetched, cached, withPhone, emptyPhone, errors: errCount, updatedAt: Date.now() };
    await chrome.storage.local.set({ leads, contactCache, funnelStats_collectContacts });
    const quota = lastMeta && lastMeta.balance != null ? ` · баланс: ${lastMeta.balance} ₽` : '';
    const errHint = errCount ? `, ошибок: ${errCount}` : '';
    cs(`Готово: компаний ${targets.length} (запрошено ${fetched}, кэш ${cached}), с телефоном ${withPhone}, без телефона ${emptyPhone}${errHint}${quota}. Смотри вкладку «Лиды».`, true);
  } catch (e) { cs('Ошибка: ' + e.message, false); }
  btn.disabled = false;
}
$('contactsBtn').addEventListener('click', collectContacts);

/* ---------- экспорт / бэкап ---------- */
function downloadBlob(content, name, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([content], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

$('csvBtn').addEventListener('click', async () => {
  if (!leads.length) { alert('База лидов пуста'); return; }
  const { checkoCompanies = {} } = await chrome.storage.local.get('checkoCompanies');
  const byName = {};
  Object.values(checkoCompanies).forEach((c) => { byName[normCo(c.name)] = c; });
  const escCsv = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const head = ['Компания', 'ИНН', 'Выручка, млрд ₽', 'Кандидат', 'Текущая должность', 'Телефон', 'Email', 'Статус поиска', 'Статус работы', 'Город', 'Возраст',
    'Обновлено', 'Проверить вручную', 'Резюме у персоны', 'Ссылка', 'Найден'];
  const csv = '﻿' + [head.map(escCsv).join(';'),
    ...leads.map((l) => {
      const co = byName[normCo(l.company)];
      return [l.company, co ? co.inn : (l.inn || ''), co ? (co.revenue / 1e9).toFixed(1) : '',
        l.title, l.currentJob, l.phone || '', l.email || '', l.status, l.state || 'новый', l.city, l.age,
        l.updatedAt ? new Date(l.updatedAt).toLocaleDateString('ru') : '',
        l.verify ? 'да' : '', l.resumes || 1,
        l.link, new Date(l.foundAt).toLocaleString('ru')].map(escCsv).join(';');
    })].join('\n');
  downloadBlob(csv, `leadradar_${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8');
});

$('backupBtn').addEventListener('click', async () => {
  const st = await chrome.storage.local.get(['leads', 'config']);
  downloadBlob(JSON.stringify({ version: 1, exportedAt: Date.now(), ...st }, null, 2),
    `leadradar_backup_${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
});

$('importBtn').addEventListener('click', () => $('importFile').click());
$('importFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.leads)) throw new Error('нет массива leads');
    const { leads: cur = [] } = await chrome.storage.local.get('leads');
    const ids = new Set(cur.flatMap((l) => [l.id, ...(l.altIds || [])]));
    let added = 0;
    for (const L of data.leads) if (L.id && !ids.has(L.id)) { cur.push(L); added++; }
    await chrome.storage.local.set({ leads: cur });
    alert(`Импортировано лидов: ${added} (дубли пропущены)`);
  } catch (err) {
    alert('Не удалось импортировать: ' + err.message);
  }
  e.target.value = '';
});

$('clearBtn').addEventListener('click', async () => {
  if (!confirm('Удалить все ' + leads.length + ' лидов? Сначала сделай бэкап (JSON).')) return;
  await chrome.storage.local.set({ leads: [] });
});

/* ---------- редизайн: источник, расширенные настройки, счётчик ---------- */
function updateCoCount() {
  const n = $('companies').value.split('\n').map((s) => s.trim()).filter(Boolean).length;
  const el = $('coCount');
  if (el) el.textContent = n ? ` ${n}` : '';
}
$('companies').addEventListener('input', updateCoCount);
document.querySelectorAll('.segBtn').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.segBtn').forEach((x) => x.classList.remove('on'));
  b.classList.add('on');
  const src = b.dataset.src;
  $('srcAuto').style.display = src === 'auto' ? 'block' : 'none';
  $('srcCatalog').style.display = src === 'catalog' ? 'block' : 'none';
}));

/* каталог компаний (встроенная БД companies.json) */
let CATALOG = [];
async function loadCatalog() {
  try { CATALOG = await (await fetch(chrome.runtime.getURL('companies.json'))).json(); }
  catch { CATALOG = []; }
  const sel = $('catIndustry');
  [...new Set(CATALOG.map((c) => c.industry).filter(Boolean))].sort().forEach((i) => {
    const o = document.createElement('option'); o.value = i; o.textContent = i; sel.appendChild(o);
  });
  renderCatalog();
}
function renderCatalog() {
  const q = ($('catSearch').value || '').toLowerCase();
  const ind = $('catIndustry').value;
  const list = CATALOG.filter((c) => (!q || c.name.toLowerCase().includes(q)) && (!ind || c.industry === ind));
  $('catalogList').innerHTML = list.length
    ? list.map((c) => `<label class="catItem"><input type="checkbox" value="${esc(c.name)}">${esc(c.name)}${c.rev ? ` <span class="tag gray">${(c.rev / 1000).toFixed(1)} трлн</span>` : ''}<span class="catInd">${esc(c.industry || '')}</span></label>`).join('')
    : '<div class="empty">Ничего не найдено</div>';
}
$('catSearch').addEventListener('input', renderCatalog);
$('catIndustry').addEventListener('change', renderCatalog);
$('catalogAdd').addEventListener('click', async () => {
  const picked = [...document.querySelectorAll('#catalogList input:checked')].map((i) => i.value);
  if (!picked.length) { alert('Отметь компании в каталоге'); return; }
  const cur = $('companies').value.split('\n').map((s) => s.trim()).filter(Boolean);
  const curNorm = new Set(cur.map(normCo));
  picked.forEach((n) => { if (!curNorm.has(normCo(n))) { cur.push(n); curNorm.add(normCo(n)); } });
  $('companies').value = cur.join('\n');
  updateCoCount();
  await resolveInns();
});
$('advToggle').addEventListener('click', () => {
  const body = $('advBody');
  const open = body.style.display !== 'none';
  body.style.display = open ? 'none' : 'block';
  $('advArrow').textContent = open ? '▸' : '▾';
});

/* ---------- init ---------- */
try { const v = chrome.runtime.getManifest().version; const el = $('verLine'); if (el) el.textContent = 'v' + v; } catch {}
loadState();
loadCatalog();
checkConn();
setInterval(async () => {
  if (uiRunning && hhTabId) {
    // вахтер: вкладку закрыли/перезагрузили во время прогона — скажем об этом
    try { const r = await ping(hhTabId); if (!r.running) return; }
    catch {
      log('⚠ Вкладка hh перезагрузилась или закрыта — прогон прерван. Нажми «Продолжить прогон».', 'err');
      finishRun();
    }
  } else {
    checkConn();
  }
}, 8000);
