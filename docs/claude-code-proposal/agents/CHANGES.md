# Предлагаемые изменения агентов (точные frontmatter-дельты)

Тела агентов (`.claude/agents/*.md`) хорошо построены (ограничения, «Автономный режим»,
ретраи-до-3, HELP_REQUEST) — переписывать их не нужно. Ниже — только точечные правки frontmatter,
подтверждённые как поддерживаемые в Claude Code 2.1.x. Применять руками.

Общий принцип: **advisory-агенты не должны иметь возможности писать/пушить**, и у всех нужен
потолок `maxTurns` (защита от неограниченной стоимости). Технический запрет push/destructive —
на уровне проектного `settings.json` (deny/ask), он распространяется и на сабагентов; frontmatter
дополняет его `permissionMode`/`disallowedTools`.

## architect (advisory, opus)
```diff
  model: opus
+ effort: high
+ maxTurns: 20
+ permissionMode: plan        # advisory: не применяет правки
```
Bash оставить (нужен для codegraph/memanto CLI), но `plan`-режим не даёт писать файлы.

## extension-engineer (пишет код, sonnet)
```diff
  model: sonnet
+ maxTurns: 30
+ permissionMode: acceptEdits # правит extension/, но push/install — под ask из settings
```
Оставить Edit/Write. Push/destructive блокирует проектный settings (ask/deny).

## product-strategist (advisory, opus) — САМАЯ ВАЖНАЯ ПРАВКА
```diff
- tools: Read, Grep, Glob, Bash, WebSearch, WebFetch
+ tools: Read, Grep, Glob, Bash, ToolSearch, mcp__codegraph__codegraph_explore, WebSearch, WebFetch
  model: opus
+ effort: high
+ maxTurns: 15
+ permissionMode: plan
```
Причина: тело/оркестрация ждут сверки с кодом (codegraph) и deferred-тулов (ToolSearch) — сейчас
их нет, агент рассинхронен с собратьями. context7 ему не нужен (не про доки библиотек).

## qa-reviewer (advisory, sonnet)
```diff
  model: sonnet
+ maxTurns: 20
+ permissionMode: plan        # ревьюит, не правит продовый код
```
Опционально добавить context7 (сверка API-формата при ревью парсеров), если понадобится.

## security-auditor (advisory, opus)
```diff
  model: opus
+ effort: high
+ maxTurns: 20
+ permissionMode: plan
```

## ПРИМЕНЕНО (2026-07-23)

Для advisory-агентов (architect, product-strategist, qa-reviewer, security-auditor) выбран
`disallowedTools: [Edit, Write, NotebookEdit]`, а НЕ `permissionMode: plan` — потому что им нужен
Bash для проверок (`npm test`, `git grep`, codegraph/memanto CLI), а `plan` его бы заблокировал.
Запрет записи файлов + `deny`/`ask` в settings.json (push/destructive) = advisory технически не
пишет и не пушит. extension-engineer оставлен с Edit/Write + `permissionMode: acceptEdits`.

## Примечание про permissionMode: plan
`plan` не даёт агенту применять правки (advisory-роль соблюдается технически, а не только в
промпте). Если на практике `plan` мешает advisory-агенту читать/гонять Bash-проверки — заменить на
`disallowedTools: ["Edit","Write","NotebookEdit"]` (оставляет чтение и Bash, запрещает запись файлов).
Проверить на одной сессии перед закреплением.
