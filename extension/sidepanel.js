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
const TRIGGER_KEYWORDS = ['ML', 'MLOps', 'LLM', 'ChatGPT', 'Data Scientist', 'машинное обучение',
  'искусственный интеллект', 'нейросет*', 'промпт', 'ИИ', 'AI'];
const LEAD_STATES = ['новый', 'в работе', 'в избранном hh', 'контакт куплен', 'передан в CRM', 'отказ'];
const HALT_TEXT = {
  CAPTCHA: 'hh показал капчу. Открой вкладку hh, пройди капчу и нажми «Продолжить прогон».',
  AUTH: 'Сессия hh истекла — залогинься заново во вкладке hh и нажми «Продолжить прогон».',
  DAILY_CAP: 'Достигнут дневной лимит запросов (см. Параметры). Продолжи завтра — прогресс сохранён.',
};

let leads = [];
let triggers = {};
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
  const st = await chrome.storage.local.get(['leads', 'config', 'triggers', 'scanState', 'reqCounter', 'checkoKey', 'dadataKey']);
  if (st.checkoKey) $('checkoKey').value = st.checkoKey;
  if (st.dadataKey) $('dadataKey').value = st.dadataKey;
  leads = st.leads || [];
  triggers = st.triggers || {};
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
}

// живое обновление: лиды пишет content script напрямую в storage
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.leads) { leads = ch.leads.newValue || []; renderLeads(); }
  if (ch.triggers) { triggers = ch.triggers.newValue || {}; renderLeads(); }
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
    box.innerHTML = `Есть незавершённый прогон (${scanState.kind === 'triggers' ? 'триггеры' : 'кампания'}): компания ${(scanState.nextIndex || 0) + 1} из ${total}. `;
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
    triggerKeywords: TRIGGER_KEYWORDS,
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
  $('triggerBtn').disabled = true;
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

$('triggerBtn').addEventListener('click', async () => {
  const config = gatherConfig();
  if (!config.companies.length) { alert('Заполни компании'); return; }
  await persistConfigUi(config);
  $('log').innerHTML = '';
  if (await startCmd('TRIGGERS', config)) {
    log(`Проверка ИИ-триггеров: ${config.companies.length} компаний, вакансии за 30 дней`, 'dim');
  }
});

async function resumeScan() {
  const cfg = { ...scanState.config, startIndex: scanState.nextIndex || 0 };
  const cmd = scanState.kind === 'triggers' ? 'TRIGGERS' : 'START';
  if (await startCmd(cmd, cfg)) {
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
    $('stSpeed').textContent = (msg.totalNew / msg.index).toFixed(1);
    log(`[${msg.index}/${msg.total}] ${msg.company}: ${msg.error ? 'ОШИБКА ' + msg.error
      : msg.found + ' новых' + (msg.merged ? `, склеено ${msg.merged}` : '')}`, msg.error ? 'err' : null);
  }
  if (msg.type === 'TRIGGER') {
    const pct = Math.round((msg.index / msg.total) * 100);
    $('pbar').style.width = pct + '%';
    $('pPct').textContent = pct + '%';
    $('pCompany').textContent = msg.company;
    $('stDone').textContent = msg.index;
    log(`[${msg.index}/${msg.total}] ${msg.company}: ${msg.error ? 'ОШИБКА ' + msg.error
      : msg.count + ' ИИ-вакансий' + (msg.titles && msg.titles.length ? ' — ' + msg.titles[0].slice(0, 50) : '')}`,
      msg.error ? 'err' : (msg.count > 0 ? 'warn' : null));
  }
  if (msg.type === 'LOG') log(msg.text, msg.level === 'warn' ? 'warn' : null);
  if (msg.type === 'PARSER_WARN') {
    log('⚠ Похоже, hh изменил вёрстку выдачи: страница есть, карточки не парсятся. Нужно обновить расширение.', 'err');
  }
  if (msg.type === 'HALT') {
    log('⏸ Прогон приостановлен на «' + msg.company + '»: ' + (HALT_TEXT[msg.reason] || msg.reason), 'err');
    finishRun();
  }
  if (msg.type === 'DONE') {
    log(msg.stopped ? `Остановлено. Новых лидов: ${msg.totalNew}. Можно продолжить кнопкой выше.` : `Готово! Новых лидов: ${msg.totalNew}`, 'dim');
    finishRun();
  }
  if (msg.type === 'DONE_TRIGGERS') {
    const hot = Object.values(triggers).filter((t) => t.count > 0).length;
    log(`Триггеры проверены. Компаний с ИИ-наймом: ${hot} из ${Object.keys(triggers).length}`, 'dim');
    finishRun();
  }
});

function finishRun() {
  uiRunning = false;
  $('startBtn').disabled = false;
  $('triggerBtn').disabled = false;
  $('stopBtn').disabled = true;
  renderResume();
}

function log(text, cls) {
  const time = new Date().toTimeString().slice(0, 8);
  const span = cls ? `<span class="${cls}">${esc(text)}</span>` : esc(text);
  $('log').innerHTML += `<span class="dim">${time}</span> ${span}\n`;
  $('log').scrollTop = 1e6;
}

/* ---------- DaData обогащение ---------- */
async function dadataEnrich(innOrOgrn) {
  const { dadataKey } = await chrome.storage.local.get('dadataKey');
  const key = dadataKey || $('dadataKey').value.trim();
  if (!key) return null;
  try {
    const r = await fetch('https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Token ' + key, 'X-Secret': key },
      body: JSON.stringify({ query: innOrOgrn, count: 1 }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const s = j.suggestions && j.suggestions[0];
    if (!s) return null;
    const d = s.data;
    return {
      director: d.management ? d.management.name : '',
      position: d.management ? d.management.post : '',
      companyName: s.value || '',
      inn: d.inn || '',
      ogrn: d.ogrn || '',
      status: d.state ? d.state.status : '',
      fetchedAt: Date.now(),
    };
  } catch { return null; }
}

async function enrichLead(leadId, innOrOgrn) {
  // Если ИНН не найден автоматически — спросить вручную
  if (!innOrOgrn) {
    innOrOgrn = (prompt('ИНН или ОГРН компании (найти на checko.ru или в реквизитах):') || '').trim();
    if (!innOrOgrn) return;
  }
  const btn = document.querySelector(`.dadata-btn[data-id="${leadId}"]`);
  if (btn) { btn.disabled = true; btn.textContent = '⏳'; }
  const st = $('dadataStatus');
  st.textContent = '⏳ Запрашиваю ЕГРЮЛ…';

  const key = ($('dadataKey').value || '').trim() ||
    ((await chrome.storage.local.get('dadataKey')).dadataKey || '');
  if (!key) {
    st.textContent = '❌ Введи API-ключ DaData выше';
    if (btn) { btn.disabled = false; btn.textContent = '🔍 ФИО'; }
    return;
  }

  const result = await dadataEnrich(innOrOgrn);
  if (!result) {
    if (btn) { btn.disabled = false; btn.textContent = '🔍 ФИО'; }
    st.textContent = '❌ Ошибка запроса — проверь ключ DaData или ИНН/ОГРН';
    return;
  }

  const { leads: arr = [] } = await chrome.storage.local.get('leads');
  const l = arr.find((x) => x.id === leadId);
  if (l) {
    // Сохраняем введённый ИНН в лид, чтобы кнопка больше не пропадала
    if (!l.inn && innOrOgrn.length <= 12) l.inn = innOrOgrn;
    if (!l.ogrn && innOrOgrn.length > 12) l.ogrn = innOrOgrn;
    l.dadata = result;
    await chrome.storage.local.set({ leads: arr });
  }

  if (result.director) {
    st.textContent = `✅ ${result.director} (${result.position || 'руководитель'})`;
  } else {
    st.style.color = 'var(--amber)';
    st.textContent = `⚠ Компания найдена (${result.companyName || innOrOgrn}), но руководитель не указан в ЕГРЮЛ`;
  }
}

// сохраняем ключ DaData при вводе
$('dadataKey').addEventListener('change', async () => {
  await chrome.storage.local.set({ dadataKey: $('dadataKey').value.trim() });
});

// тест-кнопка DaData
$('dadataTestBtn').addEventListener('click', async () => {
  const inn = $('dadataTestInn').value.trim() || '7707083893'; // Сбербанк по умолчанию
  const st = $('dadataStatus');
  st.style.color = 'var(--muted)';
  st.textContent = '⏳ Проверяю…';
  const key = $('dadataKey').value.trim();
  if (!key) { st.textContent = '❌ Сначала введи API-ключ DaData'; st.style.color = 'var(--red)'; return; }
  const r = await dadataEnrich(inn);
  if (!r) {
    st.style.color = 'var(--red)';
    st.textContent = '❌ Ошибка — проверь API-ключ (скопируй из dadata.ru → Профиль → API-ключи)';
    return;
  }
  if (r.director) {
    st.style.color = 'var(--green)';
    st.textContent = `✅ Ключ работает! ${r.director} — ${r.companyName}`;
  } else {
    st.style.color = 'var(--amber)';
    st.textContent = `✅ Ключ работает, компания найдена (${r.companyName}), но руководитель не указан в ЕГРЮЛ`;
  }
});

/* ---------- Шерлок-сервис ---------- */
const SCHERLOK_URL = 'http://localhost:8765';
let scherlokOnline = false;

async function checkScherlok() {
  try {
    const r = await fetch(SCHERLOK_URL + '/health', { signal: AbortSignal.timeout(2000) });
    scherlokOnline = r.ok;
  } catch { scherlokOnline = false; }
  $('scherlokStatus').textContent = scherlokOnline ? '🟢 Шерлок-сервис активен' : '🔴 Шерлок-сервис не запущен';
  $('scherlokStatus').style.color = scherlokOnline ? 'var(--green)' : 'var(--muted)';
}

async function scherlokEnrich(ogrn, leadId) {
  const btn = document.querySelector(`.scherlok-btn[data-id="${leadId}"]`);
  if (btn) { btn.disabled = true; btn.textContent = '⏳'; }
  try {
    const r = await fetch(SCHERLOK_URL + '/enrich', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ogrn }),
      signal: AbortSignal.timeout(30000),
    });
    const data = await r.json();
    // сохраняем результат в лид
    const { leads: arr = [] } = await chrome.storage.local.get('leads');
    const l = arr.find((x) => x.id === leadId);
    if (l) {
      l.scherlok = { phones: data.phones || [], emails: data.emails || [], director: data.director || '', fetchedAt: Date.now() };
      await chrome.storage.local.set({ leads: arr });
    }
  } catch (e) {
    alert('Шерлок-сервис недоступен. Убедись что service.py запущен.\n' + e.message);
    if (btn) { btn.disabled = false; btn.textContent = '📞 Шерлок'; }
  }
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
  const list = leads.filter((l) =>
    (!q || JSON.stringify(l).toLowerCase().includes(q)) &&
    (!stateFilter || (l.state || 'новый') === stateFilter));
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
    const trg = triggers[normCo(l.company)];
    const options = LEAD_STATES.map((s) =>
      `<option value="${s}"${(l.state || 'новый') === s ? ' selected' : ''}>${s}</option>`).join('');

    // Шерлок + DaData: ищем ОГРН/ИНН компании
    const co = byName[normCo(l.company)];
    const ogrn = l.ogrn || (co && co.ogrn) || '';
    const inn  = l.inn  || (co && co.inn)  || '';
    const enrichId = inn || ogrn;

    // Шерлок
    const sk = l.scherlok;
    const skResult = sk && (sk.phones.length || sk.director)
      ? `<span class="tag green" title="${esc(sk.raw || '')}">📞 ${esc(sk.phones[0] || sk.director)}</span>`
      : '';
    const skBtn = ogrn && scherlokOnline && !sk
      ? `<button class="scherlok-btn" data-id="${esc(l.id)}" data-ogrn="${esc(ogrn)}" title="Найти директора по ОГРН">📞 Шерлок</button>`
      : '';

    // DaData
    const dd = l.dadata;
    const ddResult = dd && dd.director
      ? `<span class="tag blue" title="${esc(dd.position || '')}">👤 ${esc(dd.director)}</span>`
      : dd && !dd.director
        ? `<span class="tag gray" title="ЕГРЮЛ: руководитель не указан">👤 нет в ЕГРЮЛ</span>`
        : '';
    // Кнопка показывается всегда пока нет enrichment. Если нет ИНН — prompt при клике
    const ddBtn = !dd
      ? `<button class="dadata-btn" data-id="${esc(l.id)}" data-inn="${esc(enrichId)}" title="${enrichId ? 'Получить ФИО директора из ЕГРЮЛ' : 'ИНН не найден — введёте вручную'}">🔍 ФИО</button>`
      : '';

    return `
    <div class="lead">
      <div class="co">${esc(l.company)}${co ? `<span class="tag gray" style="margin-left:6px;font-weight:400">${(co.revenue / 1e9).toFixed(1)} млрд</span>` : ''}</div>
      <div class="ti">${esc(l.title)}</div>
      <div class="jb">${esc(l.currentJob || '')}${l.city ? ' · ' + esc(l.city) : ''}${l.age ? ' · ' + esc(l.age) + ' лет' : ''}</div>
      <div class="meta">
        ${trg && trg.count > 0 ? `<a class="tag green" style="text-decoration:none" href="${esc(trg.link)}" target="_blank" title="${esc((trg.titles || []).join(' · '))}">🔥 ИИ-найм: ${trg.count}</a>` : ''}
        ${l.status ? `<span class="tag ${tagCls(l.status)}">${esc(l.status)}</span>` : ''}
        ${l.verify ? '<span class="tag amber" title="Текущая должность не похожа на ЛПР — открой резюме">⚠ проверить</span>' : ''}
        ${(l.resumes || 1) > 1 ? `<span class="tag gray">${l.resumes} резюме</span>` : ''}
        ${fresh ? `<span class="tag ${stale ? 'amber' : 'gray'}">обн. ${fresh}</span>` : ''}
        ${skResult}
        ${ddResult}
        <a href="${esc(l.link)}" target="_blank">резюме ↗</a>
      </div>
      <div class="meta">
        <select class="stateSel" data-id="${esc(l.id)}">${options}</select>
        ${ddBtn}
        ${skBtn}
      </div>
    </div>`;
  }).join('');

  document.querySelectorAll('.stateSel').forEach((sel) =>
    sel.addEventListener('change', () => setLeadState(sel.dataset.id, sel.value)));
  document.querySelectorAll('.scherlok-btn').forEach((btn) =>
    btn.addEventListener('click', () => scherlokEnrich(btn.dataset.ogrn, btn.dataset.id)));
  document.querySelectorAll('.dadata-btn').forEach((btn) =>
    btn.addEventListener('click', () => enrichLead(btn.dataset.id, btn.dataset.inn)));
}

$('leadSearch').addEventListener('input', () => renderLeads());
$('stateFilter').addEventListener('change', () => renderLeads());

/* ---------- автоподбор компаний через Checko API ---------- */
// пресеты отраслей под gptunnel (приоритет: понимание продукта × бюджеты)
const OKVED_PRESETS = {
  '💻 Диджитал и ИТ': '62.01, 62.02, 62.09, 63.11, 63.12, 58.29',
  '📣 Реклама и медиа': '73.11, 73.20, 70.21, 58.11, 58.14, 59.11, 60.20, 63.91',
  '🏦 Финансы и телеком': '64.19, 65.12, 64.91, 61.10, 61.20',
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
  const maxCheck = Math.min(parseInt($('checkoMax').value, 10) || 50, 500);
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
      while (got < perCode && page <= 10) {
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
    const passed = [];
    const toCheck = candidates.slice(0, maxCheck);
    const { checkoCompanies = {} } = await chrome.storage.local.get('checkoCompanies');
    let lastMeta = null;
    for (let i = 0; i < toCheck.length; i++) {
      const c = toCheck[i];
      checkoStatus(`Проверяю выручку ${i + 1}/${toCheck.length}: ${c['НаимСокр'] || c['ИНН']}… (прошло фильтр: ${passed.length})`, true);
      try {
        const j = await checkoFetch('finances', { key, ogrn: c['ОГРН'] });
        lastMeta = j.meta;
        const lr = latestRevenue(j.data);
        if (lr && lr.rev >= minRev) {
          const name = cleanCompanyName(c['НаимСокр'] || c['НаимПолн']);
          if (name.length >= 3) {
            passed.push({ name, inn: c['ИНН'], ogrn: c['ОГРН'], revenue: lr.rev, year: lr.year, okved: c['ОКВЭД'] });
            checkoCompanies[c['ИНН']] = passed[passed.length - 1];
          }
        }
      } catch (e) {
        if (/лимит|баланс|превы/i.test(e.message)) { checkoStatus('Checko: ' + e.message, false); break; }
      }
      await sleep(450);
    }
    await chrome.storage.local.set({ checkoCompanies });

    // 3) добавляем в список кампании (без дублей)
    const cur = $('companies').value.split('\n').map((s) => s.trim()).filter(Boolean);
    const curNorm = new Set(cur.map(normCo));
    let added = 0;
    for (const p of passed) {
      if (!curNorm.has(normCo(p.name))) { cur.push(p.name); curNorm.add(normCo(p.name)); added++; }
    }
    $('companies').value = cur.join('\n');
    const quota = lastMeta ? ` · запросов сегодня: ${lastMeta.today_request_count}${lastMeta.balance != null ? ', баланс: ' + lastMeta.balance + ' ₽' : ''}` : '';
    checkoStatus(`Готово: проверено ${toCheck.length}, прошло фильтр ≥${(minRev / 1e9).toFixed(1)} млрд: ${passed.length}, добавлено новых: ${added}${quota}`, true);
  } catch (e) {
    checkoStatus('Ошибка: ' + e.message, false);
  }
  btn.disabled = false;
});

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
  const head = ['Компания', 'ИНН', 'Выручка, млрд ₽', 'Кандидат', 'Текущая должность', 'Статус поиска', 'Статус работы', 'Город', 'Возраст',
    'Обновлено', 'Проверить вручную', 'Резюме у персоны', 'ИИ-вакансий за 30 дн', 'Примеры ИИ-вакансий', 'Ссылка', 'Найден'];
  const csv = '﻿' + [head.map(escCsv).join(';'),
    ...leads.map((l) => {
      const trg = triggers[normCo(l.company)];
      const co = byName[normCo(l.company)];
      return [l.company, co ? co.inn : '', co ? (co.revenue / 1e9).toFixed(1) : '',
        l.title, l.currentJob, l.status, l.state || 'новый', l.city, l.age,
        l.updatedAt ? new Date(l.updatedAt).toLocaleDateString('ru') : '',
        l.verify ? 'да' : '', l.resumes || 1,
        trg ? trg.count : '', trg ? (trg.titles || []).slice(0, 3).join(' | ') : '',
        l.link, new Date(l.foundAt).toLocaleString('ru')].map(escCsv).join(';');
    })].join('\n');
  downloadBlob(csv, `leadradar_${new Date().toISOString().slice(0, 10)}.csv`, 'text/csv;charset=utf-8');
});

$('backupBtn').addEventListener('click', async () => {
  const st = await chrome.storage.local.get(['leads', 'triggers', 'config']);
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
    const { triggers: curT = {} } = await chrome.storage.local.get('triggers');
    await chrome.storage.local.set({ leads: cur, triggers: { ...(data.triggers || {}), ...curT } });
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

/* ---------- init ---------- */
loadState();
checkConn();
checkScherlok();
setInterval(checkScherlok, 15000);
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
