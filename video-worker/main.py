import os, subprocess, tempfile
from pathlib import Path
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

ORIGINS = [x.strip() for x in os.getenv('ALLOWED_ORIGINS', 'https://shortspilot.in,https://www.shortspilot.in,http://localhost:5173').split(',') if x.strip()]
MAX_BYTES = int(os.getenv('MAX_UPLOAD_BYTES', str(300 * 1024 * 1024)))
app = FastAPI(title='ShortsPilot Auto-Editor Worker', version='1.0.0')
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_credentials=False, allow_methods=['GET','POST','OPTIONS'], allow_headers=['Content-Type'])

@app.get('/health')
def health(): return {'ok': True, 'service': 'shortspilot-auto-editor'}

@app.post('/edit')
async def edit(request: Request, file: UploadFile = File(...), threshold: str = Form('0.04')):
    origin = request.headers.get('origin')
    if origin and origin not in ORIGINS: raise HTTPException(403, 'Origin is not allowed.')
    try: value = float(threshold)
    except ValueError: raise HTTPException(400, 'Invalid silence threshold.')
    if not 0.005 <= value <= 0.2: raise HTTPException(400, 'Threshold must be between 0.005 and 0.2.')
    suffix = Path(file.filename or 'input.mp4').suffix.lower()
    if suffix not in {'.mp4','.mov','.m4v','.webm','.mkv'}: raise HTTPException(415, 'Upload MP4, MOV, WebM or MKV.')
    with tempfile.TemporaryDirectory(prefix='sp-edit-') as work:
        source = Path(work) / f'input{suffix}'
        output = Path(work) / 'edited.mp4'
        total = 0
        try:
            with source.open('wb') as out:
                while True:
                    chunk = await file.read(1024 * 1024)
                    if not chunk: break
                    total += len(chunk)
                    if total > MAX_BYTES: raise HTTPException(413, 'Video exceeds the upload size limit.')
                    out.write(chunk)
            if total < 1024: raise HTTPException(400, 'Video file is empty or too small.')
            cmd = ['auto-editor', str(source), '--output', str(output), '--edit', f'audio:threshold={value}', '--margin', '0.2sec']
            result = subprocess.run(cmd, capture_output=True, text=True, timeout=int(os.getenv('EDIT_TIMEOUT_SECONDS','1800')))
            if result.returncode != 0 or not output.exists():
                print('Auto-Editor failed:', (result.stderr or result.stdout)[-1500:])
                raise HTTPException(500, 'Auto-Editor could not process this video. Try a supported MP4 file.')
            # FileResponse streams before TemporaryDirectory cleanup via background response lifecycle.
            from starlette.background import BackgroundTask
            import shutil
            persistent = tempfile.NamedTemporaryFile(prefix='sp-result-', suffix='.mp4', delete=False)
            persistent.close(); shutil.copyfile(output, persistent.name)
            return FileResponse(persistent.name, media_type='video/mp4', filename='shortspilot-edited.mp4', background=BackgroundTask(lambda: os.path.exists(persistent.name) and os.remove(persistent.name)))
        finally:
            await file.close()
