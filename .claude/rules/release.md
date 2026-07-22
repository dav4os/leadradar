---
description: Релиз LeadRadar — версия, changelog, сборка, push-гейт
paths: ["extension/manifest.json", "package.json", "CHANGELOG.md", "build.sh"]
---

# Релиз

Источник версии — `extension/manifest.json`. Синхронно бампать `package.json`. Заметное изменение
= строка в `CHANGELOG.md` + бамп версии.

## SemVer-ориентир

- **patch** (x.y.Z): фикс без изменения поведения UI/доступов.
- **minor** (x.Y.0): новая фича ИЛИ удаление фичи ИЛИ изменение `host_permissions` (видно
  пользователю при обновлении). Пример: 1.11.0 — удаление Сигналов/Тендеров + Scherlok.
- **major**: несовместимое изменение схемы storage/бэкапа.

## Порядок

1. Бамп `manifest.json` + `package.json`; при желании — версионные метки в CLAUDE.md/README.
2. Запись в `CHANGELOG.md` (что и зачем).
3. `npm test` зелёный.
4. **security-auditor — обязательный гейт перед `git push`** (скан секретов/PII, проверка
   host_permissions, CSV).
5. Сборка: `npm run build` → `dist/leadradar_extension_v<версия>.zip` (gitignored).
6. Push — по явному «го» Е (в settings — `ask` на `git push`).

Автоматизация шагов 1-2 и 5 — скилл `release`.
