/**
 * LeadRadar content script v1.0 — сканер на hh.ru.
 * Продакшн-принципы:
 *  - лиды пишутся напрямую в chrome.storage (панель можно закрывать);
 *  - чекпойнт после каждой компании (прогон можно продолжить);
 *  - детект истёкшей сессии и смены вёрстки hh (не молчим);
 *  - дневной лимит запросов для защиты аккаунта;
 *  - склейка персон только по надёжным признакам.
 */
(() => {
  if (window.__leadradarLoaded) return;
  window.__leadradarLoaded = true;

  let running = false;
  let stopFlag = false;
  let parserWarned = false; // канарейку шлём максимум раз за прогон

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const norm = (s) => (s || '').toLowerCase().replace(/[«»"'   ]/g, ' ').replace(/\s+/g, ' ').trim();
  const send = (payload) => chrome.runtime.sendMessage({ __leadradar: true, ...payload }).catch(() => {});

  /* ---------- матч роли: старшинство × домен ---------- */
  // Вместо плоского includes по текущей должности — две оси:
  //  1) старшинство (директор/руководитель/C-level) и
  //  2) домен искомой роли (маркетинг/техническ/данн…),
  // считается по заголовку резюме И по текущей должности.
  const SENIORITY = ['директор', 'руководитель', 'глава', 'главн', 'начальник', 'head', 'chief', 'vp',
    'вице-президент', 'вице президент', 'управляющ', 'ceo', 'cto', 'cio', 'cfo', 'coo', 'cmo',
    'cdo', 'cpo', 'cso', 'chro'];
  const ABBR = { cmo: 'маркетинг', cto: 'техническ', cio: 'информацион', cfo: 'финанс',
    coo: 'операцион', cdo: 'данн', cpo: 'продукт', ceo: 'генеральн', cso: 'безопасн', chro: 'персонал' };
  const NEGATIVE = ['помощник', 'ассистент', 'секретар', 'стажёр', 'стажер', 'стажир', 'младший', 'junior'];
  // заместитель/и.о./врио в ТЕКУЩЕЙ должности: человек не финальный ЛПР → потолок 'check'
  const DEPUTY = ['заместитель', 'зам.', 'зам ', 'врио', 'и.о', 'исполняющ'];
  const ROLE_STOP = new Set(['по', 'и', 'of', 'the', 'a', 'директор', 'руководитель', 'глава',
    'начальник', 'head', 'chief', 'vp', 'отдел', 'отдела', 'департамент', 'департамента',
    'управление', 'управления', 'служба', 'службы', 'группа', 'группы']);

  // домены искомой роли: стем-токены без старшинства/стоп-слов (+ раскрытие аббревиатур)
  const roleDomains = (roleNorm) => {
    const out = [];
    for (const [a, dom] of Object.entries(ABBR)) if (roleNorm.includes(a)) out.push(dom);
    for (const tok of roleNorm.split(/[\s,/]+/).filter(Boolean)) {
      if (ROLE_STOP.has(tok) || SENIORITY.includes(tok) || tok.length < 4) continue;
      out.push(tok.length >= 6 ? tok.slice(0, -2) : tok); // лёгкий стем под склонения
    }
    return [...new Set(out)];
  };

  // оценка одного текста: 'ok' | 'check' | 'weak'
  const scoreText = (hay, domains) => {
    if (!hay || NEGATIVE.some((s) => hay.includes(s))) return 'weak';
    const hasSen = SENIORITY.some((s) => hay.includes(s));
    const hasDom = domains.some((d) => hay.includes(d)) ||
      Object.entries(ABBR).some(([a, dom]) => hay.includes(a) && domains.some((d) => dom.startsWith(d) || d.startsWith(dom)));
    if (hasSen && hasDom) return 'ok';
    if (hasSen || hasDom) return 'check';
    return 'weak';
  };

  // Итог: 'ok' | 'check' | 'weak'.
  // Основной сигнал — ТЕКУЩАЯ должность. Заголовок резюме лишь вторичный
  // (может поднять weak→check, но НЕ дать ok — он часто «витрина»).
  // «Заместитель/и.о.» в текущей должности ограничивает максимум до 'check'.
  const matchRole = (card, domains) => {
    const jobNorm = norm(card.job || '');
    let verdict = scoreText(jobNorm, domains);
    const isDeputy = DEPUTY.some((s) => jobNorm.includes(s));
    if (isDeputy && verdict === 'ok') verdict = 'check';
    if (verdict === 'weak' && !isDeputy && scoreText(norm(card.title || ''), domains) !== 'weak') verdict = 'check';
    return verdict;
  };

  /* ---------- даты ---------- */
  const RU_MONTHS = ['янв', 'фев', 'мар', 'апр', 'ма', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const parseRuDate = (s) => {
    if (!s) return null;
    s = s.toLowerCase().trim();
    const now = new Date();
    if (s.includes('сегодня')) return now.getTime();
    if (s.includes('вчера')) return now.getTime() - 864e5;
    const m = s.match(/(\d{1,2})\s+([а-яё]+)(?:\s+(\d{4}))?/);
    if (!m) return null;
    const idx = RU_MONTHS.findIndex((p) => m[2].startsWith(p));
    if (idx < 0) return null;
    let d = new Date(m[3] ? +m[3] : now.getFullYear(), idx, +m[1]);
    if (!m[3] && d > now) d = new Date(now.getFullYear() - 1, idx, +m[1]);
    return d.getTime();
  };

  /* ---------- дневной лимит запросов ---------- */
  async function bumpCounter() {
    const today = new Date().toISOString().slice(0, 10);
    const { reqCounter } = await chrome.storage.local.get('reqCounter');
    const count = (reqCounter && reqCounter.date === today ? reqCounter.count : 0) + 1;
    await chrome.storage.local.set({ reqCounter: { date: today, count } });
    return count;
  }

  /* ---------- fetch с ретраями и диагностикой ---------- */
  const fetchDoc = async (url, cfg) => {
    const used = await bumpCounter();
    if (cfg.dailyCap > 0 && used > cfg.dailyCap) throw new Error('DAILY_CAP');
    for (let attempt = 1; attempt <= cfg.maxRetries; attempt++) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), cfg.fetchTimeoutMs);
      try {
        const r = await fetch(url, { credentials: 'include', signal: ctrl.signal });
        clearTimeout(t);
        if (r.url.includes('captcha') || r.status === 403) throw new Error('CAPTCHA');
        if (r.url.includes('/account/login') || r.url.includes('/login')) throw new Error('AUTH');
        if (r.status === 429) throw new Error('RATE_429');
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const doc = new DOMParser().parseFromString(await r.text(), 'text/html');
        if (doc.querySelector('input[data-qa="login-input-username"], form[action*="login"]')) throw new Error('AUTH');
        return doc;
      } catch (e) {
        clearTimeout(t);
        if (['CAPTCHA', 'AUTH', 'DAILY_CAP'].includes(e.message) || attempt === cfg.maxRetries) throw e;
        const backoff = (e.message === 'RATE_429' ? 15000 : 5000) * Math.pow(2, attempt);
        send({ type: 'LOG', level: 'warn', text: `ретрай ${attempt}/${cfg.maxRetries} через ${Math.round(backoff / 1000)}с (${e.message})` });
        await sleep(backoff);
      }
    }
  };

  /* ---------- парсер карточек + канарейка вёрстки ---------- */
  const parseCards = (doc, page) => {
    const cards = [...doc.querySelectorAll('[data-qa="resume-serp__resume"]')];
    // Канарейка реального слома вёрстки. Чтобы не было ложных тревог
    // на пустых/переполненных страницах, требуем ВСЕ условия:
    //  - это первая страница (page 0) — реальный слом сломал бы и её;
    //  - hh положительно заявил >0 найденных резюме;
    //  - это не страница «ничего не найдено»;
    //  - карточек при этом 0.
    if (page === 0 && !cards.length && !parserWarned) {
      const bodyTxt = doc.body.textContent || '';
      const h1 = doc.querySelector('h1')?.textContent || '';
      const isResumePage = /резюме/i.test(h1) || /резюме/i.test(bodyTxt.slice(0, 400));
      const emptyResults = /ничего не найдено|не найдено ни одного|по вашему запросу/i.test(bodyTxt);
      const claimedN = parseInt((bodyTxt.match(/Найден[оаы]\s+([\d\s]+)\s*резюме/i) || [])[1]?.replace(/\D/g, '') || '0', 10);
      if (isResumePage && !emptyResults && claimedN > 0) {
        parserWarned = true;
        send({ type: 'PARSER_WARN' });
      }
    }
    return cards.map((c) => {
      const links = [...c.querySelectorAll('a[href*="/resume/"]')];
      const a = links[0];
      const mainId = a ? (a.getAttribute('href').match(/resume\/([a-f0-9]+)/) || [])[1] : null;
      const altIds = [...new Set(links.slice(1)
        .map((l) => (l.getAttribute('href').match(/resume\/([a-f0-9]+)/) || [])[1])
        .filter((id) => id && id !== mainId))];
      const inner = c.querySelector('[data-qa="resume-serp_resume-item-experience-content"]')?.children[0];
      let company = null, period = null, job = null;
      if (inner) {
        company = inner.children[0]?.textContent.trim() || null;
        const spans = [...inner.children].filter((e) => e.tagName === 'SPAN');
        period = spans.length ? spans[spans.length - 1].textContent.replace(/[\s  ]+/g, ' ').trim() : null;
        job = [...inner.childNodes].filter((n) => n.nodeType === 3)
          .map((n) => n.textContent.trim()).join(' ').trim() || null;
      }
      const txt = c.textContent.replace(/[  ]/g, ' ');
      const status = ['Активно ищет работу', 'Рассматривает предложения', 'Не ищет работу',
        'Предложили работу, решает'].find((s) => txt.includes(s)) || '';
      const updatedText = (txt.match(/Обновлено\s+([а-яё0-9 ]+?)(?:\s{2,}|$|[А-ЯЁ])/u) || [])[1]?.trim() || null;
      const age = (txt.match(/(\d{2})\s+(?:год|года|лет)\s*•/) || [])[1] || null;
      const city = (txt.match(/Где живёт\s*([A-Za-zА-Яа-яЁё\- ()]+)/) || [])[1]?.trim() || null;
      return {
        title: a ? a.textContent.trim() : null,
        id: mainId, altIds, company, job, period, status,
        age, city, updatedText,
        updatedAt: parseRuDate(updatedText),
        current: period ? norm(period).includes('настоящее время') : false,
        periodStart: period ? period.split('—')[0].trim() : null,
      };
    });
  };

  /* ---------- склейка персон (надёжная) ---------- */
  // эвристический ключ строится ТОЛЬКО если есть возраст, город и дата начала —
  // иначе риск склеить разных людей выше пользы
  const personKeyOf = (l) =>
    (l.age && l.city && l.periodStart)
      ? [norm(l.company), l.age, norm(l.city), norm(l.periodStart)].join('|')
      : null;

  const mergeLead = (arr, L) => {
    const i = arr.findIndex((x) =>
      x.id === L.id ||
      (x.altIds || []).includes(L.id) ||
      (L.altIds || []).includes(x.id) ||
      (x.personKey && L.personKey && x.personKey === L.personKey)
    );
    if (i === -1) { L.resumes = 1; arr.push(L); return 'new'; }
    const old = arr[i];
    const keep = (L.updatedAt || 0) >= (old.updatedAt || 0) ? L : old;
    keep.resumes = (old.resumes || 1) + 1;
    keep.altIds = [...new Set([...(old.altIds || []), ...(L.altIds || []), old.id, L.id])]
      .filter((id) => id !== keep.id);
    keep.state = old.state || 'новый';
    arr[i] = keep;
    return 'merged';
  };

  // read-modify-write: всегда мержим с актуальным storage
  async function persistLeads(batch) {
    if (!batch.length) return { added: 0, merged: 0 };
    const { leads = [] } = await chrome.storage.local.get('leads');
    let added = 0, merged = 0;
    for (const L of batch) (mergeLead(leads, L) === 'new' ? added++ : merged++);
    await chrome.storage.local.set({ leads });
    return { added, merged };
  }

  /* ---------- основной прогон ---------- */
  const buildUrl = (company, rolesQuery, area, page) =>
    location.origin + '/search/resume?' + new URLSearchParams([
      ['text', company], ['logic', 'normal'], ['pos', 'workplaces'], ['exp_period', 'last_year'],
      ['text', rolesQuery], ['logic', 'normal'], ['pos', 'position'], ['exp_period', 'all_time'],
      ['area', area], ['relocation', 'living_or_relocation'],
      ['gender', 'unknown'], ['page', String(page)],
    ]).toString();

  async function scan(cfg) {
    running = true;
    stopFlag = false;
    parserWarned = false;
    const rolesQuery = cfg.roles.map((r) => `"${r}"`).join(' OR ');
    const roleDomainsAll = [...new Set(cfg.roles.flatMap((r) => roleDomains(norm(r))))];
    const excludeNorm = (cfg.excludeWords || []).map(norm).filter(Boolean);
    const staleBefore = cfg.freshnessMonths > 0 ? Date.now() - cfg.freshnessMonths * 30 * 864e5 : 0;
    const { leads: existing = [] } = await chrome.storage.local.get('leads');
    const seen = new Set(existing.flatMap((l) => [l.id, ...(l.altIds || [])]));
    let totalNew = 0;

    const start = cfg.startIndex || 0;
    for (let i = start; i < cfg.companies.length; i++) {
      // чекпойнт ДО компании: при сбое продолжим с неё же
      await chrome.storage.local.set({ scanState: { kind: 'scan', config: cfg, nextIndex: i, active: true, ts: Date.now() } });
      if (stopFlag) { await chrome.storage.local.set({ scanState: { kind: 'scan', config: cfg, nextIndex: i, active: true, stopped: true, ts: Date.now() } }); send({ type: 'DONE', stopped: true, totalNew }); running = false; return; }

      const company = cfg.companies[i];
      const batch = [];
      try {
        for (let page = 0; page < cfg.pagesPerCompany; page++) {
          const doc = await fetchDoc(buildUrl(company, rolesQuery, cfg.area, page), cfg);
          const cards = parseCards(doc, page);
          if (!cards.length) break;
          for (const c of cards) {
            if (!c.current || !c.id || seen.has(c.id)) continue;
            const coNorm = norm(c.company);
            if (!coNorm.includes(norm(company))) continue;
            if (excludeNorm.some((w) => coNorm.includes(w))) continue;
            if (staleBefore && c.updatedAt && c.updatedAt < staleBefore) continue;
            seen.add(c.id);
            c.altIds.forEach((id) => seen.add(id));
            const m = matchRole(c, roleDomainsAll);
            batch.push({
              company, title: c.title, currentJob: c.job, status: c.status,
              id: c.id, altIds: c.altIds, link: 'https://hh.ru/resume/' + c.id,
              age: c.age, city: c.city, updatedAt: c.updatedAt, updatedText: c.updatedText,
              periodStart: c.periodStart,
              personKey: null, // заполним ниже
              match: m,           // 'ok' | 'check' | 'weak'
              verify: m !== 'ok', // обратная совместимость с CSV/старыми данными
              foundAt: Date.now(), state: 'новый',
            });
            batch[batch.length - 1].personKey = personKeyOf(batch[batch.length - 1]);
          }
          if (cards.length < 20) break;
          await sleep(rnd(cfg.delayMin, cfg.delayMax));
        }
        const { added, merged } = await persistLeads(batch);
        totalNew += added;
        send({ type: 'PROGRESS', index: i + 1, total: cfg.companies.length, company, found: added, merged, totalNew });
      } catch (e) {
        if (['CAPTCHA', 'AUTH', 'DAILY_CAP'].includes(e.message)) {
          await persistLeads(batch);
          await chrome.storage.local.set({ scanState: { kind: 'scan', config: cfg, nextIndex: i, active: true, ts: Date.now() } });
          send({ type: 'HALT', reason: e.message, company });
          running = false;
          return;
        }
        send({ type: 'PROGRESS', index: i + 1, total: cfg.companies.length, company, found: 0, totalNew, error: e.message });
      }
      await sleep(rnd(cfg.delayMin, cfg.delayMax));
    }
    await chrome.storage.local.set({ scanState: { active: false, ts: Date.now() } });
    send({ type: 'DONE', stopped: false, totalNew });
    running = false;
  }

  /* ---------- ИИ-триггеры ---------- */
  async function checkTriggers(cfg) {
    running = true;
    stopFlag = false;
    const kwQuery = 'NAME:(' + cfg.triggerKeywords.map((k) => /\s|[а-яё*]/i.test(k) ? `"${k}"` : k).join(' OR ') + ')';
    const start = cfg.startIndex || 0;
    for (let i = start; i < cfg.companies.length; i++) {
      await chrome.storage.local.set({ scanState: { kind: 'triggers', config: cfg, nextIndex: i, active: true, ts: Date.now() } });
      if (stopFlag) break;
      const company = cfg.companies[i];
      try {
        const url = location.origin + '/search/vacancy?' + new URLSearchParams([
          ['text', `COMPANY_NAME:"${company}" AND ${kwQuery}`],
          ['area', cfg.area], ['search_period', '30'], ['per_page', '20'],
        ]).toString();
        const doc = await fetchDoc(url, cfg);
        const h1 = doc.querySelector('h1')?.textContent || '';
        const count = parseInt(((h1.match(/Найден[оаы]?\s+([\d\s  ]+)\s+вакан/) || [])[1] || '0').replace(/\D/g, ''), 10) || 0;
        const titles = [...doc.querySelectorAll('[data-qa="serp-item__title"]')].slice(0, 5).map((a) => a.textContent.trim());
        const { triggers = {} } = await chrome.storage.local.get('triggers');
        triggers[norm(company)] = { count, titles, link: url, checkedAt: Date.now() };
        await chrome.storage.local.set({ triggers });
        send({ type: 'TRIGGER', company, count, titles, index: i + 1, total: cfg.companies.length });
      } catch (e) {
        if (['CAPTCHA', 'AUTH', 'DAILY_CAP'].includes(e.message)) {
          send({ type: 'HALT', reason: e.message, company });
          running = false;
          return;
        }
        send({ type: 'TRIGGER', company, error: e.message, index: i + 1, total: cfg.companies.length });
      }
      await sleep(rnd(cfg.delayMin, cfg.delayMax));
    }
    await chrome.storage.local.set({ scanState: { active: false, ts: Date.now() } });
    send({ type: 'DONE_TRIGGERS', stopped: stopFlag });
    running = false;
  }

  /* ---------- команды ---------- */
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.__leadradarCmd) return;
    if (msg.cmd === 'PING') sendResponse({ ok: true, running });
    if (msg.cmd === 'START' && !running) { scan(msg.config); sendResponse({ started: true }); }
    if (msg.cmd === 'START' && running) sendResponse({ started: false, reason: 'busy' });
    if (msg.cmd === 'TRIGGERS' && !running) { checkTriggers(msg.config); sendResponse({ started: true }); }
    if (msg.cmd === 'TRIGGERS' && running) sendResponse({ started: false, reason: 'busy' });
    if (msg.cmd === 'STOP') { stopFlag = true; sendResponse({ ok: true }); }
    return true;
  });
})();
