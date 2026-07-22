# Claude Code Audit 2026 — LeadRadar

> Дата: 2026-07-23 · Версия проекта на момент аудита: **1.11.0** · Claude Code: **2.1.187**
> Аудитор: главный агент (team-lead) + сабагенты claude-code-guide (возможности), qa/security (этой сессии).
> Продуктовый код НЕ изменялся. Все предложения — в `docs/claude-code-proposal/`.

## Таблица приоритетов

| ID | Приоритет | Проблема | Риск | Рекомендация | Файл |
|---|---|---|---|---|---|
| P0-1 | P0 | Критичные запреты живут только в промпте CLAUDE.md. `settings.json` — allow-лист без `deny`/`ask`/hooks. «security-auditor перед push» и «не расширять host_permissions» технически не enforced | Неконтролируемый `git push`/`reset --hard`/`rm -rf` любым Bash-агентом; ключ/PII в пуш | `settings.proposed.json` (deny/ask) + `hooks/README.md` (secret-scan) | `.claude/settings.json` |
| P0-2 | P0 | Advisory-агенты имеют полный `Bash` без `permissionMode`/`disallowedTools` — read-only агенты технически не read-only | Advisory-агент может push/rm/curl | `agents/CHANGES.md` (`permissionMode: plan`) + P0-1 | `.claude/agents/*.md` |
| P1-1 | P1 | Гонка записи `leads` — подтверждена кодом (несколько writer'ов по одному ключу без блокировки) | Потеря лидов при параллельной записи | Дизайн фикса ниже; `rules/storage-and-concurrency.md` | `extension/content.js`, `sidepanel.js` |
| P1-2 | P1 | Нет secret-scan / PII-check в CI и локально — только глазами security-auditor | Секрет/PII проскочит в git | CI-job + `hooks/README.md` §1 | `.github/workflows/test.yml` |
| P1-3 | P1 | Защита PII/секретов в памяти — только политика; user-level MCP (Gmail/Drive/Canva…) расширяют поверхность экспорта, доступную главному агенту | Утечка PII в память/сторонний сервис | `rules/pii-and-secrets.md` + deny на чтение секрет-файлов + осознать набор MCP | `settings.json`, user MCP |
| P1-4 | P1 | CLAUDE.md предписывает жёсткую 5-агентную цепочку для «нетривиальной задачи» | Лишний контекст, токены, латентность, потеря информации между агентами | Адаптивная маршрутизация (`CLAUDE.proposed.md`) | `CLAUDE.md` |
| P2-1 | P2 | CLAUDE.md раздут (152 стр / 21.6 КБ в каждую сессию), дублирует код/CHANGELOG, коэрсив-язык («иначе БАН») | Токен-налог на каждую сессию, шум | `CLAUDE.proposed.md` (72 стр) + 7 rules | `CLAUDE.md` |
| P2-2 | P2 | Агентам не задан `maxTurns` | Неограниченная стоимость прогонов | `agents/CHANGES.md` | `.claude/agents/*.md` |
| P2-3 | P2 | Нет path-scoped rules — детальные правила в CLAUDE.md/агентах | Дублирование, всё грузится всегда | `rules/*.md` (7 файлов) | — |
| P2-4 | P2 | Нет skills `security-review` и `verify-extension` | Повторяемые критичные процессы не формализованы | `skills/security-review`, `skills/verify-extension` | — |
| P2-5 | P2 | `MEMORY.md` 195 стр / 23 КБ авто-грузится, растёт, частично дублирует CLAUDE.md/git | Токен-стоимость, дрейф | Политика распределения памяти (ниже) | `MEMORY.md` |
| P3-1 | P3 | 3× opus среди advisory-агентов | Стоимость (в осн. оправдана) | effort-тюнинг, часть на sonnet | `.claude/agents/*.md` |
| P3-2 | P3 | `docs/LEADRADAR_REVIEW.md` описывает удалённые Scherlok/Сигналы как бэклог | Устаревший контекст | Пометить как исторический снимок | `docs/LEADRADAR_REVIEW.md` |
| P3-3 | P3 | Leftover worktree `.claude/worktrees/…` (gitignored) | Безвредно, гигиена | Убрать после завершения фоновой задачи | `.claude/worktrees/` |

---

## 1. Executive Summary

AI-среда LeadRadar **выше среднего по проработке**: заточенная команда из 5 агентов с продуманными
телами (жёсткие ограничения, «Автономный режим», ретраи-до-3, протокол HELP_REQUEST), 3 доменных
скилла, CI на push/PR, дисциплина памяти через memanto, codegraph+context7 как MCP. Это не «голый
CLAUDE.md».

Главные разрывы — **не в качестве промптов, а в отсутствии технического контроля и в стоимости
контекста**:

1. **Критичные запреты держатся на естественном языке**, а не на permissions/hooks. «Всегда
   security-auditor перед push», «не расширять host_permissions», «не писать PII в память» — это
   инструкции, которые модель может не соблюсти. `settings.json` содержит только allow-лист.
2. **Раздутый постоянный контекст**: CLAUDE.md (21.6 КБ) + MEMORY.md (23 КБ) грузятся в каждую
   сессию, дублируют код/CHANGELOG, содержат коэрсив-язык и жёсткую оркестрацию.
3. **Продуктовый риск потери данных** — гонка записи `leads` подтверждена кодом.

Ни один из разрывов не требует переписывания с нуля. План — вынести детали в Rules, ужать CLAUDE.md,
включить технический security-gate (deny/ask + опциональные hooks), закрепить адаптивную оркестрацию,
и отдельным решением починить гонку `leads`.

## 2. Фактическое окружение (проверено, не со слов CLAUDE.md)

- **Claude Code** 2.1.187; **node** v24.15.0; **npm** 11.12.1; **git** 2.50.1.
- **codegraph** 1.1.1 (CLI `~/.nvm/.../codegraph` + MCP `codegraph serve --mcp`, ✔ connected).
- **memanto** установлен (`~/.local/bin/memanto`), активный агент `leadradar-backend`.
- **MCP (user-scope, не `.mcp.json`)**: codegraph ✔, context7 ✔; плюс claude.ai-коннекторы —
  Figma ✔, Google Drive ✔, Canva ✔, Gmail ✔, Google Calendar ✔, Miro/MailerLite (needs auth).
  **Проекту не нужны**; расширяют поверхность экспорта данных у главного агента (см. P1-3).
- **Репозиторий**: ветка `master` в синке с origin, дерево чистое. Отслеживаются 5 агентов,
  `settings.json`, 3 скилла. **Нет** `.mcp.json`, `settings.local.json`, `.claude/rules/`, hooks.
- **Тесты**: `npm test` → 21/21 (14 match + 7 canary). `npm run build` → `dist/…v1.11.0.zip` ✔.
  `git diff --check` чисто. CI: `npm test` + `node --check extension/*.js` на push/PR.
- Обнаружен git-worktree `.claude/worktrees/nostalgic-nightingale-…` (изолированная среда фоновой
  задачи «CSV injection fix», gitignored, 0 отслеживаемых файлов) — не трогался.

## 3. Общая оценка: **6.5 / 10**

| Ось | Оценка | Комментарий |
|---|---|---|
| Дизайн агентов | 8/10 | Продуманные тела, автономный режим, HELP_REQUEST |
| Технический контроль | 3/10 | Нет deny/ask/hooks/sandbox; запреты только в промпте |
| Управление контекстом/токенами | 5/10 | Раздутые CLAUDE.md+MEMORY, жёсткая оркестрация |
| Память | 7/10 | memanto+дисциплина, но дублирование и рост |
| Безопасность данных/PII | 5/10 | Политика есть, техбарьеров нет; лишние MCP |
| Тесты/DoD | 6/10 | CI+node-тесты, но пробелы (CSV, storage, import) |
| Соответствие заявленного и факта | 7/10 | После трима 1.11.0 CLAUDE.md в основном актуален |

## 4. P0 — критические проблемы

### P0-1. Критичные запреты не имеют технического контроля
`.claude/settings.json` — только `permissions.allow`. Нет `deny`, `ask`, hooks, sandbox. Значит:
- `git push`, `git reset --hard`, `git clean -fd`, `rm -rf` — не гейтятся;
- правило «перед push всегда security-auditor» — не enforced (модель может не позвать);
- «не расширять host_permissions» — не enforced.

**Решение:** применить `docs/claude-code-proposal/settings/settings.proposed.json` —
`deny` на destructive/force-push/чтение секрет-файлов, `ask` на `git push`/install/curl/wget/правку
manifest. Push становится user-gated (Е подтверждает после security-auditor). Опционально —
secret-scan hook (`hooks/README.md`).

### P0-2. Advisory-агенты технически не read-only
architect/product-strategist/qa-reviewer/security-auditor заявлены «advisory (не пишет код)», но
имеют полный `Bash` и не имеют `permissionMode`/`disallowedTools` → могут push/rm/curl.
**Решение:** `agents/CHANGES.md` — `permissionMode: plan` (или `disallowedTools:[Edit,Write]`).
Push/destructive дополнительно закрывает P0-1 (settings применяется и к сабагентам).

## 5. P1 — важные проблемы

### P1-1. Гонка записи `leads` (потеря данных) — ПОДТВЕРЖДЕНА
Writer'ы по ключу `leads` без блокировки: `content.js` прогон (get→push→set, ≈210-213, 246);
`sidepanel.js` `setLeadState` (245), `collectContacts` (548-597), импорт (648-652), очистка (662).
UI не блокирует кнопки Checko во время hh-прогона → interleaved get/set → lost update.
**Дизайн фикса (по отдельному решению, не в аудите):**
- Минимальный: любой writer читает `leads` непосредственно перед записью и мержит по `id`/`altIds`
  (частично уже так в collectContacts) — снижает окно гонки, но не устраняет.
- Надёжный: единый writer (content.js) + панель шлёт команды-мутации; ИЛИ сериализованная очередь
  мутаций (in-flight promise chain); ИЛИ версия записи + optimistic retry.
- Структурный: нормализованная мапа `leadsById` вместо массива — снимает большую часть гонки, но
  требует миграции бэкапа (major-версия, риск).
См. `rules/storage-and-concurrency.md`.

### P1-2. Нет secret-scan / PII-check
CI гоняет только тесты+синтаксис. Локально секреты ловит лишь security-auditor вручную.
**Решение:** CI-job с grep-паттернами секретов + `git diff --check`; локальный secret-scan hook
(`hooks/README.md §1`) или git-native `pre-commit`.

### P1-3. PII/секреты: только политика + лишние MCP
Память memanto (облако) может принять PII, если сохранить неаккуратно — техбарьера нет. `MEMORY.md`
gitignored (хорошо). User-level MCP (Gmail/Drive/Canva/Figma) подключены глобально — главный агент
потенциально может отправить данные наружу.
**Решение:** `rules/pii-and-secrets.md` (запрет PII в памяти/логах), `deny` на чтение
`.env/*.pem/*.session/config.env` (в settings.proposed), и **осознанное решение Е**, нужны ли
проекту Gmail/Drive-коннекторы в активном наборе (отключить неиспользуемые на время работы над
LeadRadar).

### P1-4. Жёсткая 5-агентная оркестрация
CLAUDE.md: «нетривиальную задачу веди через сабагентов» + типовой поток из 5 звеньев. Для многих
задач это лишний контекст (каждый агент — холодный старт, re-derive) и латентность.
**Решение:** адаптивная таблица маршрутизации (`CLAUDE.proposed.md`) — мелочь сам; спец — по нужде
глубины/второго взгляда; жёсткое только «security-auditor перед push». (Е уже начал двигать сюда
своей правкой роли team-lead.)

## 6. P2 — улучшения

- **P2-1 CLAUDE.md раздут** → `CLAUDE.proposed.md` (72 стр vs 152): убраны дубли кода/CHANGELOG,
  коэрсив «иначе БАН», детали вынесены в rules. Сохранены: продуктовая истина (телефон ЛПР;
  gptunnel-клиент ≠ Е-владелец), MV3-ограничения, запрет возврата отвергнутых решений, краткий DoD.
- **P2-2 `maxTurns`** не задан ни одному агенту → `agents/CHANGES.md`.
- **P2-3 Path-scoped rules** → 7 файлов в `rules/` (extension-mv3, storage-and-concurrency,
  parser-and-hh, checko-api, pii-and-secrets, tests, release). Грузятся только под свои пути.
- **P2-4 Skills** `security-review` и `verify-extension` (см. `skills/`).
- **P2-5 MEMORY.md рост** → политика распределения (раздел 12).

## 7. P3 — необязательная оптимизация

- **P3-1** effort-тюнинг: architect/security/product-strategist на opus оправданы (judgment-heavy);
  можно задать `effort: high` явно; qa/engineer — sonnet (уже так). Haiku — только для механических
  под-задач.
- **P3-2** `docs/LEADRADAR_REVIEW.md` — пометить шапкой «исторический снимок до трима 1.11.0».
- **P3-3** убрать worktree `.claude/worktrees/…` после мержа/закрытия фоновой задачи CSV.

## 8. CLAUDE.md — поблочный разбор

Файл: 152 строки / 21.6 КБ, грузится в каждую сессию.

| Блок | Проблема | Решение | Новое место | Приоритет |
|---|---|---|---|---|
| Шапка (продукт, gptunnel≠Е) | ок, ценно | оставить | CLAUDE.md | — |
| «Старт сессии», п.1-5 | коэрсив «иначе БАН»; CAPS; полезное ядро | ужать, убрать угрозы | CLAUDE.md (кратко) | P2 |
| Продуктовая механика | частично дублирует код | оставить суть (телефон ЛПР) | CLAUDE.md | P3 |
| Стек и архитектура | дублирует манифест/код | суть → CLAUDE, детали → rules | rules/extension-mv3, checko-api | P2 |
| Структура (дерево) | дублирует `ls`/README | удалить | — | P2 |
| UI vX.Y | дублирует HTML | удалить/сократить | — | P2 |
| Текущее состояние | дублирует CHANGELOG | удалить | CHANGELOG | P2 |
| Важные удаления (DaData/Scherlok/Сигналы) | ценно («не возвращать») | оставить кратко | CLAUDE.md | — |
| Известные грабли | смесь: часть в rules | разнести | rules/parser-and-hh, storage | P2 |
| Бэклог | не постоянный контекст | вынести | docs/ или memanto | P2 |
| Продуктовая стратегия | ценно, но объёмно | сжать | CLAUDE.md/docs | P3 |
| Команда агентов и оркестрация | жёсткая цепочка | адаптивная таблица | CLAUDE.proposed | P1 |
| Инструменты агентов (эмпирика) | reference-знание | вынести | docs/ или rules | P2 |
| Инструменты сессии | процедура | оставить кратко | CLAUDE.md | P3 |

## 9. Agents — карточки

Общее: у всех 5 добротные тела (~50 стр: ограничения / контекст / формат / «Автономный режим» с
ретраями и HELP_REQUEST). Пересечений ролей нет. Не задано: `effort`, `maxTurns`, `disallowedTools`,
`permissionMode`, `memory`, `isolation`. Точные правки — `agents/CHANGES.md`.

- **product-strategist** (opus, advisory). Работает: приоритизация/ICP/метрики, web-поиск.
  Опасно: полный Bash без ограничения. Лишнее: —. Нужны tools: **+ codegraph_explore, ToolSearch**
  (рассинхрон с собратьями). Модель opus — ок. permissionMode: plan. maxTurns: 15.
- **architect** (opus, advisory). Работает: дизайн, codegraph/context7/web. Опасно: Bash без
  ограничения. permissionMode: plan; effort: high; maxTurns: 20.
- **extension-engineer** (sonnet, пишет код). Работает: Edit/Write в стиле проекта, самопроверка.
  Опасно: может push (закрыть settings-ask). permissionMode: acceptEdits; maxTurns: 30.
- **qa-reviewer** (sonnet, advisory). Работает: npm test, регресс, ревью диффа. permissionMode: plan;
  maxTurns: 20. Опц. + context7.
- **security-auditor** (opus, advisory). Работает: секреты/host_permissions/CSV/юр-риск.
  permissionMode: plan; effort: high; maxTurns: 20. Дублируется скиллом `security-review` (намеренно
  — скилл для main-агента, агент для делегирования; оставить оба).

## 10. Оркестрация — адаптивная маршрутизация

Заменить обязательную цепочку `product-strategist→architect→engineer→qa→security` на выбор по типу
задачи (полная таблица — в `CLAUDE.proposed.md`):

| Тип | Путь | Параллельно? |
|---|---|---|
| Док-правка / мелкий фикс | сам → (опц.) qa | — |
| Правка parser/match | скилл hh-parser-check → qa | — |
| Нетривиальная фича | strategist → architect → engineer → qa → security | strategist‖architect можно совместить |
| Новый источник | скилл add-enrichment-source → qa → security | — |
| Релиз | скилл release → security | — |
| Ревью большого диффа | qa ‖ security (параллельно) | да |

Правила: main-агент делает механику сам; сабагент — когда нужна доменная глубина или независимый
второй взгляд; background-агент — для длинных изолированных задач (как текущий CSV-фикс в worktree);
worktree-isolation — когда правки не должны трогать основное дерево; Agent Teams (эксперим.) —
не рекомендуется для этого проекта (нужен env-флаг, known limitations, оверкилл для соло-разработки).

## 11. MCP и CLI-инструменты

| Инструмент | Режим | Scope | Нужен? | Риск | Проверка |
|---|---|---|---|---|---|
| codegraph 1.1.1 | MCP+CLI | user | да | индекс локален (`.codegraph/` gitignored) | `codegraph --help`, ✔ connected |
| context7 | MCP (HTTP) | user | да (доки MV3/API) | внешний, но только запрос доков | ✔ connected |
| memanto | CLI | project (leadradar-backend) | да | облако; может принять PII → политика | `memanto status` |
| Gmail/Drive/Canva/Figma/Calendar | MCP (HTTP) | user | **нет для проекта** | экспорт данных наружу | `claude mcp list` |

- **CodeGraph vs Read/Grep/LSP**: codegraph — для «как работает X / где вызывается / blast-radius»
  (одним запросом граф вызовов). Read/Grep/Glob — точечное чтение/поиск строк. Обязательного
  `codegraph` перед каждым grep не требуется — правило «сначала codegraph» уместно для навигации по
  незнакомому коду, а не для тривиального поиска строки. `codegraph sync` — после крупных правок.
  LSP (поддерживается через плагины `.lsp.json`) для vanilla-JS без типов даёт мало — не приоритет.
- **Context7**: подключён как HTTP-MCP (не требует ручного `ToolSearch` в этой конфигурации из
  main-сессии; в сабагентах deferred-тулы поднимаются через ToolSearch). Указывать library ID
  полезно для точности. Для MV3 Chrome API — уместен; для рыночных данных — веб-источники.
- **При недоступности**: codegraph → grep/Read; context7 → WebFetch офиц. доков; memanto → git/докам.

## 12. Memory — политика распределения

Сейчас: memanto (облако) ↔ `MEMORY.md` (авто-синк на старте, gitignored, 195 стр). Дублирование с
CLAUDE.md и git есть. Claude Code auto-memory (`autoMemoryEnabled`) — отдельный слой, сейчас не
сконфигурирован явно.

Предлагаемое распределение:

| Данные | Место |
|---|---|
| Постоянная политика/продуктовая истина | CLAUDE.md |
| Path-scoped правила | `.claude/rules/` |
| Повторяемые процедуры | Skills |
| Решения, неочевидные грабли, состояние проекта | memanto (→ MEMORY.md) |
| История изменений | git / CHANGELOG |
| Архитектурное ревью | docs/ |
| **ФИО/телефоны/email/ключи/cookie** | **НИГДЕ в памяти** (см. rules/pii-and-secrets) |

Гигиена: периодически прунить MEMORY.md (устаревшие «next-steps»), не дублировать в память то, что
уже в git/CLAUDE.md. Ошибочно сохранённое — удалять через memanto. Не включать subagent `memory:true`
без нужды (лишний persist).

## 13. Skills и Rules

**Есть:** `add-enrichment-source`, `hh-parser-check`, `release` — хорошие, доменные.
**Добавить:** `security-review`, `verify-extension` (см. `skills/`).
**Не создавать** (обосновано): `implement-feature`/`fix-bug` — это оркестрация, ей место в
CLAUDE-роутинге, а не в скилле; `parser-change` покрыт `hh-parser-check`; `release-extension`
покрыт `release`; `storage-migration` — разовая рискованная операция, делать по отдельному дизайну,
не шаблоном; `code-review` — встроенный `/code-review` (skill Claude Code), дублировать не нужно;
`product-discovery` — покрыт агентом product-strategist.

**Rules** (`.claude/rules/*.md` с `paths:` — подтверждено поддерживается): 7 файлов в `rules/`
выносят детальные правила из CLAUDE.md, грузятся только под свои пути → экономия контекста.

## 14. Hooks, permissions и sandbox

| Действие | Механизм |
|---|---|
| `git push` без гейта | permissions **ask** (user = гейт после security-auditor) |
| `git reset --hard` / `clean -fd` / force-push / `rm -rf` | permissions **deny** |
| Чтение `.env/*.pem/*.session/config.env` | permissions **deny** |
| Изменение `host_permissions` (manifest) | **ask** + опц. PreToolUse manifest-guard |
| Secret-scan перед commit | PreToolUse hook (`hooks/README §1`) + CI job |
| Поиск PII перед завершением | Stop hook / CI |
| Новые сетевые домены (curl/wget/npx) | **ask** |
| Установка пакетов | **ask** |
| `git diff --check` перед завершением | Stop hook (информативный) |
| Вывод cookie/токенов, запись PII в память | rules/pii-and-secrets (политика) + deny на секрет-файлы |

Конкретика — `settings/settings.proposed.json` и `hooks/README.md`. **sandbox** (`sandbox.enabled`)
поддерживается, но для соло-разработки на доверенной машине избыточен; deny/ask + hooks достаточно.
Хуки — включать по одному, после проверки (агрессивный hook ломает работу).

## 15. PII, секреты и юридические риски

**Технический факт:**
- Ключ Checko: `chrome.storage.local` (plaintext) + уходит в query-string Checko (данность API).
  **В логи не уходит** (проверено grep). В git/память/CSV/бэкап — не должен.
- Лиды (ФИО-«Кандидат» с hh, телефон/email из Checko): `chrome.storage.local`; экспорт в CSV/бэкап.
- CSV-инъекция во внешних полях — **известная уязвимость, в работе** (фоновая задача в worktree).
- `funnelStats_*`: только числа, без PII (подтверждено security-auditor).
- MEMORY.md/`.codegraph/` gitignored; секретов в истории нет (проверено `git log`).

**Продуктовый риск (решение Е):** data co-op без явного согласия пользователей; cookie-based доступ
к hh.ru; централизованное хранение ПДн.

**Юридический вопрос (профильному юристу, НЕ аудитору):** ToS hh.ru, 152-ФЗ (оператор ПДн),
законность источника данных при масштабировании. Это флаг риска, не юридическое заключение.

## 16. Тестирование

Покрыто: `match` (14) + `canary` (7) = 21, чистый node, CI на push/PR + `node --check`.
**Не покрыто:** parsing Checko `/company`, CSV (в т.ч. инъекция), backup/import, гонка `leads`,
resume/checkpoint, сетевые ошибки/лимиты, смена вёрстки hh (частично canary). Тесты дублируют
логику вручную (не импорт `content.js`) — риск дрейфа.
**Рекомендации:** добавлять тест вместе с фиксом области; вынести `matchRole` в общий модуль
(single source) чтобы тест импортировал, а не дублировал; smoke расширения через CDP/Playwright —
опционально, если не переусложняет. DoD по типам задач — `rules/tests.md`. **Node-тесты ≠ «работает»**
— нужен ручной прогон в Chrome (скилл `verify-extension`).

## 17. Контекст и стоимость

Постоянная нагрузка на сессию: CLAUDE.md 21.6 КБ + MEMORY.md 23 КБ + frontmatter агентов при
делегировании + MCP-схемы. Меры: ужать CLAUDE.md (→72 стр), вынести детали в path-scoped rules
(грузятся по нужде), прунить MEMORY.md, адаптивная оркестрация (меньше холодных стартов агентов),
`maxTurns` на агентах, advisory read-only (`plan`) чтобы не тратить turns на правки. Дешёвая модель
(sonnet/haiku) — для механических под-задач; opus/effort:high — для judgment (strategy/security/
architecture). Параллелить независимые ревью (qa ‖ security). Не гонять всю пятёрку без нужды.

## 18. Целевая архитектура

```
CLAUDE.md (тонкий)  ── продуктовая истина, адаптивная маршрутизация, DoD, запреты-возврата
  ├── .claude/rules/*.md         (path-scoped детали: mv3, storage, parser, checko, pii, tests, release)
  ├── .claude/skills/*/SKILL.md  (add-enrichment-source, hh-parser-check, release, +security-review, +verify-extension)
  ├── .claude/agents/*.md        (5 агентов + maxTurns/permissionMode; product-strategist +codegraph/ToolSearch)
  ├── .claude/settings.json      (allow + ask + deny; push=ask, destructive=deny, секрет-файлы=deny)
  ├── .claude/hooks/             (опц.: secret-scan, manifest-guard, diff-check — по одному)
  ├── memanto                    (решения/грабли/состояние; НИКОГДА PII)
  └── CI                         (npm test + node --check + secret-scan job)
```

## 19. Предлагаемая структура файлов (создано)

```
docs/CLAUDE_CODE_AUDIT_2026.md            ← этот отчёт
docs/claude-code-proposal/
  CLAUDE.proposed.md                      ← тонкий CLAUDE.md (72 стр)
  settings/settings.proposed.json         ← allow/ask/deny
  hooks/README.md                         ← secret-scan / manifest-guard / diff-check (не включены)
  rules/extension-mv3.md
  rules/storage-and-concurrency.md
  rules/parser-and-hh.md
  rules/checko-api.md
  rules/pii-and-secrets.md
  rules/tests.md
  rules/release.md
  skills/security-review/SKILL.md
  skills/verify-extension/SKILL.md
  agents/CHANGES.md                        ← точные frontmatter-дельты (не ре-райт тел)
```
Не создано осознанно: полные ре-райты 5 агентов (тела хороши — только frontmatter-дельты);
skills implement-feature/fix-bug/parser-change/release-extension/storage-migration/code-review/
product-discovery (обоснование — раздел 13).

## 20. Точные изменения (по файлам)

1. `.claude/settings.json` ← содержимое `settings/settings.proposed.json` (добавить ask/deny).
2. `.claude/agents/product-strategist.md` frontmatter: `tools:` **+ ToolSearch,
   mcp__codegraph__codegraph_explore**; `+ effort: high, maxTurns: 15, permissionMode: plan`.
3. `.claude/agents/{architect,qa-reviewer,security-auditor}.md`: `+ maxTurns`, `permissionMode: plan`
   (+ `effort: high` для architect/security). См. `agents/CHANGES.md`.
4. `.claude/agents/extension-engineer.md`: `+ maxTurns: 30, permissionMode: acceptEdits`.
5. `CLAUDE.md` ← сжать до `CLAUDE.proposed.md`; убрать коэрсив-язык; детали → rules.
6. Создать `.claude/rules/*.md` (7) из `rules/`.
7. Создать `.claude/skills/{security-review,verify-extension}/` из `skills/`.
8. CI: добавить step secret-scan (grep-паттерны) + `git diff --check`.
9. (Отдельным решением, не аудитом) гонка `leads` — по дизайну из P1-1.
10. Отключить неиспользуемые user-MCP (Gmail/Drive/Canva…) на время работы над проектом — по
    решению Е.

## 21. План внедрения (безопасный порядок)

1. **Сначала обратимое,低-риск:** создать rules/ и 2 skills (не ломают ничего) → перезапуск CC.
2. Сжать CLAUDE.md (сверить, что перенесённое живёт в rules) → 1 сессия проверки.
3. Применить `settings.json` ask/deny → протестировать, что рабочие команды не заблокированы.
4. Правки frontmatter агентов (+maxTurns/permissionMode/product-strategist tools) → перезапуск CC,
   прогнать одного агента для проверки.
5. Hooks — включать по одному, после ручной проверки (`hooks/README`).
6. CI secret-scan job.
7. Гонка `leads` — отдельная задача с дизайном и тестом.
Каждый шаг — коммит, откат = `git revert`. Ничего разрушительного.

## 22. Выполненные проверки

- `git status --short --branch`, `git log -5`, `git diff --stat` → ветка master в синке, дерево чисто.
- `claude --version`→2.1.187, `node`→v24.15.0, `npm`→11.12.1, `git`→2.50.1, `codegraph`→1.1.1,
  `memanto`/`npx` присутствуют.
- `find .claude`, `cat .claude/settings.json`, `.github/workflows/test.yml`, `git ls-files .claude`.
- `claude mcp list` → codegraph/context7 + claude.ai-коннекторы.
- frontmatter всех 5 агентов + 3 скиллов.
- `grep` гонки `leads`, PII/секретов в логах (пусто), checkoKey usage, `.gitignore`.
- `npm test` → 21/21; `npm run build` → zip ✔; `git diff --check` чисто.
- claude-code-guide (сабагент) → матрица возможностей v2.1.187 по офиц. докам.

## 23. Что не удалось / не стал проверять

- **`~/.claude.json` (user-config) не дампил** — может содержать секреты/токены MCP; проверял
  только `claude mcp list` (имена/статусы).
- **Гонка `leads` — статический анализ, не runtime-репро** (не воспроизводил interleaving вживую).
- **Hooks не тестировал вживую** — предложения описаны, не включены.
- **Матрица возможностей** — по докам через сабагента; отдельные детали (`/run` как built-in,
  точная глубина `@import`, поле `if` в hooks) помечены как «не подтверждено» — проверить на
  реальной конфигурации перед закреплением.
- **Реальную загрузку расширения в Chrome** не делал (аудит среды, не продукта).
- **Содержимое worktree фоновой задачи** не смотрел (чужая изолированная сессия).

## 24. Финальный go/no-go

**GO** на поэтапное внедрение предложений из `docs/claude-code-proposal/` по плану раздела 21,
начиная с обратимых (rules, skills, сжатие CLAUDE.md), затем settings ask/deny, затем frontmatter
агентов, затем — по одному — hooks и CI-job.

**Продуктовый код в рамках аудита НЕ изменён.** Гонка `leads` и CSV-инъекция — отдельными задачами
(CSV уже в работе в фоновом worktree).

**Требует решения Е:** (1) применять ли settings ask/deny сейчас; (2) отключить ли лишние user-MCP;
(3) когда брать гонку `leads`; (4) юридическая консультация по hh/152-ФЗ до масштабирования.
