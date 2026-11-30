import os
import tempfile
import subprocess
import time
from collections import defaultdict, deque
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from faster_whisper import WhisperModel
from starlette.concurrency import run_in_threadpool

APP_ORIGINS = [
    item.strip()
    for item in os.getenv(
        "ALLOWED_ORIGINS",
        "https://shortspilot.in,https://www.shortspilot.in,http://localhost:5173"
    ).split(",")
    if item.strip()
]
MAX_UPLOAD_BYTES = int(os.getenv("MAX_UPLOAD_BYTES", str(300 * 1024 * 1024)))
MODEL_SIZE = os.getenv("WHISPER_MODEL", "small")
MODEL_DEVICE = os.getenv("WHISPER_DEVICE", "cpu")
MODEL_COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
RATE_LIMIT_PER_HOUR = int(os.getenv("RATE_LIMIT_PER_HOUR", "8"))

app = FastAPI(title="ShortsPilot Whisper Worker", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=APP_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type"],
)

_model: Optional[WhisperModel] = None
_requests = defaultdict(deque)


def get_model() -> WhisperModel:
    global _model
    if _model is None:
        _model = WhisperModel(
            MODEL_SIZE,
            device=MODEL_DEVICE,
            compute_type=MODEL_COMPUTE_TYPE,
        )
    return _model


def enforce_rate_limit(ip: str) -> None:
    now = time.time()
    queue = _requests[ip]
    while queue and now - queue[0] > 3600:
        queue.popleft()
    if len(queue) >= RATE_LIMIT_PER_HOUR:
        raise HTTPException(status_code=429, detail="Hourly transcription limit reached. Try again later.")
    queue.append(now)


def transcribe_video(video_path: str) -> dict:
    model = get_model()
    segments, info = model.transcribe(
        video_path,
        beam_size=3,
        vad_filter=True,
        word_timestamps=False,
        condition_on_previous_text=False,
    )
    output = []
    full_text = []
    for segment in segments:
        text = (segment.text or "").strip()
        if not text:
            continue
        start = max(0.0, float(segment.start))
        end = max(start, float(segment.end))
        output.append({
            "start": round(start, 2),
            "end": round(end, 2),
            "text": text[:1000],
        })
        full_text.append(text)
        if len(output) >= 1200:
            break

    return {
        "text": " ".join(full_text)[:45000],
        "segments": output,
        "language": getattr(info, "language", "") or "",
        "language_probability": round(float(getattr(info, "language_probability", 0) or 0), 4),
        "model": MODEL_SIZE,
    }


@app.get("/health")
async def health():
    return {
        "ok": True,
        "service": "shortspilot-whisper",
        "model": MODEL_SIZE,
        "device": MODEL_DEVICE,
    }


@app.post("/transcribe")
async def transcribe(request: Request, file: UploadFile = File(...)):
    origin = request.headers.get("origin")
    if origin and origin not in APP_ORIGINS:
        raise HTTPException(status_code=403, detail="Origin is not allowed.")

    client_ip = request.client.host if request.client else "unknown"
    enforce_rate_limit(client_ip)

    filename = (file.filename or "video").lower()
    allowed_extensions = {".mp4", ".mov", ".m4v", ".webm", ".mkv", ".mp3", ".wav", ".m4a", ".aac"}
    if Path(filename).suffix not in allowed_extensions:
        raise HTTPException(status_code=415, detail="Unsupported file type. Upload MP4, MOV, WebM, MKV or audio.")

    suffix = Path(filename).suffix or ".mp4"
    temp_path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as temp:
            temp_path = temp.name
            total = 0
            while True:
                chunk = await file.read(1024 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_UPLOAD_BYTES:
                    raise HTTPException(status_code=413, detail="Video is too large for transcription.")
                temp.write(chunk)

        if total < 1024:
            raise HTTPException(status_code=400, detail="Uploaded file is empty or too small.")

        # faster-whisper/FFmpeg decodes the audio stream from the uploaded media.
        result = await run_in_threadpool(transcribe_video, temp_path)
        return result

    except HTTPException:
        raise
    except Exception as exc:
        print(f"Whisper transcription failed: {type(exc).__name__}: {exc}")
        raise HTTPException(
            status_code=500,
            detail="Whisper could not process this media. Try MP4 (H.264/AAC) or a smaller file."
        )
    finally:
        await file.close()
        if temp_path and os.path.exists(temp_path):
            os.remove(temp_path)
