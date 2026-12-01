ShortsPilot AI Studio integrations
This update adds two dashboard sections while retaining the existing application files and features.
1. Competitor Analysis (ScrapeCreators)
- First release supports public YouTube channel Shorts lookup using /v1/youtube/channel/shorts.
- Add SCRAPECREATORS_API_KEY as a server-side Vercel Environment Variable. Do not use a VITE_ prefix and do not paste the key into browser code or chat.
- Redeploy the Vercel project after adding the variable.
- The API route is /api/research/competitor. ScrapeCreators account quota/rate limits apply; this code does not impose an extra 100-credit cap.
- Instagram/TikTok, daily scheduled reports, AI summaries, and historical baseline comparisons are not active in this first release.
2. AI Video Editor (Auto-Editor)
The worker is in video-worker/. Build/deploy it as a Docker web service with port 8000. Configure:
- ALLOWED_ORIGINS=https://shortspilot.in,https://www.shortspilot.in
- MAX_UPLOAD_BYTES=314572800 (300 MiB)
- EDIT_TIMEOUT_SECONDS=1800
Set VITE_VIDEO_EDITOR_WORKER_URL in Vercel to the worker's HTTPS base URL, then redeploy the frontend. Health check: <worker-url>/health.
This first version removes silent/low-audio sections and returns an MP4 for user review. It does not yet generate captions, add B-roll/SFX/music, face tracking, emoji animation, transitions, or smart aspect-ratio reframing. The existing Whisper worker remains included and unchanged.
3. OpenMagpie
The supplied OpenMagpie source is an independent self-hosted CLI/worker stack, not a browser library or Vercel function. Its README currently lists X, YouTube, Reddit, Hacker News, RSS/Atom and Product Hunt connectors; Instagram and TikTok are listed as future connectors. It requires Docker/uv and a continuously running scheduler. It is therefore included as a source/reference archive supplied separately, not copied into the Vercel app or falsely presented as an active dashboard integration.
4. Deployment and testing
1. Run npm install and npm run build in the project root.
2. Deploy the frontend to the existing Vercel project.
3. Configure the two environment variables above and deploy the separate video worker.
4. Verify /health on the worker and test a short, non-sensitive sample video.
5. Test competitor research with a public YouTube channel and your ScrapeCreators account.
Do not upload confidential videos to a worker you have not independently secured. Add authentication, persistent per-user rate limits, storage controls and monitoring before offering these endpoints publicly to all users.
