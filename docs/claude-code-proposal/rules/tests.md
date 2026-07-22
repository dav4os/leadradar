---
description: Тесты и Definition of Done LeadRadar
paths: ["tests/**", "extension/**"]
---

# Тесты и DoD

`npm test` = `node tests/match.test.js && node tests/canary.test.js` (чистый node, без зависимостей).
CI (`.github/workflows/test.yml`) гоняет `npm test` + `node --check extension/*.js` на push/PR.

## Обязательно

- **Перед и после** правки логики парсера/матча ролей — `npm test`.
- Перед коммитом — `npm test` зелёный + `node --check` изменённых JS.
- Тесты `match`/`canary` дублируют логику вручную (не импортируют `content.js`) — при правке
  `matchRole`/канарейки синхронизируй тест.

## Пробелы покрытия (кандидаты на тесты)

Не покрыто node-тестами: parsing ответов Checko (`/company`), CSV-экспорт (в т.ч. инъекция),
backup/import, гонка записи `leads`, resume/checkpoint, сетевые ошибки/лимиты. Добавляй тест
вместе с фиксом соответствующей области.

## Definition of Done по типу задачи

- **Док-правка:** консистентность с кодом; версию не трогаем.
- **Bug fix:** `npm test` зелёный; `node --check`; ручная проверка сценария.
- **Parser/match:** `npm test` (обяз.); при смене вёрстки — проверка на реальной странице hh.
- **Новый источник обогащения:** отдельная функция → `lead.*` в storage → бейдж + видимый статус
  юзеру; единый writer лидов; qa + security-auditor.
- **Storage-миграция:** план отката; проверка на существующих данных; отдельное решение Е.
- **Релиз:** бамп версии + CHANGELOG; security-auditor перед push; `build.sh`.

**Никогда** не утверждай «расширение работает» по одним Node-тестам. Реальная проверка — unpacked в
`chrome://extensions` (можно через CDP/Playwright для smoke, если не переусложняет).
