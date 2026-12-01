
import React, { useState } from 'react';
import {
  Activity,
  BrainCircuit,
  Search,
  Scissors,
  Upload,
  WandSparkles,
  AlertCircle,
  ExternalLink,
  LoaderCircle,
  Download,
  ShieldCheck
} from 'lucide-react';

const panel =
  'rounded-2xl border border-purple-400/20 bg-[#100b20] p-4 lg:p-5';

const field =
  'w-full rounded-xl border border-white/10 bg-[#080612] px-3 py-2.5 text-sm text-white outline-none focus:border-cyan-400';

const primary =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-purple-600 px-4 py-2.5 text-sm font-extrabold text-white disabled:opacity-50';

function CompetitorResearch() {
  const [handle, setHandle] = useState('');
  const [platform, setPlatform] = useState('youtube');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [report, setReport] = useState(null);

  const canRun = handle.trim().length > 1 && !loading;

  async function runResearch(e) {
    e.preventDefault();
    setLoading(true);
    setError('');
    setReport(null);

    try {
      const response = await fetch('/api/research/competitor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform,
          handle: handle.trim().replace(/^@/, '')
        })
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        throw new Error(
          data.error || 'Research request failed. Check server configuration.'
        );
      }

      setReport(data);
    } catch (err) {
      setError(err.message || 'Unable to run research.');
    } finally {
      setLoading(false);
    }
  }

  const videos =
    report?.videos || report?.shorts || report?.items || [];

  return (
    <section className="space-y-4">
      <div className="rounded-3xl border border-cyan-400/25 bg-gradient-to-br from-cyan-950/50 via-[#120d24] to-purple-950/50 p-5 lg:p-7">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-cyan-400/15">
            <BrainCircuit className="h-6 w-6 text-cyan-300" />
          </div>

          <div>
            <p className="text-[10px] font-black uppercase tracking-[.2em] text-cyan-300">
              AI Research Agent
            </p>
            <h1 className="text-xl font-black text-white lg:text-2xl">
              Competitor Analysis
            </h1>
          </div>
        </div>

        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-300">
          Research public competitor content, compare recent Shorts
          and identify topics worth testing. ScrapeCreators API key
          is read only on the server.
        </p>
      </div>

      <form onSubmit={runResearch} className={`${panel} space-y-3`}>
        <div className="grid gap-3 sm:grid-cols-[180px_1fr]">
          <label className="space-y-1.5 text-xs font-bold text-slate-300">
            Platform

            <select
              className={field}
              value={platform}
              onChange={e => setPlatform(e.target.value)}
            >
              <option value="youtube">YouTube Shorts</option>
              <option value="instagram" disabled>
                Instagram (not enabled in this build)
              </option>
              <option value="tiktok" disabled>
                TikTok (not enabled in this build)
              </option>
            </select>
          </label>

          <label className="space-y-1.5 text-xs font-bold text-slate-300">
            Competitor channel handle / channel ID

            <input
              className={field}
              value={handle}
              onChange={e => setHandle(e.target.value)}
              placeholder="e.g. starterstory"
            />
          </label>
        </div>

        <button className={primary} disabled={!canRun}>
          {loading ? (
            <LoaderCircle className="h-4 w-4 animate-spin" />
          ) : (
            <Search className="h-4 w-4" />
          )}

          {loading ? 'Researching…' : 'Run competitor research'}
        </button>

        <p className="text-[11px] text-slate-500">
          Uses public data only. API usage follows your ScrapeCreators
          account quota; ShortsPilot does not impose a separate credit cap.
        </p>
      </form>

      {error && (
        <div className="rounded-xl border border-rose-400/30 bg-rose-950/30 p-3 text-sm text-rose-200">
          <AlertCircle className="mr-2 inline h-4 w-4" />
          {error}
        </div>
      )}

      {report && (
        <div className={`${panel} space-y-3`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-extrabold text-white">
              Research results
            </h2>

            <span className="text-[11px] text-slate-400">
              {videos.length} public videos returned
            </span>
          </div>

          {report.notice && (
            <p className="text-xs text-amber-200">
              {report.notice}
            </p>
          )}

          {videos.length ? (
            <div className="space-y-2">
              {videos.slice(0, 30).map((video, i) => (
                <article
                  key={video.id || video.url || i}
                  className="rounded-xl border border-white/10 bg-black/20 p-3"
                >
                  <a
                    href={video.url || video.link || '#'}
                    target="_blank"
                    rel="noreferrer"
                    className="font-bold text-sm text-cyan-200 hover:underline"
                  >
                    {video.title ||
                      video.caption ||
                      video.text ||
                      `Video ${i + 1}`}

                    <ExternalLink className="inline h-3 w-3" />
                  </a>

                  <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
                    <span>
                      Views: {Number(
                        video.viewCount ?? video.views ??
                        video.play_count ?? 0
                      ).toLocaleString()}
                    </span>

                    <span>
                      Likes: {Number(
                        video.likeCount ?? video.likes ??
                        video.digg_count ?? 0
                      ).toLocaleString()}
                    </span>

                    <span>
                      Comments: {Number(
                        video.commentCount ?? video.comments ??
                        video.comment_count ?? 0
                      ).toLocaleString()}
                    </span>
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap break-words text-xs text-slate-300">
              {JSON.stringify(report, null, 2)}
            </pre>
          )}
        </div>
      )}

      <div className={`${panel} flex gap-3`}>
        <Activity className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />

        <div>
          <h3 className="text-sm font-bold text-white">
            Daily monitoring status
          </h3>

          <p className="mt-1 text-xs leading-5 text-slate-400">
            This package includes on-demand competitor research.
            Automatic daily scheduling needs a persistent scheduler
            or worker and is not activated until you deploy and configure one.
          </p>
        </div>
      </div>
    </section>
  );
}

function VideoEditor() {
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resultUrl, setResultUrl] = useState('');
  const [cutLevel, setCutLevel] = useState('0.04');

  const ready = Boolean(file) && !busy;

  async function editVideo(e) {
    e.preventDefault();

    if (!file) return;

    setBusy(true);
    setError('');
    setResultUrl('');

    try {
      const body = new FormData();

      body.append('file', file);
      body.append('threshold', cutLevel);

      const endpoint =
        import.meta.env.VITE_VIDEO_EDITOR_WORKER_URL;

      if (!endpoint) {
        throw new Error(
          'Video editor worker is not connected yet. Deploy the video-worker service and set VITE_VIDEO_EDITOR_WORKER_URL in Vercel.'
        );
      }

      const response = await fetch(
        `${endpoint.replace(/\/$/, '')}/edit`,
        {
          method: 'POST',
          body
        }
      );

      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.detail || 'Video editing failed.');
      }

      const blob = await response.blob();
      setResultUrl(URL.createObjectURL(blob));

    } catch (err) {
      setError(err.message || 'Could not edit this video.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-4">
      <div className="rounded-3xl border border-fuchsia-400/25 bg-gradient-to-br from-fuchsia-950/45 via-[#120d24] to-cyan-950/40 p-5 lg:p-7">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-fuchsia-400/15">
            <WandSparkles className="h-6 w-6 text-fuchsia-300" />
          </div>

          <div>
            <p className="text-[10px] font-black uppercase tracking-[.2em] text-fuchsia-300">
              AI Video Studio
            </p>

            <h1 className="text-xl font-black text-white lg:text-2xl">
              AI Video Editing Agent
            </h1>
          </div>
        </div>

        <p className="mt-3 text-sm leading-6 text-slate-300">
          Upload a video to remove silent sections with Auto-Editor.
          Preview and review the result before using it.
        </p>
      </div>

      <form onSubmit={editVideo} className={`${panel} space-y-4`}>
        <label className="flex cursor-pointer flex-col items-center justify-center rounded-2xl border border-dashed border-purple-300/30 bg-black/20 p-7 text-center">
          <Upload className="mb-2 h-7 w-7 text-cyan-300" />

          <span className="text-sm font-bold text-white">
            {file ? file.name : 'Choose a video file'}
          </span>

          <span className="mt-1 text-[11px] text-slate-500">
            MP4, MOV, WebM or MKV · max size enforced by worker
          </span>

          <input
            type="file"
            accept="video/mp4,video/quicktime,video/webm,video/x-matroska"
            className="hidden"
            onChange={e => {
              setFile(e.target.files?.[0] || null);
              setResultUrl('');
              setError('');
            }}
          />
        </label>

        <label className="block space-y-2 text-xs font-bold text-slate-300">
          Silence detection sensitivity

          <select
            className={field}
            value={cutLevel}
            onChange={e => setCutLevel(e.target.value)}
          >
            <option value="0.02">
              Gentle — preserve more pauses
            </option>

            <option value="0.04">
              Balanced — recommended
            </option>

            <option value="0.08">
              Strong — remove more quiet sections
            </option>
          </select>
        </label>

        <button className={primary} disabled={!ready}>
          {busy ? (
            <LoaderCircle className="h-4 w-4 animate-spin" />
          ) : (
            <Scissors className="h-4 w-4" />
          )}

          {busy ? 'Editing video…' : 'Remove silence & create edit'}
        </button>

        {error && (
          <p className="rounded-xl border border-amber-400/30 bg-amber-950/20 p-3 text-xs text-amber-200">
            {error}
          </p>
        )}

        {resultUrl && (
          <div className="space-y-3 rounded-xl border border-emerald-400/25 bg-emerald-950/15 p-3">
            <p className="text-sm font-bold text-emerald-200">
              Your edited video is ready to review
            </p>

            <video
              controls
              className="max-h-[420px] w-full rounded-lg"
              src={resultUrl}
            />

            <a
              className={primary}
              href={resultUrl}
              download={`shortspilot-edited-${file?.name || 'video.mp4'}`}
            >
              <Download className="h-4 w-4" />
              Download edited video
            </a>
          </div>
        )}
      </form>

      <div className={`${panel} space-y-2`}>
        <h3 className="flex items-center gap-2 text-sm font-bold text-white">
          <ShieldCheck className="h-4 w-4 text-emerald-300" />
          Processing & privacy
        </h3>

        <p className="text-xs leading-5 text-slate-400">
          The video is sent to your configured worker for processing
          and temporary worker files are deleted after the response.
          Do not upload private or sensitive footage unless you are
          comfortable with that processing. The editor currently
          performs silence-based cuts only; captions, B-roll, face
          tracking, sound effects and aspect-ratio reframing are not
          yet implemented.
        </p>
      </div>
    </section>
  );
}

export default function AIStudio({ mode }) {
  return mode === 'editor'
    ? <VideoEditor />
    : <CompetitorResearch />;
}
