"""
LeadRadar — Scherlok Bridge Service
====================================
Локальный сервис: принимает ОГРН компании → спрашивает Шерлок-бот в Telegram →
возвращает телефоны, email и имя директора как JSON.

Запуск:
  python service.py

Требования:
  pip install fastapi uvicorn pyrogram tgcrypto
  Заполни config.env (скопируй из config.example.env)
"""

import asyncio
import os
import re
import sys
from contextlib import asynccontextmanager
from pathlib import Path

# ── загрузка конфига ──────────────────────────────────────────────────────────
_env = Path(__file__).parent / "config.env"
if _env.exists():
    for line in _env.read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, _, v = line.partition("=")
            os.environ.setdefault(k.strip(), v.strip())

TG_API_ID       = int(os.environ.get("TG_API_ID", "0"))
TG_API_HASH     = os.environ.get("TG_API_HASH", "")
SCHERLOK_BOT    = os.environ.get("SCHERLOK_BOT", "")   # @username без @
PORT            = int(os.environ.get("PORT", "8765"))
COLLECT_SECS    = float(os.environ.get("COLLECT_SECS", "4"))   # сколько ждём доп. сообщений
REQUEST_TIMEOUT = float(os.environ.get("REQUEST_TIMEOUT", "20"))

if not TG_API_ID or not TG_API_HASH or not SCHERLOK_BOT:
    print("❌  Заполни config.env: TG_API_ID, TG_API_HASH, SCHERLOK_BOT")
    sys.exit(1)

# ── импорты (проверяем наличие) ───────────────────────────────────────────────
try:
    from fastapi import FastAPI, HTTPException
    from fastapi.middleware.cors import CORSMiddleware
    import uvicorn
    from pyrogram import Client, filters
    from pyrogram.types import Message
    from pydantic import BaseModel
except ImportError as e:
    print(f"❌  Не установлены зависимости: {e}")
    print("   Запусти: pip install fastapi uvicorn pyrogram tgcrypto")
    sys.exit(1)

# ── состояние ─────────────────────────────────────────────────────────────────
tg_client: Client = None
_lock = asyncio.Lock()            # один запрос к Шерлоку за раз
_response_event: asyncio.Event | None = None
_collected: list[str] = []        # сообщения от Шерлока

# ── парсер ответа Шерлока ─────────────────────────────────────────────────────
_PHONE_RE  = re.compile(r'(?:\+7|8)[\s\-]?\(?\d{3}\)?[\s\-]?\d{3}[\s\-]?\d{2}[\s\-]?\d{2}')
_EMAIL_RE  = re.compile(r'[\w.\-]+@[\w.\-]+\.\w{2,}')
_FIO_RE    = re.compile(
    r'(?:Руков|Директор|Генеральный|ФИО|Руководитель)[^\n:]*[:\s]+([А-ЯЁ][а-яё]+'
    r'\s+[А-ЯЁ][а-яё]+(?:\s+[А-ЯЁ][а-яё]+)?)'
)

def _normalize_phone(raw: str) -> str:
    d = re.sub(r'\D', '', raw)
    if len(d) == 11:
        return '+7' + d[1:]
    if len(d) == 10:
        return '+7' + d
    return raw

def parse_scherlok(text: str) -> dict:
    phones = list({_normalize_phone(p) for p in _PHONE_RE.findall(text)})
    emails = list(set(_EMAIL_RE.findall(text)))
    fio_m  = _FIO_RE.search(text)
    director = fio_m.group(1).strip() if fio_m else ""
    return {"phones": phones, "emails": emails, "director": director, "raw": text}

# ── Pyrogram: слушаем ответы Шерлока ─────────────────────────────────────────
def _make_handler(app_tg: Client):
    @app_tg.on_message(filters.user(SCHERLOK_BOT) & filters.incoming)
    async def _on_scherlok(client: Client, message: Message):
        text = message.text or message.caption or ""
        _collected.append(text)
        if _response_event and not _response_event.is_set():
            _response_event.set()

# ── FastAPI lifespan (запуск/остановка Telegram клиента) ─────────────────────
@asynccontextmanager
async def lifespan(app):
    global tg_client
    tg_client = Client(
        "leadradar_scherlok",
        api_id=TG_API_ID,
        api_hash=TG_API_HASH,
        workdir=str(Path(__file__).parent),
    )
    _make_handler(tg_client)
    await tg_client.start()
    me = await tg_client.get_me()
    print(f"✅  Telegram авторизован как @{me.username or me.first_name}")
    print(f"✅  Шерлок-бот: @{SCHERLOK_BOT}")
    print(f"✅  Сервис готов → http://localhost:{PORT}")
    yield
    await tg_client.stop()

# ── FastAPI app ───────────────────────────────────────────────────────────────
app = FastAPI(title="LeadRadar Scherlok Bridge", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["POST", "GET"],
    allow_headers=["*"],
)

class EnrichRequest(BaseModel):
    ogrn: str
    company: str = ""

class EnrichResponse(BaseModel):
    phones: list[str]
    emails: list[str]
    director: str
    raw: str
    ok: bool

@app.get("/health")
async def health():
    return {"ok": True, "bot": SCHERLOK_BOT}

@app.post("/enrich", response_model=EnrichResponse)
async def enrich(req: EnrichRequest):
    global _response_event, _collected

    ogrn = req.ogrn.strip()
    if not ogrn or not re.fullmatch(r'\d{13,15}', ogrn):
        raise HTTPException(400, "ОГРН должен содержать 13–15 цифр")

    async with _lock:                       # один запрос за раз
        _collected = []
        _response_event = asyncio.Event()

        # отправляем ОГРН Шерлоку
        try:
            await tg_client.send_message(SCHERLOK_BOT, ogrn)
        except Exception as e:
            raise HTTPException(502, f"Не удалось отправить сообщение Шерлоку: {e}")

        # ждём первый ответ
        try:
            await asyncio.wait_for(_response_event.wait(), timeout=REQUEST_TIMEOUT)
        except asyncio.TimeoutError:
            _response_event = None
            return EnrichResponse(phones=[], emails=[], director="", raw="timeout", ok=False)

        # ждём ещё COLLECT_SECS — Шерлок иногда шлёт несколько сообщений
        await asyncio.sleep(COLLECT_SECS)
        _response_event = None

        full_text = "\n\n".join(_collected)
        parsed = parse_scherlok(full_text)
        return EnrichResponse(ok=True, **parsed)

# ── точка входа ───────────────────────────────────────────────────────────────
if __name__ == "__main__":
    uvicorn.run("service:app", host="127.0.0.1", port=PORT, reload=False)
