
# ShortsPilot Whisper Integration

## 1. What this integration does

Whisper converts speech in uploaded videos into text with timestamps.

The ShortsPilot highlight analyzer can use this transcript together with video frames to identify interesting moments for YouTube Shorts.

## 2. Project files

The Whisper worker files are:

- `whisper-worker/main.py`
- `whisper-worker/Dockerfile`
- `whisper-worker/requirements.txt`
- `whisper-worker/render.yaml`

The root project also contains:

- `render.yaml`
- `WHISPER_SETUP.md`

## 3. Deploy the Whisper worker

1. Push all project files to GitHub.
2. Sign in to Render.
3. Choose New → Blueprint.
4. Connect your ShortsPilot GitHub repository.
5. Render will read the root `render.yaml`.
6. Review the service configuration and deploy.

The worker may need time to download the Whisper model on its first startup.

## 4. Configure the worker

The worker uses these environment variables:

- `WHISPER_MODEL`: Model size. Default is `small`.
- `WHISPER_DEVICE`: Default is `cpu`.
- `WHISPER_COMPUTE_TYPE`: Default is `int8`.
- `MAX_UPLOAD_BYTES`: Maximum upload size in bytes.
- `RATE_LIMIT_PER_HOUR`: Basic per-IP request limit.
- `ALLOWED_ORIGINS`: Allowed website origins.

## 5. Connect ShortsPilot to the worker

After deployment, copy the worker's HTTPS service URL from Render.

In Vercel:

1. Open your ShortsPilot project.
2. Go to Settings → Environment Variables.
3. Add:

`VITE_WHISPER_WORKER_URL`

4. Set its value to your Render worker URL.
5. Save the variable.
6. Redeploy the frontend.

The URL should be the worker's base URL, without `/transcribe`.

## 6. CORS configuration

Set `ALLOWED_ORIGINS` on Render to your exact website origins, for example:

`https://shortspilot.in,https://www.shortspilot.in`

Add localhost only when you need local development.

## 7. Health check

Open this address in your browser:

`https://YOUR-WHISPER-SERVICE/health`

A working service should return JSON showing `"ok": true`.

## 8. Security notes

- Never put secret API keys in variables starting with `VITE_`.
- Keep Gemini and Groq API keys in Vercel server-side environment variables.
- CORS is not authentication.
- The in-memory rate limiter is basic and resets when the worker restarts.
- Before public production use, add user authentication, persistent rate limits, per-account quotas, upload validation and monitoring.
- Do not promise unlimited or absolute security.

## 9. Hosting notes

Whisper needs CPU, memory and storage. Free hosting may sleep, have resource limits, or be too slow for longer videos.
