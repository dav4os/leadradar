---
description: MV3-ограничения расширения LeadRadar
paths: ["extension/**"]
---

# MV3 — жёсткие ограничения

- **Service worker не persistent** — засыпает. Никакого in-memory состояния между вызовами:
  всё через `chrome.storage.local`.
- **Нет `eval`, нет remote code** — вся логика статична в бандле. Не добавляй динамическую загрузку.
- **CORS/сеть:** любой внешний `fetch` — только на домены из `host_permissions` манифеста
  (сейчас `https://*.hh.ru/*`, `https://api.checko.ru/*`). Новый домен = правка манифеста =
  требует явного обоснования (расширение доступов — красный флаг; сужение — ок).
- **content.js изолирован** от page-context страницы — обмен с sidepanel только через
  `chrome.runtime`-сообщения и `chrome.storage`.
- **Side Panel API** — весь UI в `sidepanel.html/js`. Динамическая версия в шапке — `#verLine`
  из `chrome.runtime.getManifest().version`.
- unpacked-расширение грузить из папки `extension/`, не из корня репозитория.
- Стиль: vanilla JS, без фреймворков и сборки-транспиляции. Матчи существующий код.
