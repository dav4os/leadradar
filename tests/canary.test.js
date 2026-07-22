/**
 * Тест логики канарейки слома вёрстки (v1.5.1).
 * Дублирует условие из content.js parseCards — держать в синхроне.
 * Запуск: node leadradar_canary.test.js
 */
function shouldWarn({ page, cardCount, h1 = '', bodyTxt = '' }) {
  if (page !== 0 || cardCount > 0) return false;
  const isResumePage = /резюме/i.test(h1) || /резюме/i.test(bodyTxt.slice(0, 400));
  const emptyResults = /ничего не найдено|не найдено ни одного|по вашему запросу/i.test(bodyTxt);
  const claimedN = parseInt((bodyTxt.match(/Найден[оаы]\s+([\d\s]+)\s*резюме/i) || [])[1]?.replace(/\D/g, '') || '0', 10);
  return isResumePage && !emptyResults && claimedN > 0;
}

const cases = [
  // [описание, вход, ожидаемо]
  ['РЕАЛ слом: 1-я стр., найдено 50, карточек 0',
    { page: 0, cardCount: 0, h1: 'Резюме менеджеров', bodyTxt: 'Найдено 50 резюме по запросу' }, true],
  ['ЛОЖНО (раньше орала): перелистывание за конец — стр. 2, карточек 0',
    { page: 1, cardCount: 0, h1: 'Резюме', bodyTxt: 'Найдено 50 резюме' }, false],
  ['ЛОЖНО: пустая выдача — ничего не найдено',
    { page: 0, cardCount: 0, h1: 'Резюме', bodyTxt: 'По вашему запросу ничего не найдено' }, false],
  ['ЛОЖНО: hh заявил 0 резюме',
    { page: 0, cardCount: 0, h1: 'Резюме', bodyTxt: 'Найдено 0 резюме' }, false],
  ['ОК: карточки распарсились',
    { page: 0, cardCount: 20, h1: 'Резюме', bodyTxt: 'Найдено 200 резюме' }, false],
  ['ЛОЖНО: не страница резюме вовсе',
    { page: 0, cardCount: 0, h1: 'Главная', bodyTxt: 'Добро пожаловать' }, false],
  ['РЕАЛ слом: число с пробелом-разделителем',
    { page: 0, cardCount: 0, h1: 'Резюме', bodyTxt: 'Найдено 1 234 резюме' }, true],
];

let pass = 0, fail = 0;
for (const [desc, input, want] of cases) {
  const got = shouldWarn(input);
  const ok = got === want;
  ok ? pass++ : fail++;
  console.log(`${ok ? '✅' : '❌'} ожидали warn=${want}, получили ${got} — ${desc}`);
}
console.log(`\n${pass}/${pass + fail} прошло`);
process.exit(fail ? 1 : 0);
