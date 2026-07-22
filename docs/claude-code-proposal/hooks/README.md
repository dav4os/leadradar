# Hooks — предложения (НЕ включены)

Ниже — технические проверки для критичных действий. Они **описаны, но не включены**: hook,
блокирующий не то, ломает нормальную работу и может повредить состояние. Включать по одному,
после ручной проверки на одной сессии.

Формат (Claude Code 2.1.x): в `settings.json` → `hooks` → событие (`PreToolUse`/`PostToolUse`/`Stop`)
→ `matcher` (имя инструмента) → `command`. Скрипт получает JSON вызова на stdin. **exit code 2
блокирует** действие (stderr показывается модели), exit 0 — разрешает. Скрипты кладём в
`.claude/hooks/` и `chmod +x`.

## 1. Secret-scan перед коммитом (PreToolUse: Bash git commit)

Гейтит `git commit`, если в staged-диффе есть похожее на ключ/секрет. Цель — чтобы ключ Checko
или cookie hh случайно не попали в репозиторий.

`.claude/hooks/secret-scan.sh`:
```bash
#!/usr/bin/env bash
# Блокирует коммит при подозрении на секрет в staged-диффе.
staged=$(git diff --cached -U0 2>/dev/null)
if printf '%s' "$staged" | grep -nEi \
  '(api[_-]?key|secret|token|authorization|bearer|-----BEGIN|checkoKey["\x27: ]|sessionid=|hhtoken)' \
  >/dev/null; then
  echo "БЛОК: в staged-диффе найден паттерн, похожий на секрет. Проверь и убери, либо коммить вручную." >&2
  exit 2
fi
exit 0
```
settings.json:
```json
{ "hooks": { "PreToolUse": [
  { "matcher": "Bash", "hooks": [
    { "type": "command", "command": ".claude/hooks/secret-scan.sh" } ] } ] } }
```
> Скрипт сам проверяет, что это `git commit` (через staged-дифф), поэтому срабатывает только когда
> есть staged-изменения. Для точности можно матчить по содержимому команды внутри скрипта.

## 2. Предупреждение об изменении host_permissions (PreToolUse: Edit/Write manifest)

Не блокирует, а печатает напоминание, если правится `extension/manifest.json` — на случай тихого
расширения `host_permissions`. Дополняет `ask` из `settings.proposed.json`.

`.claude/hooks/manifest-guard.sh` — читает JSON вызова, если путь = manifest.json и в новом
содержимом появляется хост, которого нет в старом → `exit 2` с пояснением; иначе `exit 0`.
(Расширение доступов — красный флаг из CLAUDE.md; сужение — ок.)

## 3. git diff --check перед завершением (Stop hook)

На событие `Stop` прогнать `git diff --check` (конфликт-маркеры/битый whitespace) и, если грязно,
вернуть модели предупреждение. Не блокирующий, информативный.

## Что НЕ делать хуком

- Не блокировать `git push` хуком «жёстко» — гейт push реализован через `ask` в permissions
  (пользователь подтверждает после security-auditor). Хук не знает, прошёл ли аудит.
- Не запускать в хуке долгие/сетевые операции — хуки синхронные, затормозят каждый вызов.
- Не удалять и не переписывать файлы из хука.

## Альтернатива — git-native pre-commit

Тот же secret-scan можно поставить как обычный git `pre-commit` hook (вне Claude Code) — тогда он
защищает и ручные коммиты. Дублирование с CI (secret-scan job) — желательно.
