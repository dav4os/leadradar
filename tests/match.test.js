/**
 * Тест матчера ролей LeadRadar (v1.4.4).
 * Логика продублирована из content.js — держать в синхроне.
 * Запуск: node leadradar_match.test.js
 */
const norm = (s) => (s || '').toLowerCase().replace(/[«»"']/g, ' ').replace(/\s+/g, ' ').trim();

const SENIORITY = ['директор', 'руководитель', 'глава', 'главн', 'начальник', 'head', 'chief', 'vp',
  'вице-президент', 'вице президент', 'управляющ', 'ceo', 'cto', 'cio', 'cfo', 'coo', 'cmo',
  'cdo', 'cpo', 'cso', 'chro'];
const ABBR = { cmo: 'маркетинг', cto: 'техническ', cio: 'информацион', cfo: 'финанс',
  coo: 'операцион', cdo: 'данн', cpo: 'продукт', ceo: 'генеральн', cso: 'безопасн', chro: 'персонал' };
const NEGATIVE = ['помощник', 'ассистент', 'секретар', 'стажёр', 'стажер', 'стажир', 'младший', 'junior'];
const DEPUTY = ['заместитель', 'зам.', 'зам ', 'врио', 'и.о', 'исполняющ'];
const ROLE_STOP = new Set(['по', 'и', 'of', 'the', 'a', 'директор', 'руководитель', 'глава',
  'начальник', 'head', 'chief', 'vp', 'отдел', 'отдела', 'департамент', 'департамента',
  'управление', 'управления', 'служба', 'службы', 'группа', 'группы']);

const roleDomains = (roleNorm) => {
  const out = [];
  for (const [a, dom] of Object.entries(ABBR)) if (roleNorm.includes(a)) out.push(dom);
  for (const tok of roleNorm.split(/[\s,/]+/).filter(Boolean)) {
    if (ROLE_STOP.has(tok) || SENIORITY.includes(tok) || tok.length < 4) continue;
    out.push(tok.length >= 6 ? tok.slice(0, -2) : tok);
  }
  return [...new Set(out)];
};

const scoreText = (hay, domains) => {
  if (!hay || NEGATIVE.some((s) => hay.includes(s))) return 'weak';
  const hasSen = SENIORITY.some((s) => hay.includes(s));
  const hasDom = domains.some((d) => hay.includes(d)) ||
    Object.entries(ABBR).some(([a, dom]) => hay.includes(a) && domains.some((d) => dom.startsWith(d) || d.startsWith(dom)));
  if (hasSen && hasDom) return 'ok';
  if (hasSen || hasDom) return 'check';
  return 'weak';
};

const matchRole = (card, domains) => {
  const jobNorm = norm(card.job || '');
  let verdict = scoreText(jobNorm, domains);
  const isDeputy = DEPUTY.some((s) => jobNorm.includes(s));
  if (isDeputy && verdict === 'ok') verdict = 'check';
  if (verdict === 'weak' && !isDeputy && scoreText(norm(card.title || ''), domains) !== 'weak') verdict = 'check';
  return verdict;
};

// ── кейсы: [искомые роли, заголовок резюме, ТЕКУЩАЯ должность, ожидаемо, описание] ──
const cases = [
  [['директор по маркетингу'], 'CMO', 'CMO в розничной сети',                  'ok',    'CMO ↔ директор по маркетингу'],
  [['директор по маркетингу'], 'Директор по маркетингу', 'Директор по маркетингу', 'ok', 'точное совпадение в должности'],
  [['директор по маркетингу'], 'Маркетолог', 'Маркетолог',                     'weak',  'рядовой маркетолог — не ЛПР'],
  [['директор по маркетингу'], 'Помощник директора по маркетингу', 'Помощник директора по маркетингу', 'weak', 'негатив-маркер гасит'],
  [['технический директор'],   'CTO', 'CTO стартапа',                          'ok',    'CTO ↔ технический директор'],
  [['CTO'],                    'Технический директор', 'Технический директор',  'ok',    'обратно: ищем CTO, нашли рус.'],
  [['директор по данным'],     'Data Director', 'Директор по данным',          'ok',    'данные'],
  [['директор по продукту'],   'Менеджер продукта', 'Продакт-менеджер',         'check', 'домен в заголовке, текущая слабее → check'],
  [['директор по маркетингу'], 'Бухгалтер', 'Главный бухгалтер',               'check', 'старшинство (главн) без домена'],
  [['директор по маркетингу'], 'Курьер', 'Водитель-курьер',                    'weak',  'ни старшинства, ни домена'],
  [['CTO', 'CIO'], 'Директор по ИТ', 'Директор по информационным технологиям', 'ok',    'CIO домен информацион'],
  [['финансовый директор'],    'CFO', 'CFO группы компаний',                   'ok',    'CFO ↔ финансовый директор'],
  // ── регрессия по реальному кейсу Е (фото): витрина-заголовок vs зам в должности ──
  [['технический директор'],
   'Технический руководитель, Главный инженер, Начальник технического отдела, Директор филиала',
   'Заместитель главного инженера по эксплуатации',
   'check', 'РЕАЛ: заголовок-витрина «CTO», по факту зам → не ok'],
  [['технический директор'], 'Технический директор',
   'Заместитель технического директора',
   'check', 'потолок «зам»: и старшинство, и домен есть, но это зам → check, не ok'],
];

let pass = 0, fail = 0;
for (const [roles, title, job, want, desc] of cases) {
  const domains = [...new Set(roles.flatMap((r) => roleDomains(norm(r))))];
  const got = matchRole({ title, job }, domains);
  const ok = got === want;
  ok ? pass++ : fail++;
  console.log(`${ok ? '✅' : '❌'} [${want}] получили [${got}] — ${desc}`);
  if (!ok) console.log(`     роли=${JSON.stringify(roles)} домены=${JSON.stringify(domains)} title="${title}" job="${job}"`);
}
console.log(`\n${pass}/${pass + fail} прошло`);
process.exit(fail ? 1 : 0);
