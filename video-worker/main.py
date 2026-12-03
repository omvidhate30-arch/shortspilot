import os, re, subprocess, tempfile, shutil
from pathlib import Path
import imageio_ffmpeg
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

ORIGINS = [x.strip() for x in os.getenv('ALLOWED_ORIGINS', 'https://shortspilot.in,https://www.shortspilot.in,http://localhost:5173').split(',') if x.strip()]
MAX_BYTES = int(os.getenv('MAX_UPLOAD_BYTES', str(300 * 1024 * 1024)))
TIMEOUT = int(os.getenv('EDIT_TIMEOUT_SECONDS', '1800'))
app = FastAPI(title='ShortsPilot Video Editor Worker', version='1.1.0')
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_credentials=False, allow_methods=['GET','POST','OPTIONS'], allow_headers=['Content-Type'])

def run_ffmpeg(args, timeout=TIMEOUT):
    result = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), *args], capture_output=True, text=True, timeout=timeout)
    if result.returncode:
        raise RuntimeError((result.stderr or result.stdout or 'FFmpeg processing failed')[-2500:])
    return result

def media_duration(path):
    result = run_ffmpeg(['-hide_banner', '-i', str(path), '-f', 'null', '-'], timeout=90)
    # FFmpeg reports media duration on stderr even when the null output has no frames.
    match = re.search(r'Duration: (\d+):(\d+):(\d+(?:\.\d+)?)', result.stderr)
    if not match:
        # A normal probe exits non-zero because no output was selected; handled by caller fallback.
        raise RuntimeError('Could not read video duration.')
    h, m, s = match.groups()
    return int(h) * 3600 + int(m) * 60 + float(s)

@app.get('/health')
def health():
    return {'ok': True, 'service': 'shortspilot-video-worker', 'engine': 'ffmpeg'}

@app.post('/edit')
async def edit(request: Request, file: UploadFile = File(...), threshold: str = Form('0.04')):
    origin = request.headers.get('origin')
    if origin and origin not in ORIGINS:
        raise HTTPException(403, 'Origin is not allowed.')
    try:
        value = float(threshold)
    except ValueError:
        raise HTTPException(400, 'Invalid silence threshold.')
    if not 0.005 <= value <= 0.2:
        raise HTTPException(400, 'Threshold must be between 0.005 and 0.2.')
    suffix = Path(file.filename or 'input.mp4').suffix.lower()
    if suffix not in {'.mp4', '.mov', '.m4v', '.webm', '.mkv'}:
        raise HTTPException(415, 'Upload MP4, MOV, WebM or MKV.')
    persistent_path = None
    try:
        with tempfile.TemporaryDirectory(prefix='sp-edit-') as work:
            workdir = Path(work)
            source = workdir / f'input{suffix}'
            total = 0
            with source.open('wb') as out:
                while True:
                    chunk = await file.read(1024 * 1024)
                    if not chunk:
                        break
                    total += len(chunk)
                    if total > MAX_BYTES:
                        raise HTTPException(413, 'Video exceeds the upload size limit.')
                    out.write(chunk)
            if total < 1024:
                raise HTTPException(400, 'Video file is empty or too small.')

            # Convert the UI's linear audio threshold to dBFS for FFmpeg silencedetect.
            import math
            threshold_db = 20 * math.log10(value)
            detect = subprocess.run(
                [imageio_ffmpeg.get_ffmpeg_exe(), '-hide_banner', '-i', str(source),
                 '-af', f'silencedetect=noise={threshold_db:.2f}dB:d=0.20', '-f', 'null', '-'],
                capture_output=True, text=True, timeout=TIMEOUT
            )
            log = (detect.stderr or '') + (detect.stdout or '')
            duration_match = re.search(r'Duration: (\d+):(\d+):(\d+(?:\.\d+)?)', log)
            if not duration_match:
                raise HTTPException(422, 'Could not read this video. Try an MP4 with an audio track.')
            h, m, sec = duration_match.groups()
            duration = int(h) * 3600 + int(m) * 60 + float(sec)
            silence_starts = [float(x) for x in re.findall(r'silence_start: ([0-9.]+)', log)]
            silence_ends = [float(x) for x in re.findall(r'silence_end: ([0-9.]+)', log)]

            # Keep the speaking/non-silent ranges, with a small safety margin at each cut.
            silences = []
            for i, start in enumerate(silence_starts):
                end = silence_ends[i] if i < len(silence_ends) else duration
                silences.append((max(0.0, start), min(duration, end)))
            speech = []
            cursor = 0.0
            for start, end in silences:
                if start > cursor:
                    a, b = max(0.0, cursor - 0.20), min(duration, start + 0.20)
                    if b - a >= 0.15:
                        speech.append((a, b))
                cursor = max(cursor, end)
            if cursor < duration:
                a, b = max(0.0, cursor - 0.20), duration
                if b - a >= 0.15:
                    speech.append((a, b))
            # If there is no detectable speech, preserve the original rather than return an empty clip.
            if not speech:
                speech = [(0.0, duration)]

            segment_paths = []
            for index, (start, end) in enumerate(speech):
                segment = workdir / f'segment-{index:04d}.mp4'
                run_ffmpeg([
                    '-y', '-ss', f'{start:.3f}', '-to', f'{end:.3f}', '-i', str(source),
                    '-map', '0:v:0', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'veryfast',
                    '-crf', '23', '-c:a', 'aac', '-movflags', '+faststart', str(segment)
                ])
                segment_paths.append(segment)
            output = workdir / 'edited.mp4'
            concat_file = workdir / 'concat.txt'
            concat_file.write_text(''.join(f"file '{p.as_posix()}'\n" for p in segment_paths), encoding='utf-8')
            run_ffmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', str(concat_file),
                        '-c', 'copy', '-movflags', '+faststart', str(output)])
            persistent = tempfile.NamedTemporaryFile(prefix='sp-result-', suffix='.mp4', delete=False)
            persistent.close()
            persistent_path = persistent.name
            shutil.copyfile(output, persistent_path)
        from starlette.background import BackgroundTask
        return FileResponse(persistent_path, media_type='video/mp4', filename='shortspilot-edited.mp4',
                            background=BackgroundTask(lambda: os.path.exists(persistent_path) and os.remove(persistent_path)))
    except HTTPException:
        if persistent_path and os.path.exists(persistent_path):
            os.remove(persistent_path)
        raise
    except subprocess.TimeoutExpired:
        if persistent_path and os.path.exists(persistent_path):
            os.remove(persistent_path)
        raise HTTPException(504, 'Video processing timed out. Try a shorter video.')
    except Exception as exc:
        if persistent_path and os.path.exists(persistent_path):
            os.remove(persistent_path)
        print('Video processing failed:', str(exc)[-2500:])
        raise HTTPException(500, 'Video could not be processed. Try a supported MP4 file.')
    finally:
        await file.close()
