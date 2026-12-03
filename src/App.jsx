import React, {
  useState,
  useEffect,
  useRef,
  useMemo,
  useCallback
} from "react";
import AIStudio from './AIStudio.jsx';
import {
  Sparkles,
  Play,
  Youtube,
  X,
  Trash2,
  Calendar,
  Clock,
  Bot,
  Crown,
  Bell,
  Home,
  BarChart2 as ChartIcon,
  Plus,
  FolderKanban,
  Settings,
  Menu,
  Zap,
  TrendingUp,
  Scissors,
  Image as ImageIcon,
  Instagram,
  LogOut,
  ExternalLink,
  Copy,
  FileText,
  Lock,
  Users,
  Gift
} from 'lucide-react';

const DEFAULT_FIREBASE_URL = 'https://shortspilot-live-default-rtdb.firebaseio.com';
// Replace this placeholder with the owner's exact Google account before deployment.
const OWNER_ADMIN_EMAIL = 'omvidhate30@gmail.com';
const FIXED_BRAND_WATERMARK = 'Create by shortspilot.ai.in';
// User-requested clip duration cap: every generated/uploaded clip is limited to 30 seconds.
const SHORTS_SAFE_MAX_SECONDS = 30;
const GOOGLE_CLIENT_ID =
  import.meta.env.VITE_GOOGLE_CLIENT_ID ||
  '801917804614-9spn1qcm6fthoiro05tdqpisjt51u5d3.apps.googleusercontent.com';
const FIXED_OAUTH_ORIGIN = 'https://www.shortspilot.in';
const IDB_NAME = 'ShortsPilotClipsDB';
const IDB_STORE = 'clips';

const RAZORPAY_MONTHLY_LINK = 'https://rzp.io/rzp/HGuHXE2';
const RAZORPAY_YEARLY_LINK = 'https://rzp.io/rzp/hoBcHACH';
// Add your Razorpay offer URLs here once available.
const RAZORPAY_MONTHLY_OFFER_LINK = '';
const RAZORPAY_YEARLY_OFFER_LINK = '';

const DAILY_AUTO_SLOTS = [
  { hour: 9, minute: 0, label: '09:00 AM' },
  { hour: 13, minute: 30, label: '01:30 PM' },
  { hour: 17, minute: 30, label: '05:30 PM' },
  { hour: 21, minute: 0, label: '09:00 PM' }
];

const getNextSlotLabel = (index = 0) => {
  const safeIdx = Math.abs(Number(index) || 0) % DAILY_AUTO_SLOTS.length;
  const slot = DAILY_AUTO_SLOTS[safeIdx];
  return `${slot.label} (Slot ${safeIdx + 1}/4)`;
};

// Assign the nearest future daily slot. Ignore expired/invalid queue entries and
// search a longer horizon so a large queue cannot leave the UI stuck on preparation.
const getNextAvailableSchedule = (reservedTimestamps = [], fromDate = new Date()) => {
  const now = new Date(fromDate);
  const nowMs = now.getTime();
  const reserved = new Set(
    (Array.isArray(reservedTimestamps) ? reservedTimestamps : [])
      .map((value) => new Date(value).getTime())
      .filter((timestamp) => Number.isFinite(timestamp) && timestamp > nowMs)
  );

  for (let dayOffset = 0; dayOffset < 5 * 366; dayOffset += 1) {
    const day = new Date(now);
    day.setDate(day.getDate() + dayOffset);
    for (let slotIndex = 0; slotIndex < DAILY_AUTO_SLOTS.length; slotIndex += 1) {
      const slot = DAILY_AUTO_SLOTS[slotIndex];
      const candidate = new Date(day);
      candidate.setHours(slot.hour, slot.minute, 0, 0);
      const timestamp = candidate.getTime();
      if (timestamp <= nowMs || reserved.has(timestamp)) continue;
      const dateLabel = candidate.toLocaleDateString(undefined, {
        day: '2-digit', month: 'short', year: 'numeric'
      });
      return {
        scheduledAt: candidate.toISOString(),
        slotLabel: `${slot.label} • ${dateLabel} (Slot ${slotIndex + 1}/4)`
      };
    }
  }
  throw new Error('No free upload slot was found in the next five years. Remove old scheduled queue items or try again.');
};

const SHORTSPILOT_400_URLS = Array.from({ length: 400 }, (_, idx) => {
  const num = idx + 1;
  if (num <= 100) {
    return `https://www.shortspilot.in/shorts/clip-${String(num).padStart(3, '0')}`;
  }
  if (num <= 200) {
    return `https://www.shortspilot.in/thumbnails/preset-9x16-${String(num - 100).padStart(3, '0')}`;
  }
  if (num <= 300) {
    return `https://www.shortspilot.in/templates/viral-hook-${String(num - 200).padStart(3, '0')}`;
  }
  return `https://www.shortspilot.in/redirect/auto-post-${String(num - 300).padStart(3, '0')}`;
});

const getShortsPilotUrlByIndex = (index = 0) => {
  const safeIndex = Math.abs(Number(index) || 0) % SHORTSPILOT_400_URLS.length;
  return SHORTSPILOT_400_URLS[safeIndex];
};

const emailToKey = (email = '') =>
  String(email || '')
    .trim()
    .toLowerCase()
    .replace(/[.#$[\]@]/g, '_');

const getActiveAccountKey = (user) =>
  String(user?.email || '')
    .trim()
    .toLowerCase();

const sanitizeMediaUrl = (url = '') => {
  if (!url || typeof url !== 'string') return '';
  if (
    url.startsWith('blob:') ||
    url.startsWith('https://') ||
    url.startsWith('http://') ||
    url.startsWith('data:image/')
  ) {
    return url;
  }
  return '';
};

const formatClockTime = (seconds = 0) => {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

const detectTopicFromFile = (fileName = '') => {
  const base = String(fileName || '')
    .replace(/\.[^/.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\d{3,4}\s*x\s*\d{3,4}\b/gi, ' ')
    .replace(
      /\b(vid|video|screen|recording|record|clip|short|shorts|final|edit|hd|fhd|4k|1080p|720p|60fps|30fps|mp4|mov|mkv)\b/gi,
      ' '
    )
    .replace(/\b\d{4,}\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!base || base.length < 2) {
    return 'Insane Viral Moment';
  }
  return base.replace(/\b\w/g, (ch) => ch.toUpperCase());
};

const readVideoMetadata = (file) =>
  new Promise((resolve) => {
    try {
      if (!(file instanceof Blob)) {
        return resolve({ duration: 30, width: 1080, height: 1920 });
      }
      const url = URL.createObjectURL(file);
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.onloadedmetadata = () => {
        const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 30;
        const width = video.videoWidth || 1080;
        const height = video.videoHeight || 1920;
        URL.revokeObjectURL(url);
        resolve({ duration: dur, width, height });
      };
      video.onerror = () => {
        URL.revokeObjectURL(url);
        resolve({ duration: 30, width: 1080, height: 1920 });
      };
      video.src = url;
    } catch {
      resolve({ duration: 30, width: 1080, height: 1920 });
    }
  });

// Read real media dimensions/duration without assuming fallback values.
// Read actual video metadata reliably, including WebM files recorded in-browser.
// Some MediaRecorder WebM files initially report duration=Infinity. In that case,
// seek near the end so the browser can expose the real duration before validation.
const readVideoMetadataStrict = (file) =>
  new Promise((resolve, reject) => {
    if (!(file instanceof Blob) || !file.size) {
      reject(new Error('The video file is missing or empty.'));
      return;
    }

    let objectUrl = '';
    let settled = false;
    let durationProbeStarted = false;
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;

    const cleanup = () => {
      clearTimeout(timeoutId);
      video.onloadedmetadata = null;
      video.onloadeddata = null;
      video.ondurationchange = null;
      video.onseeked = null;
      video.onerror = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };

    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve(result);
    };

    const getDurationFromSeekable = () => {
      try {
        if (video.seekable && video.seekable.length) {
          return Number(video.seekable.end(video.seekable.length - 1)) || 0;
        }
      } catch {}
      return 0;
    };

    const validateAndFinish = () => {
      if (settled) return;
      const width = Number(video.videoWidth) || 0;
      const height = Number(video.videoHeight) || 0;
      let duration = Number(video.duration);

      if (!Number.isFinite(duration) || duration <= 0) {
        duration = getDurationFromSeekable();
      }

      if (width > 0 && height > 0 && Number.isFinite(duration) && duration > 0) {
        finish(null, { duration, width, height });
        return true;
      }
      return false;
    };

    const probeUnknownDuration = () => {
      if (settled || durationProbeStarted) return;
      const currentDuration = Number(video.duration);
      if (Number.isFinite(currentDuration) && currentDuration > 0) {
        validateAndFinish();
        return;
      }

      durationProbeStarted = true;
      try {
        // Browsers commonly resolve an unknown WebM duration after this seek.
        video.currentTime = 1e101;
      } catch {
        // Wait for durationchange/loadeddata or the timeout for a useful error.
      }
    };

    video.onloadedmetadata = () => {
      if (validateAndFinish()) return;
      probeUnknownDuration();
    };

    video.onloadeddata = () => {
      if (validateAndFinish()) return;
      probeUnknownDuration();
    };

    video.ondurationchange = () => {
      if (validateAndFinish()) return;
      probeUnknownDuration();
    };

    video.onseeked = () => {
      if (validateAndFinish()) return;
      // A seek-to-end can expose duration through currentTime/seekable.
      const duration = getDurationFromSeekable() || Number(video.currentTime) || 0;
      const width = Number(video.videoWidth) || 0;
      const height = Number(video.videoHeight) || 0;
      if (width > 0 && height > 0 && Number.isFinite(duration) && duration > 0) {
        finish(null, { duration, width, height });
      }
    };

    video.onerror = () => {
      finish(new Error('The browser could not decode this video. Please try a standard MP4 (H.264) or WebM file.'));
    };

    const timeoutId = setTimeout(() => {
      if (!validateAndFinish()) {
        finish(new Error('Video details could not be loaded. Please reselect the original video and try again. If it is a recorded WebM, export it as MP4 (H.264) and retry.'));
      }
    }, 20000);

    try {
      objectUrl = URL.createObjectURL(file);
      video.src = objectUrl;
      video.load();
    } catch {
      finish(new Error('The browser could not open this video file.'));
    }
  });

// Convert an input video into a real 9:16 vertical clip before YouTube upload.
// Uses center-crop (720x1280) and keeps the source audio when the browser supports captureStream.
const createVerticalShortBlob = (file, startSec = 0, endSec = null) =>
  new Promise(async (resolve, reject) => {
    if (!(file instanceof Blob)) return reject(new Error('Video file missing'));
    if (typeof MediaRecorder === 'undefined') {
      return reject(new Error('Your browser does not support video conversion. Please use Chrome.'));
    }
    const sourceUrl = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.defaultMuted = true;
    video.volume = 0;
    video.playsInline = true;
    video.preload = 'auto';
    let recorder;
    let rafId;
    let conversionTimeoutId;
    let finished = false;
    const cleanup = () => {
      if (rafId) cancelAnimationFrame(rafId);
      if (conversionTimeoutId) clearTimeout(conversionTimeoutId);
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(sourceUrl);
    };
    const fail = (err) => {
      if (finished) return;
      finished = true;
      try {
        if (recorder && recorder.state !== 'inactive') recorder.stop();
      } catch {}
      cleanup();
      reject(err instanceof Error ? err : new Error('Video conversion failed'));
    };
    video.onerror = () => fail(new Error('Could not read the video file.'));
    video.onloadedmetadata = async () => {
      try {
        const duration = Number.isFinite(video.duration) ? video.duration : 0;
        const from = Math.max(0, Math.min(Number(startSec) || 0, Math.max(0, duration - 0.1)));
        const requestedEnd =
          endSec == null ? Math.min(duration, from + SHORTS_SAFE_MAX_SECONDS) : Math.min(duration, Number(endSec));
        const to = Math.min(requestedEnd, from + SHORTS_SAFE_MAX_SECONDS);
        if (!duration || to <= from) throw new Error('The video duration is invalid.');
        if (to - from > SHORTS_SAFE_MAX_SECONDS) throw new Error('A clip cannot be longer than 30 seconds.');
        const canvas = document.createElement('canvas');
        canvas.width = 720;
        canvas.height = 1280;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Video canvas unavailable');
        if (from > 0.05) {
          await new Promise((res, rej) => {
            const timeout = setTimeout(() => rej(new Error('Video seek timeout')), 10000);
            video.onseeked = () => {
              clearTimeout(timeout);
              res();
            };
            video.currentTime = from;
          });
        }
        const canvasStream = canvas.captureStream(30);
        let combinedStream = canvasStream;
        if (typeof video.captureStream === 'function') {
          const sourceStream = video.captureStream();
          sourceStream.getAudioTracks().forEach((track) => canvasStream.addTrack(track));
          combinedStream = canvasStream;
        }
        const supportedTypes = [
          'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
          'video/mp4',
          'video/webm;codecs=vp8,opus',
          'video/webm;codecs=vp9,opus',
          'video/webm'
        ];
        const mimeType = supportedTypes.find((type) => {
          try { return MediaRecorder.isTypeSupported(type); } catch { return false; }
        }) || '';
        recorder = new MediaRecorder(combinedStream, mimeType ? { mimeType } : undefined);
        const chunks = [];
        recorder.ondataavailable = (event) => {
          if (event.data?.size) chunks.push(event.data);
        };
        recorder.onerror = () => fail(new Error('Video recording failed'));
        recorder.onstop = () => {
          if (finished) return;
          finished = true;
          const outputType = recorder.mimeType || mimeType || 'video/webm';
          const result = new Blob(chunks, { type: outputType });
          cleanup();
          if (!result.size) reject(new Error('The converted video is empty.'));
          else resolve(result);
        };
        const drawFrame = () => {
          if (finished) return;
          const sw = video.videoWidth || 1;
          const sh = video.videoHeight || 1;
          const scale = Math.max(720 / sw, 1280 / sh);
          const cropW = 720 / scale;
          const cropH = 1280 / scale;
          const sx = Math.max(0, (sw - cropW) / 2);
          const sy = Math.max(0, (sh - cropH) / 2);
          ctx.drawImage(video, sx, sy, cropW, cropH, 0, 0, 720, 1280);
          // Burn a small, moving ShortsPilot watermark into every exported frame.
          // Its position drifts around the frame so it is less easy to cover with a fixed crop.
          ctx.save();
          const watermarkText = 'ShortsPilot';
          ctx.font = 'bold 16px Arial, sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          const watermarkPaddingX = 9;
          const watermarkPaddingY = 6;
          const watermarkWidth = ctx.measureText(watermarkText).width + watermarkPaddingX * 2;
          const watermarkHeight = 28;
          const travelX = Math.max(0, 720 - watermarkWidth - 24);
          const travelY = Math.max(0, 1280 - watermarkHeight - 24);
          const phase = (Number(video.currentTime) || 0) * 0.42;
          const watermarkX = 12 + (travelX / 2) * (1 + Math.sin(phase));
          const watermarkY = 12 + (travelY / 2) * (1 + Math.sin(phase * 0.73 + 1.2));
          ctx.globalAlpha = 0.78;
          ctx.fillStyle = 'rgba(0,0,0,0.58)';
          ctx.fillRect(watermarkX, watermarkY, watermarkWidth, watermarkHeight);
          ctx.fillStyle = '#ffffff';
          ctx.shadowColor = 'rgba(0,0,0,0.75)';
          ctx.shadowBlur = 3;
          ctx.fillText(
            watermarkText,
            watermarkX + watermarkPaddingX,
            watermarkY + watermarkHeight / 2
          );
          ctx.restore();
          if (video.currentTime >= to || video.ended) {
            try {
              recorder.stop();
            } catch {}
            return;
          }
          rafId = requestAnimationFrame(drawFrame);
        };
        recorder.start(250);
        // A 30-second clip should normally finish shortly after real-time playback.
        // Fail clearly instead of leaving the UI stuck forever if the browser stalls.
        conversionTimeoutId = setTimeout(() => {
          fail(new Error('Video cutting timed out. Please try a smaller MP4 (H.264) file or another browser tab with less load.'));
        }, 90000);
        await video.play();
        drawFrame();
      } catch (err) {
        fail(err);
      }
    };
    video.src = sourceUrl;
    video.load();
  });

const sampleVideoFramesForAI = async (file, maxFrames = 24) => {
  if (!(file instanceof Blob) || !file.size) {
    throw new Error('Video file missing or empty.');
  }

  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.setAttribute('webkit-playsinline', 'true');
  video.src = url;

  const waitForEvent = (target, successEvents, errorMessage, timeoutMs = 20000) =>
    new Promise((resolve, reject) => {
      let timer;
      const cleanup = () => {
        successEvents.forEach((eventName) => target.removeEventListener(eventName, onSuccess));
        target.removeEventListener('error', onError);
        clearTimeout(timer);
      };
      const onSuccess = () => { cleanup(); resolve(); };
      const onError = () => { cleanup(); reject(new Error(errorMessage)); };
      successEvents.forEach((eventName) => target.addEventListener(eventName, onSuccess, { once: true }));
      target.addEventListener('error', onError, { once: true });
      timer = setTimeout(() => { cleanup(); reject(new Error(errorMessage)); }, timeoutMs);
    });

  try {
    if (video.readyState < HTMLMediaElement.HAVE_METADATA) {
      await waitForEvent(video, ['loadedmetadata'], 'Could not load video metadata. Try an MP4 (H.264) video.');
    }

    const duration = Number(video.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error('Video duration was not found. Try exporting the video as MP4 (H.264).');
    }
    if (!video.videoWidth || !video.videoHeight) {
      throw new Error('Video dimensions could not be read. Please try another video format.');
    }

    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      await waitForEvent(video, ['loadeddata', 'canplay'], 'The browser could not decode the first video frame. Try MP4 (H.264).');
    }

    const safeMaxFrames = Math.max(2, Math.min(24, Number(maxFrames) || 24));
    const count = Math.max(2, Math.min(safeMaxFrames, Math.ceil(duration / Math.max(2, duration / safeMaxFrames))));
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Frame canvas unavailable');
    const frames = [];

    const seekTo = async (requestedTime) => {
      const targetTime = Math.max(0, Math.min(duration - 0.05, requestedTime));
      if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && Math.abs(video.currentTime - targetTime) < 0.04) return;

      await new Promise((resolve, reject) => {
        let timer;
        const cleanup = () => {
          video.removeEventListener('seeked', onSeeked);
          video.removeEventListener('error', onError);
          clearTimeout(timer);
        };
        const onSeeked = () => { cleanup(); resolve(); };
        const onError = () => { cleanup(); reject(new Error('The browser could not decode a video frame.')); };
        video.addEventListener('seeked', onSeeked, { once: true });
        video.addEventListener('error', onError, { once: true });
        timer = setTimeout(() => {
          cleanup();
          reject(new Error('Video frame seek timed out. Try a smaller MP4 (H.264) video or re-export the original video.'));
        }, 20000);
        try {
          video.currentTime = targetTime;
          if (!video.seeking && Math.abs(video.currentTime - targetTime) < 0.04) {
            cleanup();
            resolve();
          }
        } catch {
          cleanup();
          reject(new Error('The browser could not seek this video. Try MP4 (H.264).'));
        }
      });
    };

    for (let i = 0; i < count; i++) {
      const time = Math.min(duration - 0.05, Math.max(0, (duration * (i + 0.5)) / count));
      await seekTo(time);
      if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
        await waitForEvent(video, ['loadeddata', 'canplay'], 'Video frame data is not available. Please try MP4 (H.264).');
      }
      if (!video.videoWidth || !video.videoHeight) throw new Error('Video frame is blank or unsupported.');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.42);
      frames.push({ time: Number(time.toFixed(2)), data: dataUrl.split(',')[1] });
    }

    return { duration, frames };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(url);
  }
};

const requestGeminiMetadata = async (file, trendKeywords = '') => {
  if (!(file instanceof Blob) || !file.size) {
    throw new Error('Video file missing or empty. Please select the video again.');
  }

  const sampled = await sampleVideoFramesForAI(file, 2); // Two compact frames reduce vision-token usage and avoid TPM spikes.
  if (!Array.isArray(sampled?.frames) || sampled.frames.length < 2) {
    throw new Error('ShortsPilot AI could not extract enough video frames. Please try again.');
  }

  let response;
  try {
    response = await fetch('/api/generate-metadata', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        duration: sampled.duration,
        frames: sampled.frames,
        trendKeywords: String(trendKeywords || '').trim().slice(0, 160)
      })
    });
  } catch (networkError) {
    throw new Error(
      'Could not reach /api/generate-metadata. Confirm the Vercel API route is deployed and try again.'
    );
  }

  const responseText = await response.text();
  let payload = {};
  try {
    payload = responseText ? JSON.parse(responseText) : {};
  } catch {
    throw new Error(
      `The metadata API returned a non-JSON response (HTTP ${response.status}). Check the Vercel Function logs and API route path.`
    );
  }

  if (!response.ok) {
    throw new Error(
      payload?.error || `Metadata API request failed (HTTP ${response.status}).`
    );
  }

  if (!payload.title || !payload.description || !Array.isArray(payload.hashtags)) {
    throw new Error('ShortsPilot AI returned incomplete metadata. Please try again.');
  }

  const hashtags = [...new Set(
    payload.hashtags.map((tag) => {
      const value = String(tag || '').trim();
      if (!value) return '';
      return value.startsWith('#') ? value : `#${value}`;
    }).filter(Boolean)
  )].slice(0, 5);

  if (!hashtags.length) {
    throw new Error('ShortsPilot AI did not return any usable hashtags.');
  }

  return {
    title: String(payload.title).trim().slice(0, 95),
    description: String(payload.description).trim().slice(0, 1800),
    hashtags: hashtags.join(' '),
    thumbnailHook: String(payload.thumbnailHook || payload.title).trim().slice(0, 40)
  };
};

const requestWhisperTranscript = async (file) => {
  const workerUrl = String(import.meta.env.VITE_WHISPER_WORKER_URL || '').trim().replace(/\/+$/, '');
  if (!workerUrl) {
    return {
      configured: false,
      text: '',
      segments: [],
      warning: 'Whisper worker is not configured. Using visual highlight analysis.'
    };
  }

  const formData = new FormData();
  formData.append('file', file, file.name || 'uploaded-video.mp4');

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 15 * 60 * 1000);

  try {
    const response = await fetch(`${workerUrl}/transcribe`, {
      method: 'POST',
      body: formData,
      signal: controller.signal
    });
    const payload = await response.json().catch(() => ({}));

    if (!response.ok) {
      throw new Error(payload?.detail || payload?.error || `Whisper worker failed (${response.status})`);
    }

    if (!Array.isArray(payload.segments) || !payload.segments.length) {
      return {
        configured: true,
        text: String(payload.text || ''),
        segments: [],
        language: payload.language || '',
        warning: 'Whisper did not detect clear speech. Visual analysis will be used.'
      };
    }

    return {
      configured: true,
      text: String(payload.text || ''),
      segments: payload.segments.slice(0, 12000).map((segment) => ({
        start: Math.max(0, Number(segment.start) || 0),
        end: Math.max(0, Number(segment.end) || 0),
        text: String(segment.text || '').slice(0, 1000)
      })),
      language: String(payload.language || ''),
      warning: ''
    };
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error('Whisper transcription timed out. Try a shorter or smaller video.');
    }
    throw new Error(error?.message || 'Whisper transcription failed.');
  } finally {
    clearTimeout(timeoutId);
  }
};

const requestGeminiHighlights = async ({ file, count, topic }) => {
  let whisper = {
    configured: false,
    text: '',
    segments: [],
    language: '',
    warning: ''
  };
  try {
    whisper = await requestWhisperTranscript(file);
  } catch (whisperError) {
    whisper = {
      configured: true,
      text: '',
      segments: [],
      language: '',
      warning: whisperError?.message || 'Whisper is temporarily unavailable.'
    };
    console.warn('Whisper transcription unavailable; continuing with visual analysis:', whisper.warning);
  }
  const sampled = await sampleVideoFramesForAI(file, 12);
  const response = await fetch('/api/analyze-highlights', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      duration: sampled.duration,
      requestedClips: count,
      topic: String(topic || 'YouTube Short'),
      transcriptText: whisper.text,
      transcriptSegments: whisper.segments,
      transcriptLanguage: whisper.language,
      frames: sampled.frames.map(frame => ({ dataUrl: `data:image/jpeg;base64,${frame.data}`, timestamp: frame.time }))
    })
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload.error || `ShortsPilot AI analysis failed (${response.status})`);
  }
  if (!Array.isArray(payload.highlights) || payload.highlights.length !== count) {
    throw new Error('ShortsPilot AI could not return the required number of valid clips.');
  }
  return payload.highlights
    .map((clip) => ({
      startSec: Math.max(0, Number(clip.start) || 0),
      endSec: Math.min(sampled.duration, Number(clip.end) || 0),
      title: String(clip.reason || topic || 'YouTube Short').slice(0, 90),
      thumbnailHook: String(clip.hook || 'WATCH THIS!').slice(0, 22),
      description: String(clip.reason || '').slice(0, 1500),
      hashtags: ''
    }))
    .filter((clip) => clip.endSec > clip.startSec);
};

const buildMasterThumbnailPrompt = ({
  clip = {},
  customStyleNote = '',
  watermarkText = FIXED_BRAND_WATERMARK
} = {}) => {
  const title = String(clip?.title || 'Viral Short').trim();
  const hookText = String(clip?.thumbnailHook || 'WAIT FOR END 😱').trim();
  const description = String(clip?.description || '').trim();
  const hashtags = String(clip?.hashtags || '#Shorts #ViralShorts').trim();
  const credit = String(watermarkText || FIXED_BRAND_WATERMARK).trim();

  const extraStyle = String(customStyleNote || '').trim()
    ? `\n- Custom Style Note: ${String(customStyleNote).trim()}`
    : '';

  return [
    'Create a high-CTR 9:16 vertical YouTube Shorts thumbnail/cover graphic (1080x1920) for this Short:',
    '',
    `- Title: ${title}`,
    `- Hook Text: ${hookText}`,
    `- Description: ${description}`,
    `- Hashtags: ${hashtags}`,
    `- Credit / Watermark: ${credit}${extraStyle}`,
    '',
    'Design Instructions:',
    '1. Clean composition with a clear focal subject and no clutter.',
    '2. Bold, high-contrast hook text with strong outline/glow so it is instantly readable on mobile screens.',
    '3. Dramatic lighting, rich contrast, and energetic colors matching the title, description, and hashtags.',
    `4. Keep on-image text punchy and readable; place "${credit}" cleanly and subtly near the bottom.`,
    '5. Do not dump the full description or raw hashtag list as messy text on the image.'
  ].join('\n');
};

const sendThumbnailPromptToAI = async ({
  clip = {},
  customStyleNote = '',
  target = 'gemini',
  watermarkText = FIXED_BRAND_WATERMARK
} = {}) => {
  const finalPrompt = buildMasterThumbnailPrompt({
    clip,
    customStyleNote,
    watermarkText
  });

  try {
    if (typeof navigator !== 'undefined' && navigator?.clipboard?.writeText) {
      await navigator.clipboard.writeText(finalPrompt);
    }
  } catch {}

  const url =
    target === 'chatgpt'
      ? `https://chatgpt.com/?q=${encodeURIComponent(finalPrompt)}`
      : `https://gemini.google.com/app?q=${encodeURIComponent(finalPrompt)}`;

  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  return finalPrompt;
};

const generateThumbnailBlob = async ({
  hookText = 'WAIT FOR END 😱',
  subText = 'VIRAL SHORT',
  watermarkText = FIXED_BRAND_WATERMARK,
  palette = ['#ec4899', '#22d3ee', '#070510'],
  videoBlob = null,
  seekSec = 2
}) => {
  try {
    if (typeof document === 'undefined') return { blob: null, dataUrl: '' };
    const canvas = document.createElement('canvas');
    canvas.width = 1080;
    canvas.height = 1920;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { blob: null, dataUrl: '' };

    const accentA = palette[0] || '#ec4899';
    const accentB = palette[1] || '#22d3ee';
    const baseDark = palette[2] || '#070510';

    let videoEl = null;
    let vidUrl = '';

    if (videoBlob instanceof Blob && videoBlob.size > 0) {
      try {
        vidUrl = URL.createObjectURL(videoBlob);
        const vid = document.createElement('video');
        vid.muted = true;
        vid.playsInline = true;
        vid.preload = 'auto';
        vid.src = vidUrl;

        await new Promise((resolve) => {
          const timer = setTimeout(resolve, 2600);
          vid.onloadedmetadata = () => {
            const targetTime = Math.min(
              Math.max(0.6, Number(seekSec) || 2),
              Math.max(0.6, (vid.duration || 6) * 0.3)
            );
            vid.currentTime = targetTime;
          };
          vid.onseeked = () => {
            clearTimeout(timer);
            resolve();
          };
          vid.onerror = () => {
            clearTimeout(timer);
            resolve();
          };
        });

        if (vid.videoWidth > 0 && vid.videoHeight > 0) {
          videoEl = vid;
        } else {
          URL.revokeObjectURL(vidUrl);
          vidUrl = '';
        }
      } catch {
        if (vidUrl) URL.revokeObjectURL(vidUrl);
        vidUrl = '';
      }
    }

    if (videoEl) {
      ctx.save();
      ctx.filter = 'blur(18px) brightness(0.45) saturate(1.35)';
      const bgScale = Math.max(
        canvas.width / videoEl.videoWidth,
        canvas.height / videoEl.videoHeight
      );
      const bgW = videoEl.videoWidth * bgScale;
      const bgH = videoEl.videoHeight * bgScale;
      ctx.drawImage(videoEl, (canvas.width - bgW) / 2, (canvas.height - bgH) / 2, bgW, bgH);
      ctx.restore();
    } else {
      const bgGrad = ctx.createRadialGradient(540, 650, 120, 540, 960, 1250);
      bgGrad.addColorStop(0, '#2b1055');
      bgGrad.addColorStop(0.5, '#120826');
      bgGrad.addColorStop(1, baseDark);
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }

    const orbLeft = ctx.createRadialGradient(180, 380, 20, 180, 380, 480);
    orbLeft.addColorStop(0, `${accentA}55`);
    orbLeft.addColorStop(1, 'transparent');
    ctx.fillStyle = orbLeft;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const orbRight = ctx.createRadialGradient(900, 1380, 20, 900, 1380, 520);
    orbRight.addColorStop(0, `${accentB}4d`);
    orbRight.addColorStop(1, 'transparent');
    ctx.fillStyle = orbRight;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    const pillGrad = ctx.createLinearGradient(76, 92, 366, 158);
    pillGrad.addColorStop(0, '#ff1e56');
    pillGrad.addColorStop(1, '#ff7700');
    ctx.fillStyle = pillGrad;
    ctx.beginPath();
    ctx.roundRect(76, 92, 290, 64, 32);
    ctx.fill();

    ctx.font = '900 30px sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('⚡ TRENDING', 221, 125);
    ctx.restore();

    const frameX = 64;
    const frameY = 235;
    const frameW = 952;
    const frameH = 780;

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 18;
    ctx.beginPath();
    ctx.roundRect(frameX, frameY, frameW, frameH, 36);
    ctx.fillStyle = '#090d16';
    ctx.fill();
    ctx.clip();

    if (videoEl) {
      const fScale = Math.max(frameW / videoEl.videoWidth, frameH / videoEl.videoHeight);
      const fW = videoEl.videoWidth * fScale;
      const fH = videoEl.videoHeight * fScale;
      ctx.drawImage(
        videoEl,
        frameX + (frameW - fW) / 2,
        frameY + (frameH - fH) / 2,
        fW,
        fH
      );
    } else {
      const cardGrad = ctx.createLinearGradient(
        frameX,
        frameY,
        frameX + frameW,
        frameY + frameH
      );
      cardGrad.addColorStop(0, '#1e1b4b');
      cardGrad.addColorStop(0.5, '#3b0764');
      cardGrad.addColorStop(1, '#0f172a');
      ctx.fillStyle = cardGrad;
      ctx.fillRect(frameX, frameY, frameW, frameH);
    }
    ctx.restore();

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(frameX, frameY, frameW, frameH, 36);
    ctx.stroke();
    ctx.restore();

    const hookTextClean = String(hookText || 'WAIT FOR END 😱')
      .trim()
      .toUpperCase()
      .slice(0, 22);
    const subTextClean = String(subText || 'VIRAL HIGHLIGHT')
      .trim()
      .toUpperCase()
      .slice(0, 28);

    ctx.save();
    const bannerGrad = ctx.createLinearGradient(76, 1110, 1004, 1255);
    bannerGrad.addColorStop(0, '#fde047');
    bannerGrad.addColorStop(0.5, '#facc15');
    bannerGrad.addColorStop(1, '#fb923c');

    ctx.shadowColor = 'rgba(250, 204, 21, 0.35)';
    ctx.shadowBlur = 28;
    ctx.fillStyle = bannerGrad;
    ctx.beginPath();
    ctx.roundRect(76, 1115, 928, 128, 28);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.font = '900 64px sans-serif';
    ctx.fillStyle = '#070912';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(hookTextClean, 540, 1181);
    ctx.restore();

    ctx.save();
    ctx.font = '900 54px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 14;
    ctx.strokeStyle = 'rgba(5, 7, 17, 0.95)';
    ctx.strokeText(subTextClean, 540, 1345);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(subTextClean, 540, 1345);
    ctx.restore();

    ctx.save();
    ctx.font = '700 28px monospace';
    ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(watermarkText, 540, 1815);
    ctx.restore();

    ctx.save();
    const edgeGrad = ctx.createLinearGradient(0, 0, 1080, 1920);
    edgeGrad.addColorStop(0, accentB);
    edgeGrad.addColorStop(0.5, accentA);
    edgeGrad.addColorStop(1, '#facc15');
    ctx.strokeStyle = edgeGrad;
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.roundRect(14, 14, canvas.width - 28, canvas.height - 28, 48);
    ctx.stroke();
    ctx.restore();

    if (vidUrl) {
      try {
        URL.revokeObjectURL(vidUrl);
      } catch {}
    }

    const dataUrl = canvas.toDataURL('image/png');
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    return { blob, dataUrl };
  } catch {
    return { blob: null, dataUrl: '' };
  }
};

const readLocalRegistry = () => {
  try {
    const raw = JSON.parse(localStorage.getItem('sp_user_registry') || '{}');
    return raw && typeof raw === 'object' ? raw : {};
  } catch {
    return {};
  }
};

const saveLocalRegistry = (email, record) => {
  try {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) return;
    const current = readLocalRegistry();
    current[cleanEmail] = {
      ...(current[cleanEmail] || {}),
      ...record,
      email: cleanEmail,
      updatedAt: Date.now()
    };
    localStorage.setItem('sp_user_registry', JSON.stringify(current));
  } catch {}
};

let cachedDbPromise = null;
const openClipsDB = () => {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      return reject(new Error('IndexedDB not supported'));
    }
    const req = window.indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error);
    };
  });
  return cachedDbPromise;
};

const idbSaveClip = async (clipObj, activeEmail = '') => {
  try {
    const db = await openClipsDB();
    const owner = String(activeEmail || clipObj?.ownerEmail || '')
      .trim()
      .toLowerCase();
    return new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const { croppedUrl, ...persistable } = clipObj;
      tx.objectStore(IDB_STORE).put({
        ...persistable,
        ownerEmail: owner,
        savedAt: Date.now()
      });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch {
    return false;
  }
};

const idbGetClipsForAccount = async (activeEmail = '') => {
  const targetEmail = String(activeEmail || '')
    .trim()
    .toLowerCase();
  if (!targetEmail) return [];
  try {
    const db = await openClipsDB();
    return new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => {
        const items = (req.result || [])
          .filter((item) => String(item?.ownerEmail || '').trim().toLowerCase() === targetEmail)
          .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
        resolve(
          items.map((item) => {
            const baseUrl = item.blob instanceof Blob ? URL.createObjectURL(item.blob) : '';
            const trimHash =
              baseUrl && typeof item.startSec === 'number' && typeof item.endSec === 'number'
                ? `#t=${Math.floor(item.startSec)},${Math.floor(item.endSec)}`
                : '';
            return {
              ...item,
              croppedUrl: baseUrl ? `${baseUrl}${trimHash}` : ''
            };
          })
        );
      };
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
};

const idbDeleteClip = async (clipId) => {
  try {
    const db = await openClipsDB();
    return new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(clipId);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch {
    return false;
  }
};

const idbClearAllClips = async () => {
  try {
    const db = await openClipsDB();
    return new Promise((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch {
    return false;
  }
};

const buildClipPackage = (
  rawTopic,
  index = 0,
  partLabel = '',
  watermarkText = FIXED_BRAND_WATERMARK,
  durationLabel = '',
  hookText = ''
) => {
  const cleanTopic = (rawTopic || 'Insane Viral Moment').trim();
  // Use the selected/AI hook as the actual YouTube title, not only in the description.
  const cleanHook = String(hookText || '').replace(/\s+/g, ' ').trim();
  const titleBase = cleanHook || cleanTopic;
  const title = (partLabel && !cleanHook
    ? `${titleBase} (${partLabel})`
    : titleBase
  ).slice(0, 95);

  const hookLines = [
    `Watch till the end for ${cleanTopic} — this moment catches you completely off guard.`,
    `High-retention highlight from ${cleanTopic} crafted for fast Shorts & feed discovery.`,
    `Blink and you might miss what happens next in ${cleanTopic}.`,
    `Pure highlight energy from ${cleanTopic} — clipped for quick mobile viewing.`,
    `Unexpected turn in ${cleanTopic} that keeps viewers hooked till the final second.`
  ];

  const tagPools = [
    ['#Shorts', '#ViralShorts', '#TrendingNow'],
    ['#YouTubeShorts', '#MustWatch', '#ShortClip'],
    ['#ShortsFeed', '#ViralClip', '#ForYou']
  ];

  const words = cleanTopic
    .replace(/[^a-zA-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 1)
    .slice(0, 3)
    .map((w) => `#${w.charAt(0).toUpperCase()}${w.slice(1)}`);

  const pool = tagPools[index % tagPools.length];
  const combinedTags = Array.from(new Set(['#Shorts', ...words, ...pool])).slice(0, 5);
  const hashtags = combinedTags.join(' ');

  const openingLine = hookLines[index % hookLines.length];
  const metaBits = [
    partLabel ? `Segment: ${partLabel}` : '',
    durationLabel ? `Length: ${durationLabel}` : '',
    hookText ? `Hook: ${hookText}` : ''
  ]
    .filter(Boolean)
    .join(' • ');

  const description = [
    `${title} #Shorts`,
    '',
    openingLine,
    metaBits ? `\n${metaBits}` : '',
    '',
    hashtags,
    '',
    watermarkText
  ]
    .filter((line) => line !== undefined)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const hookScore = `${Math.min(99, 88 + ((index * 3) % 10))}/100`;

  return {
    title,
    category: 'Shorts',
    mediaFormat: 'short',
    hashtags,
    description,
    watermarkText,
    websiteUrl: getShortsPilotUrlByIndex(index),
    hookScore
  };
};

const buildThumbnailConcepts = (topic = 'VIRAL') => {
  const clean = (topic || 'VIRAL').trim().toUpperCase().slice(0, 18);
  return [
    {
      id: 't1',
      badge: 'HIGH CTR',
      hookText: 'WAIT FOR END 😱',
      subText: clean,
      accentText: 'text-amber-300',
      ctrScore: '9.6 CTR',
      gradient: 'from-pink-600 via-purple-900 to-slate-950',
      palette: ['#db2777', '#22d3ee', '#070510']
    },
    {
      id: 't2',
      badge: 'TRENDING',
      hookText: 'INSANE CLUTCH 🔥',
      subText: clean,
      accentText: 'text-cyan-300',
      ctrScore: '9.4 CTR',
      gradient: 'from-cyan-600 via-blue-950 to-slate-950',
      palette: ['#0891b2', '#ec4899', '#070510']
    },
    {
      id: 't3',
      badge: 'VIRAL',
      hookText: 'NO WAY!! 🤯',
      subText: clean,
      accentText: 'text-rose-300',
      ctrScore: '9.2 CTR',
      gradient: 'from-amber-500 via-rose-900 to-slate-950',
      palette: ['#f59e0b', '#a855f7', '#070510']
    }
  ];
};

const GoogleVerificationGuideModal = React.memo(
  ({
    isOpen,
    onClose,
    onConnectGoogle,
    isLoggingIn,
    blockedOptionName = ''
  }) => {
    const [stepIndex, setStepIndex] = useState(0);

    useEffect(() => {
      if (isOpen) setStepIndex(0);
    }, [isOpen]);

    if (!isOpen) return null;

    const guideSteps = [
      {
        badge: 'STEP 1 OF 3 • CLICK ADVANCED',
        title: '1. Select "Advanced" on the warning screen',
        desc: blockedOptionName
          ? `Sign in with Google to use "${blockedOptionName}". If Google verification is still pending, select "Advanced" on the warning screen.`
          : 'A warning may appear while Google verification is pending. Select "Advanced" in the lower-left corner.',
        renderVisual: () => (
          <div className="w-full rounded-2xl bg-white text-slate-900 p-3.5 shadow-inner border border-slate-300 space-y-2.5 select-none">
            <div className="flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-amber-500 text-white text-xs font-black flex items-center justify-center">
                !
              </span>
              <span className="text-[11px] font-extrabold text-slate-800">
                Google hasn&apos;t verified this app
              </span>
            </div>
            <p className="text-[9.5px] text-slate-600 leading-snug">
              The app is requesting access to sensitive info in your Google Account.
            </p>
            <div className="flex items-center justify-between pt-1">
              <span className="px-2.5 py-1 rounded-md bg-amber-100 border-2 border-rose-500 text-[10px] font-extrabold text-blue-700 animate-pulse">
                👆 Advanced
              </span>
              <span className="px-3 py-1 rounded bg-blue-600 text-white text-[10px] font-bold">
                Back to safety
              </span>
            </div>
          </div>
        )
      },
      {
        badge: 'STEP 2 OF 3 • GO TO SHORTSPILOT',
        title: '2. Select "Go to shortspilot.in"',
        desc: 'After opening Advanced, select the "Go to shortspilot.in (unsafe)" link to continue.',
        renderVisual: () => (
          <div className="w-full rounded-2xl bg-white text-slate-900 p-3.5 shadow-inner border border-slate-300 space-y-2 select-none">
            <div className="text-[10px] font-bold text-slate-500">Advanced options opened:</div>
            <p className="text-[9.5px] text-slate-600 leading-snug">
              Only continue if you understand the risks and trust the developer.
            </p>
            <div className="p-2 rounded-lg bg-cyan-50 border-2 border-rose-500 text-[10px] font-extrabold text-blue-700 underline animate-pulse">
              👆 Go to shortspilot.in (unsafe)
            </div>
          </div>
        )
      },
      {
        badge: 'STEP 3 OF 3 • ALLOW & CONTINUE',
        title: '3. Grant Permission and Continue',
        desc: 'On the next screen, review the YouTube upload permission and select "Continue" to connect your account.',
        renderVisual: () => (
          <div className="w-full rounded-2xl bg-white text-slate-900 p-3.5 shadow-inner border border-slate-300 space-y-2 select-none">
            <div className="text-[10.5px] font-extrabold text-slate-800">
              ShortsPilot AI wants access to your Google Account
            </div>
            <div className="flex items-center gap-2 text-[9.5px] text-slate-700 bg-slate-100 p-1.5 rounded">
              <span className="text-emerald-600 font-black">✓</span>
              <span>Manage &amp; upload your YouTube videos</span>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <span className="px-2.5 py-1 rounded border border-slate-300 text-[9.5px] text-slate-600">
                Cancel
              </span>
              <span className="px-3 py-1 rounded bg-blue-600 border-2 border-rose-500 text-white text-[10px] font-extrabold animate-pulse">
                👆 Continue
              </span>
            </div>
          </div>
        )
      }
    ];

    const current = guideSteps[stepIndex] || guideSteps[0];

    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85">
        <div className="relative w-full max-w-sm rounded-3xl bg-[#0b0818] border border-cyan-500/50 p-5 space-y-3.5 shadow-2xl">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close guide popup"
            className="absolute top-4 right-4 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="space-y-1 pr-6">
            <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/50 text-[10px] font-black tracking-wider text-emerald-300 shadow-[0_0_14px_rgba(16,185,129,0.18)]">
              HOW TO CONNECT SAFELY
            </span>
            <span className="inline-block px-2.5 py-0.5 rounded-full bg-cyan-500/15 border border-cyan-400/40 text-[10px] font-extrabold text-cyan-300">
              {current.badge}
            </span>
            <h3 className="text-sm font-extrabold text-white flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-cyan-300 shrink-0" />
              <span>{current.title}</span>
            </h3>
          </div>

          {current.renderVisual()}

          <p className="text-[11.5px] text-slate-200 leading-relaxed bg-[#120d24] p-3 rounded-2xl border border-purple-500/30">
            {current.desc}
          </p>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setStepIndex((prev) => Math.max(0, prev - 1))}
              disabled={stepIndex === 0}
              className="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs font-bold text-slate-300 disabled:opacity-35 cursor-pointer"
            >
              Prev
            </button>

            <div className="flex items-center gap-1.5">
              {guideSteps.map((_, idx) => (
                <button
                  key={idx}
                  type="button"
                  onClick={() => setStepIndex(idx)}
                  aria-label={`Guide step ${idx + 1}`}
                  className={`h-2 rounded-full transition-all cursor-pointer ${
                    stepIndex === idx ? 'w-5 bg-cyan-400' : 'w-2 bg-slate-600'
                  }`}
                />
              ))}
            </div>

            <button
              type="button"
              onClick={() =>
                setStepIndex((prev) => Math.min(guideSteps.length - 1, prev + 1))
              }
              disabled={stepIndex === guideSteps.length - 1}
              className="px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs font-bold text-cyan-300 disabled:opacity-35 cursor-pointer"
            >
              Next
            </button>
          </div>

          <button
            type="button"
            onClick={onConnectGoogle}
            disabled={isLoggingIn}
            className="w-full py-3 rounded-2xl bg-[#4285F4] hover:bg-blue-500 text-white font-extrabold text-xs flex items-center justify-center gap-2 cursor-pointer shadow-lg disabled:opacity-60"
          >
            <Youtube className="w-4 h-4 text-white" />
            <span>{isLoggingIn ? 'Connecting...' : 'Connect Google'}</span>
          </button>
          <p className="text-center text-[11px] text-slate-400">
            By continuing, you acknowledge our{' '}
            <a
              href="https://shortspilot.in/privacy.html"
              target="_blank"
              rel="noopener noreferrer"
              className="text-cyan-300 hover:underline font-semibold"
            >
              Privacy Policy
            </a>.
          </p>
        </div>
      </div>
    );
  }
);

const ClipActionShortcuts = React.memo(
  ({ clip, onPreview, onCopyDescription, onSendThumbAI }) => {
    const youtubeUrl = clip?.youtubeVideoId
      ? `https://www.youtube.com/shorts/${clip.youtubeVideoId}`
      : 'https://studio.youtube.com/channel/UC/videos';

    return (
      <div className="pt-2 mt-1 border-t border-white/10 space-y-1.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => onPreview?.(clip)}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-purple-600/25 hover:bg-purple-600/40 border border-purple-400/40 text-purple-200 text-[10.5px] font-extrabold cursor-pointer transition"
          >
            <Play className="w-3 h-3 fill-purple-200" />
            <span>Watch Clip</span>
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onCopyDescription?.(clip)}
              title="Copy Description & #Tags"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/15 text-cyan-300 text-[10.5px] font-bold cursor-pointer transition"
            >
              <Copy className="w-3 h-3" />
              <span>Copy Desc</span>
            </button>

            <a
              href={youtubeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-red-600/25 hover:bg-red-600/40 border border-red-400/40 text-red-200 text-[10.5px] font-extrabold transition"
            >
              <Youtube className="w-3.5 h-3.5 text-red-400" />
              <span>{clip?.youtubeVideoId ? 'Open Short' : 'YouTube'}</span>
              <ExternalLink className="w-3 h-3 opacity-80" />
            </a>
          </div>
        </div>

      </div>
    );
  }
);

const ChannelAvatarBadge = React.memo(({ googleUser, sizeClass = 'w-10 h-10' }) => {
  const safeAvatar = sanitizeMediaUrl(googleUser?.avatar);
  if (googleUser?.email && safeAvatar) {
    return (
      <div className="relative shrink-0">
        <img
          src={safeAvatar}
          alt={googleUser?.name || googleUser?.email || 'Google Account'}
          className={`${sizeClass} rounded-full object-cover border-2 border-emerald-400 shadow-md`}
        />
        <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-emerald-500 border-2 border-[#090614]" />
      </div>
    );
  }
  return (
    <div
      className={`${sizeClass} rounded-full bg-red-600/20 border border-red-500/40 flex items-center justify-center shrink-0`}
    >
      <Youtube className="w-5 h-5 text-red-500" />
    </div>
  );
});

const GoogleUserLogo = React.memo(({ googleUser, onClick }) => {
  const safeAvatar = sanitizeMediaUrl(googleUser?.avatar);
  return (
    <button
      type="button"
      onClick={onClick}
      title={googleUser?.email ? `${googleUser.email} (Google Connected)` : 'Connect Google'}
      className="w-9 h-9 rounded-full bg-white p-[1.5px] flex items-center justify-center cursor-pointer overflow-hidden shadow shrink-0"
    >
      {safeAvatar ? (
        <img
          src={safeAvatar}
          alt="Google Profile"
          className="w-full h-full rounded-full object-cover"
        />
      ) : googleUser?.email ? (
        <span className="w-full h-full rounded-full bg-[#4285F4] text-white text-xs font-black flex items-center justify-center uppercase">
          {googleUser.email[0]}
        </span>
      ) : (
        <span className="text-sm font-black text-[#4285F4] leading-none">G</span>
      )}
    </button>
  );
});

const DesktopSidebar = React.memo(
  ({
    activeTab,
    onSelectTab,
    onTriggerUpload,
    onOpenSplitter,
    onOpenThumbnail,
    onOpenPricing,
    onOpenAdmin,
    onOpenTerms,
    onGoogleLogin,
    onGoogleLogout,
    isGoogleConnected,
    isLoggingIn,
    googleUser,
    monthlyPrice,
    yearlyPrice,
    videoCount
  }) => (
    <aside className="hidden lg:flex flex-col justify-between w-64 shrink-0 bg-[#090614] border-r border-purple-500/20 p-5 sticky top-0 h-screen z-30">
      <div className="space-y-5">
        <button type="button" onClick={() => onSelectTab('home')} aria-label="ShortsPilot home" className="flex items-center w-full cursor-pointer text-left">
          <img src="/shortspilot-logo.png" alt="ShortsPilot.in" className="w-full max-w-[210px] h-[76px] object-contain object-left" />
        </button>

        <div
          onClick={() => (!isGoogleConnected ? onGoogleLogin() : onSelectTab('settings'))}
          className={`p-2.5 rounded-2xl border flex items-center gap-2.5 cursor-pointer transition-all ${
            isGoogleConnected
              ? 'bg-emerald-500/10 border-emerald-400/50'
              : 'bg-[#120c24] border-amber-400/50 hover:border-cyan-400/60'
          }`}
        >
          <ChannelAvatarBadge googleUser={googleUser} sizeClass="w-10 h-10" />
          <div className="min-w-0">
            <div className="text-xs font-extrabold text-white truncate">
              {isLoggingIn
                ? 'Connecting...'
                : isGoogleConnected
                ? googleUser?.name || googleUser?.email
                : 'Connect Google'}
            </div>
            <div
              className={`text-[10px] font-bold truncate ${
                isGoogleConnected ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {isGoogleConnected ? '✅ Connected' : 'Click for 3-Step Guide'}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onTriggerUpload}
          className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-cyan-400 via-blue-500 to-fuchsia-500 text-white font-extrabold text-xs flex items-center justify-center gap-2 shadow-lg cursor-pointer hover:opacity-95 active:scale-95 transition-all"
        >
          <Plus className="w-4 h-4" />
          <span>Upload &amp; Auto-Post Shorts</span>
        </button>

        <div className="space-y-1.5 text-xs font-bold">
          <div className="text-[10px] uppercase tracking-wider text-slate-500 px-2 pb-1">
            PC Workspace
          </div>
          <button
            type="button"
            onClick={() => onSelectTab('home')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition-all ${
              activeTab === 'home'
                ? 'bg-pink-500/20 text-pink-300 border border-pink-500/40'
                : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <Home className="w-4 h-4" />
            <span>Dashboard Overview</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('referrals')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition-all ${
              activeTab === 'referrals'
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-emerald-300 hover:bg-emerald-500/10'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Refer &amp; Earn</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('analytics')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition-all ${
              activeTab === 'analytics'
                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <ChartIcon className="w-4 h-4" />
            <span>Channel Analytics</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('projects')}
            className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl cursor-pointer transition-all ${
              activeTab === 'projects'
                ? 'bg-purple-500/20 text-purple-300 border border-purple-500/40'
                : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <div className="flex items-center gap-3">
              <FolderKanban className="w-4 h-4" />
              <span>Queue Vault</span>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-purple-500/25 text-[10px] text-purple-200">
              {videoCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('settings')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition-all ${
              activeTab === 'settings'
                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <Settings className="w-4 h-4" />
            <span>Control &amp; Settings</span>
          </button>

          <div className="text-[10px] uppercase tracking-wider text-slate-500 px-2 pt-3 pb-1">
            AI Studio Tools
          </div>

          <button
            type="button"
            onClick={onOpenSplitter}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-pink-300 hover:bg-pink-500/15 cursor-pointer transition-all"
          >
            <Scissors className="w-4 h-4" />
            <span>AI Clip Cutter (1, 3, 5)</span>
          </button>

          <button
            type="button"
            onClick={onOpenThumbnail}
            className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-cyan-300 hover:bg-cyan-500/15 cursor-pointer transition-all"
          >
            <ImageIcon className="w-4 h-4" />
            <span>9:16 Thumbnail Preset</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectTab('competitors')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition-all ${activeTab === 'competitors' ? 'bg-cyan-500/15 text-cyan-200 border border-cyan-400/30' : 'text-cyan-300 hover:bg-cyan-500/10'}`}
          >
            <ChartIcon className="w-4 h-4" />
            <span>Competitor Analysis</span>
          </button>
          <button
            type="button"
            onClick={() => onSelectTab('ai-editor')}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl cursor-pointer transition-all ${activeTab === 'ai-editor' ? 'bg-fuchsia-500/15 text-fuchsia-200 border border-fuchsia-400/30' : 'text-fuchsia-300 hover:bg-fuchsia-500/10'}`}
          >
            <Scissors className="w-4 h-4" />
            <span>AI Video Editor</span>
          </button>
        </div>
      </div>

      <div className="space-y-2.5 pt-4 border-t border-purple-500/20">
        <button
          type="button"
          onClick={onOpenPricing}
          className="w-full p-3 rounded-2xl bg-gradient-to-r from-amber-500/20 to-pink-500/20 border border-amber-400/50 text-left cursor-pointer hover:border-amber-300 transition-all"
        >
          <div className="flex items-center justify-between text-xs font-extrabold text-amber-300">
            <span>VIP Offer Active</span>
            <Crown className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
          </div>
          <div className="text-[10px] text-slate-300 mt-1">
            ₹{monthlyPrice}/mo • ₹{yearlyPrice}/yr
          </div>
        </button>

        {isGoogleConnected && (
          <button
            type="button"
            onClick={onGoogleLogout}
            className="w-full py-2 px-3 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-extrabold flex items-center justify-center gap-2 cursor-pointer hover:bg-rose-500/25"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Disconnect Google</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenAdmin}
          className="w-full py-2.5 px-3 rounded-xl bg-purple-600/20 border border-purple-500/40 text-purple-300 text-xs font-extrabold cursor-pointer hover:bg-purple-600/30"
        >
          🔐 Full Control Admin Console
        </button>

        <button
          type="button"
          onClick={onOpenTerms}
          className="w-full py-1.5 px-3 rounded-xl text-slate-400 hover:text-cyan-300 text-[10.5px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition"
        >
          <FileText className="w-3.5 h-3.5" />
          <span>Terms &amp; Conditions</span>
        </button>

        <div className="text-[9.5px] text-center text-slate-500 font-mono">
          Developed by shortspilot.in
        </div>
      </div>
    </aside>
  )
);

const TopHeader = React.memo(
  ({
    tier,
    hasUnread,
    googleUser,
    isGoogleConnected,
    isLoggingIn,
    onOpenDrawer,
    onGoHome,
    onOpenPricing,
    onOpenNotifications,
    onGoogleLogin,
    onGoogleLogout,
    onOpenSettings
  }) => (
    <header className="flex items-center justify-between px-4 lg:px-8 pt-4 pb-3 bg-[#090614]/95 backdrop-blur sticky top-0 z-30 border-b border-purple-500/15">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenDrawer}
          className="lg:hidden p-1.5 rounded-xl text-slate-200 hover:text-white cursor-pointer"
        >
          <Menu className="w-6 h-6" />
        </button>
        <button type="button" onClick={onGoHome} aria-label="ShortsPilot home" className="flex items-center cursor-pointer">
          <img src="/shortspilot-logo.png" alt="ShortsPilot.in" className="h-11 sm:h-12 w-auto max-w-[190px] object-contain" />
        </button>

        <div className="hidden lg:flex items-center gap-2.5">
          <span
            className={`px-2.5 py-1 rounded-full border text-[11px] font-extrabold ${
              isGoogleConnected
                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                : 'bg-amber-500/15 border-amber-400/40 text-amber-300'
            }`}
          >
            {isGoogleConnected ? '● Google Connected ✅' : '● Login Required for Options'}
          </span>
          <span className="text-xs text-slate-400">
            Brand: <b className="text-cyan-300 font-mono">Developed by shortspilot.in</b>
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {!isGoogleConnected ? (
          <button
            type="button"
            onClick={onGoogleLogin}
            disabled={isLoggingIn}
            className="px-3 py-1.5 rounded-full bg-[#4285F4] hover:bg-blue-500 text-white font-extrabold text-xs cursor-pointer shadow disabled:opacity-60"
          >
            {isLoggingIn ? 'Connecting...' : 'Connect Google'}
          </button>
        ) : null}

        <button
          type="button"
          onClick={onOpenPricing}
          className="px-3 py-1.5 rounded-full bg-[#1f1608] border border-amber-400/70 text-amber-300 font-extrabold text-xs flex items-center gap-1 cursor-pointer"
        >
          <Crown className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
          <span>{tier === 'pro' ? 'VIP Active' : 'Offer ₹99'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenNotifications}
          className="relative p-2 rounded-full bg-[#120d24] border border-purple-500/30 text-slate-200 cursor-pointer"
        >
          <Bell className="w-4 h-4" />
          {hasUnread && <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-rose-500" />}
        </button>

        <GoogleUserLogo googleUser={googleUser} onClick={onOpenSettings} />
      </div>
    </header>
  )
);

const MobileBottomNavBar = React.memo(({ activeTab, onSelectTab, onTriggerUpload }) => (
  <nav className="lg:hidden fixed bottom-0 left-0 right-0 h-20 bg-[#090614] border-t border-purple-500/25 px-3 flex items-center justify-around z-30">
    <button
      type="button"
      onClick={() => onSelectTab('home')}
      className={`flex flex-col items-center gap-1 py-1 px-3 cursor-pointer ${
        activeTab === 'home' ? 'text-pink-400 font-extrabold' : 'text-slate-400'
      }`}
    >
      <Home className="w-5 h-5" />
      <span className="text-[10.5px]">Home</span>
    </button>
    <button
      type="button"
      onClick={() => onSelectTab('analytics')}
      className={`flex flex-col items-center gap-1 py-1 px-3 cursor-pointer ${
        activeTab === 'analytics' ? 'text-cyan-400 font-extrabold' : 'text-slate-400'
      }`}
    >
      <ChartIcon className="w-5 h-5" />
      <span className="text-[10.5px]">Analytics</span>
    </button>
    <div className="relative -top-4">
      <button
        type="button"
        onClick={onTriggerUpload}
        className="w-14 h-14 rounded-full bg-gradient-to-tr from-purple-600 via-pink-500 to-cyan-400 p-[2px] shadow-lg flex items-center justify-center cursor-pointer active:scale-95 transition-transform"
      >
        <div className="w-full h-full rounded-full bg-[#160b2e] flex flex-col items-center justify-center px-2.5 py-2">
          <Plus className="w-5 h-5 text-white" />
          <span className="text-[8px] font-extrabold text-white -mt-0.5">Shorts</span>
        </div>
      </button>
    </div>
    <button
      type="button"
      onClick={() => onSelectTab('projects')}
      className={`flex flex-col items-center gap-1 py-1 px-3 cursor-pointer ${
        activeTab === 'projects' ? 'text-purple-400 font-extrabold' : 'text-slate-400'
      }`}
    >
      <FolderKanban className="w-5 h-5" />
      <span className="text-[10.5px]">Projects</span>
    </button>
    <button
      type="button"
      onClick={() => onSelectTab('settings')}
      className={`flex flex-col items-center gap-1 py-1 px-3 cursor-pointer ${
        activeTab === 'settings' ? 'text-amber-400 font-extrabold' : 'text-slate-400'
      }`}
    >
      <Settings className="w-5 h-5" />
      <span className="text-[10.5px]">Settings</span>
    </button>
  </nav>
));

function PrivacyPolicyPage() {
  const updated = 'November 28, 2026';
  return (
    <main className="min-h-screen bg-[#05030a] text-slate-100 px-5 py-12">
      <article className="mx-auto max-w-3xl rounded-3xl border border-slate-800 bg-[#100b1e] p-6 sm:p-10 space-y-6">
        <a href="/" className="text-sm text-cyan-300 hover:underline">← Back to ShortsPilot</a>
        <header className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-[0.25em] text-cyan-300">ShortsPilot</p>
          <h1 className="text-3xl sm:text-4xl font-extrabold">Privacy Policy</h1>
          <p className="text-sm text-slate-400">Last updated: {updated}</p>
        </header>
        <p className="leading-7 text-slate-300">This Privacy Policy explains how ShortsPilot handles information when you use our website and services. By using ShortsPilot, you acknowledge the practices described below.</p>
        <section className="space-y-2"><h2 className="text-xl font-bold">1. Information we handle</h2><p className="leading-7 text-slate-300">Depending on the features you use, ShortsPilot may handle your name, email address, account identifiers, preferences, video details, upload and scheduling settings, and information you choose to provide to support. If you connect Google or YouTube, the service may receive account and channel information and authorization tokens permitted by the Google permissions you approve.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">2. How we use information</h2><p className="leading-7 text-slate-300">We use information to provide and operate ShortsPilot, connect your account to Google and YouTube, prepare and schedule content at your request, maintain your settings, troubleshoot issues, protect the service, and respond to support requests.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">3. Google and YouTube services</h2><p className="leading-7 text-slate-300">When you connect Google or YouTube, their services process information under their own terms and privacy policies. ShortsPilot only uses the access you authorize to provide the features you request. You can revoke ShortsPilot's Google account access from your Google Account security settings.</p><p className="text-sm text-slate-400">Google Privacy Policy: https://policies.google.com/privacy</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">4. Storage and security</h2><p className="leading-7 text-slate-300">Some settings and session information may be stored in your browser. Service data may also be processed or stored by infrastructure providers used to operate ShortsPilot, including Firebase. We use reasonable safeguards, but no online service or storage method can be guaranteed to be completely secure.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">5. Sharing</h2><p className="leading-7 text-slate-300">We do not sell your personal information. Information may be processed by service providers that help operate the website, or disclosed when required by law or reasonably necessary to protect the service, its users, or their rights.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">6. Retention and deletion</h2><p className="leading-7 text-slate-300">We retain information for as long as needed to provide the service, meet legitimate operational needs, and comply with applicable requirements. You can disconnect Google access through your Google Account settings. To request deletion of information associated with your ShortsPilot account, contact our support team.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">7. Children's privacy</h2><p className="leading-7 text-slate-300">ShortsPilot is not intended for children under 13, and we do not knowingly collect personal information from children under 13.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">8. Changes to this policy</h2><p className="leading-7 text-slate-300">We may update this policy from time to time. The revised version will be posted on this page with an updated date.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">9. Contact</h2><p className="leading-7 text-slate-300">For privacy questions or deletion requests, contact: <a className="text-cyan-300 underline" href="mailto:omvidhate30@gmail.com">omvidhate30@gmail.com</a>.</p></section>
      </article>
    </main>
  );
}

function TermsOfServicePage() {
  const updated = 'November 30, 2026';
  return (
    <main className="min-h-screen bg-[#05030a] text-slate-100 px-5 py-12">
      <article className="mx-auto max-w-3xl rounded-3xl border border-slate-800 bg-[#100b1e] p-6 sm:p-10 space-y-6">
        <a href="/" className="text-sm text-cyan-300 hover:underline">← Back to ShortsPilot</a>
        <header className="space-y-2">
          <p className="text-xs font-bold uppercase tracking-[0.25em] text-cyan-300">ShortsPilot</p>
          <h1 className="text-3xl sm:text-4xl font-extrabold">Terms of Service</h1>
          <p className="text-sm text-slate-400">Last updated: {updated}</p>
        </header>
        <p className="leading-7 text-slate-300">These Terms of Service (“Terms”) apply to your access to and use of the ShortsPilot website and services. By accessing or using ShortsPilot, you agree to these Terms. If you do not agree, do not use the service.</p>
        <section className="space-y-2"><h2 className="text-xl font-bold">1. About ShortsPilot</h2><p className="leading-7 text-slate-300">ShortsPilot provides tools intended to help users prepare, organize, schedule, and manage short-form video content and related social media workflows. Available features may change, depend on your plan, or be temporarily unavailable.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">2. Eligibility and your account</h2><p className="leading-7 text-slate-300">You must be legally able to enter into a binding agreement to use the service. You are responsible for keeping your account credentials and connected accounts secure, providing accurate information, and all activity performed through your account. Notify us promptly if you believe your account has been accessed without permission.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">3. Connected services and permissions</h2><p className="leading-7 text-slate-300">Some features may require you to connect third-party services such as Google, YouTube, or Instagram. When you connect an account, you authorize the access and actions described in the permission screens and settings you approve. You can disconnect or revoke access through the relevant third-party account settings. Your use of third-party services is also governed by their own terms and policies. ShortsPilot is not endorsed by or affiliated with Google, YouTube, Instagram, or Meta unless expressly stated.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">4. Your content and responsibilities</h2><p className="leading-7 text-slate-300">You retain responsibility for videos, images, captions, music, and other material that you upload, process, schedule, or publish through ShortsPilot (“Your Content”). You represent that you own or have all permissions, licences, and rights needed to use and publish Your Content. You are responsible for reviewing content, captions, privacy settings, audience settings, and publishing times before content is posted.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">5. Acceptable use</h2><p className="leading-7 text-slate-300">You must not use ShortsPilot to break any law, infringe another person’s rights, distribute harmful or misleading material, spam or manipulate engagement, interfere with the service, attempt unauthorized access, or violate the terms, policies, or technical limits of a connected platform. We may restrict or suspend access where we reasonably believe these Terms or applicable rules have been violated.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">6. Publishing, scheduling, and availability</h2><p className="leading-7 text-slate-300">Scheduling and publishing depend on factors including your settings, account permissions, network connectivity, and third-party platform availability and rules. We do not guarantee that a video will be processed, scheduled, or published at a particular time, or that a third-party platform will accept or retain it. You should check the status of important posts in the relevant platform account.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">7. Plans, payments, and cancellations</h2><p className="leading-7 text-slate-300">Certain features may require payment. Prices, plan features, billing periods, and applicable taxes will be shown at checkout or on the relevant pricing page. Payments may be processed by a third-party payment provider and are subject to that provider’s terms. Unless required by applicable law or expressly stated at purchase, payments are not refundable. Any cancellation or plan change will take effect as described at the time of purchase.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">8. Intellectual property</h2><p className="leading-7 text-slate-300">ShortsPilot and its software, branding, design, and other service materials are owned by or licensed to the service operator and are protected by applicable intellectual property laws. These Terms give you a limited, revocable, non-exclusive right to use the service for its intended purpose. No other rights are transferred to you.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">9. Suspension and termination</h2><p className="leading-7 text-slate-300">You may stop using ShortsPilot at any time and disconnect third-party accounts through their account settings. We may suspend or end access to all or part of the service if needed to protect users or the service, comply with law, address misuse, or enforce these Terms. Provisions that by their nature should continue after termination will remain in effect.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">10. Disclaimers and limitation of liability</h2><p className="leading-7 text-slate-300">To the extent permitted by law, ShortsPilot is provided on an “as available” basis without warranties that the service will be uninterrupted, error-free, or compatible with every device or platform. To the extent permitted by law, the service operator will not be liable for indirect, incidental, special, consequential, or punitive losses, or for loss of data, revenue, or opportunities arising from use of the service. Nothing in these Terms excludes liability that cannot legally be excluded.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">11. Changes to these Terms</h2><p className="leading-7 text-slate-300">We may update these Terms from time to time. The updated Terms will be posted on this page with a revised “Last updated” date. Your continued use of ShortsPilot after an update means you accept the updated Terms, to the extent permitted by law.</p></section>
        <section className="space-y-2"><h2 className="text-xl font-bold">12. Contact</h2><p className="leading-7 text-slate-300">For questions about these Terms or ShortsPilot, contact <a className="text-cyan-300 underline" href="mailto:omvidhate30@gmail.com">omvidhate30@gmail.com</a>.</p></section>
      </article>
    </main>
  );
}

export default function App() {
  const [googleUser, setGoogleUser] = useState(() => {
    try {
      const saved =
        localStorage.getItem('sp_google_user') || localStorage.getItem('shortspilot_google_user');
      const parsed = saved ? JSON.parse(saved) : null;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  });

  const [youtubeAccessToken, setYoutubeAccessToken] = useState(
    () =>
      localStorage.getItem('sp_yt_access_token') ||
      localStorage.getItem('shortspilot_yt_access_token') ||
      ''
  );

  const [youtubeRefreshToken, setYoutubeRefreshToken] = useState(
    () =>
      localStorage.getItem('sp_yt_refresh_token') ||
      localStorage.getItem('shortspilot_yt_refresh_token') ||
      ''
  );

  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [isAuthGateModalOpen, setIsAuthGateModalOpen] = useState(false);
  // Do not display fabricated activity figures. A verified live count needs RTDB presence rules.
  const [blockedOptionName, setBlockedOptionName] = useState('');
  const [isGoogleAccountModalOpen, setIsGoogleAccountModalOpen] = useState(false);
  const [manualGoogleEmail, setManualGoogleEmail] = useState('');
  const [manualGoogleName, setManualGoogleName] = useState('');

  const isGoogleConnected = Boolean(googleUser?.email);
  const isOwnerAdmin = Boolean(
    OWNER_ADMIN_EMAIL &&
      OWNER_ADMIN_EMAIL !== 'YOUR_OWNER_GMAIL@gmail.com' &&
      String(googleUser?.email || '').trim().toLowerCase() === OWNER_ADMIN_EMAIL.toLowerCase()
  );
  const activeAccountEmail = getActiveAccountKey(googleUser);
  const [referralCopied, setReferralCopied] = useState(false);
  const [referralRecords, setReferralRecords] = useState([]);
  const [referralPlanRecords, setReferralPlanRecords] = useState({});
  const referralSeed = String(googleUser?.sub || googleUser?.id || googleUser?.email || 'guest').toLowerCase();
  const referralHash = Array.from(referralSeed).reduce((hash, char) => ((hash * 31) + char.charCodeAt(0)) >>> 0, 7);
  const referralCode = `SP${referralHash.toString(36).toUpperCase()}`;
  const referralLink = `https://www.shortspilot.in/?ref=${referralCode}`;
  const handleCopyReferralLink = async () => {
    try {
      await navigator.clipboard.writeText(referralLink);
      setReferralCopied(true);
      window.setTimeout(() => setReferralCopied(false), 2200);
    } catch {
      window.prompt('Copy your ShortsPilot referral link:', referralLink);
    }
  };
  const pendingActionRef = useRef(null);

  const openGoogleGuidePopup = useCallback((actionFn = null, optionLabel = 'Google Login') => {
    pendingActionRef.current = actionFn || null;
    setBlockedOptionName(optionLabel);
    setIsAuthGateModalOpen(true);
  }, []);

  const requireGoogleAuth = useCallback(
    (actionFn, optionLabel = 'this option') => {
      if (isGoogleConnected) {
        actionFn?.();
        return true;
      }
      openGoogleGuidePopup(actionFn, optionLabel);
      return false;
    },
    [isGoogleConnected, openGoogleGuidePopup]
  );

  const [globalConfig, setGlobalConfig] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('sp_global_config') || 'null');
      if (saved && typeof saved === 'object') {
        return {
          ...saved,
          monthlyOriginalPrice: '499',
          monthlyPrice: saved.monthlyPrice || '99',
          yearlyOriginalPrice: '6999',
          yearlyPrice: saved.yearlyPrice || '3999',
          watermarkText: FIXED_BRAND_WATERMARK,
          ownerAlertEmail: saved.ownerAlertEmail || '',
          paymentWebhookUrl: saved.paymentWebhookUrl || '',
          ytAutoUploadActive: saved.ytAutoUploadActive !== false,
          autoShortsGeneration: saved.autoShortsGeneration !== false,
          autoScheduleEnabled: saved.autoScheduleEnabled !== false,
          globalEmergencyStop: Boolean(saved.globalEmergencyStop),
          shortsOnlyMode: saved.shortsOnlyMode !== false,
          maintenanceMode: Boolean(saved.maintenanceMode),
          announcementBanner: saved.announcementBanner || '',
          blockedEmails: Array.isArray(saved.blockedEmails) ? saved.blockedEmails : [],
          adsEnabled: saved.adsEnabled !== false,
          adBadgeText: saved.adBadgeText || 'SPONSORED AD',
          adTitleText:
            saved.adTitleText || 'Upgrade to Yearly VIP (₹3,999/yr) for Priority 4x Daily Shorts Slots',
          adCtaLabel: saved.adCtaLabel || 'Explore VIP',
          adDescriptionText: saved.adDescriptionText || '',
          adClickUrl: saved.adClickUrl || 'https://www.shortspilot.in'
        };
      }
    } catch {}
    return {
      receiverUpi: '9767905729@paytm',
      monthlyOriginalPrice: '499',
      monthlyPrice: '99',
      yearlyOriginalPrice: '6999',
      yearlyPrice: '3999',
      couponCode: 'SAVE200',
      couponDiscount: '200',
      freeLimit: 3,
      watermarkText: FIXED_BRAND_WATERMARK,
      ownerAlertEmail: '',
      paymentWebhookUrl: '',
      ytAutoUploadActive: true,
      autoShortsGeneration: true,
      autoScheduleEnabled: true,
      globalEmergencyStop: false,
      shortsOnlyMode: true,
      maintenanceMode: false,
      announcementBanner: '',
      blockedEmails: [],
      adsEnabled: true,
      adBadgeText: 'SPONSORED AD',
      adTitleText:
        'Upgrade to Yearly VIP (₹3,999/yr) for Priority 4x Daily Shorts Slots',
      adCtaLabel: 'Explore VIP',
      adDescriptionText: '',
      adClickUrl: 'https://www.shortspilot.in'
    };
  });

  const [igData, setIgData] = useState({ username: '', token: '', connected: false });
  const [igUsernameDraft, setIgUsernameDraft] = useState('');
  const [igTokenDraft, setIgTokenDraft] = useState('');
  const [isIgModalOpen, setIsIgModalOpen] = useState(false);
  const [igError, setIgError] = useState('');
  // Choose publishing destinations for each newly uploaded clip. Instagram remains testing-only until Meta OAuth/API publishing is implemented.
  const [publishTargets, setPublishTargets] = useState({ youtube: true, instagram: false });

  const [activeTab, setActiveTab] = useState('home');
  const [tier, setTier] = useState('free');
  const [videoQueue, setVideoQueue] = useState([]);
  const [shortsStatusTab, setShortsStatusTab] = useState('error');

  const [clipSplitCount, setClipSplitCount] = useState(3);
  const [isSplitterModalOpen, setIsSplitterModalOpen] = useState(false);
  // Compact AI Trending SEO panel. Live trend feeds are not claimed unless a verified provider is connected.
  const [isTrendingSeoExpanded, setIsTrendingSeoExpanded] = useState(false);
  const [trendingSeoKeywords, setTrendingSeoKeywords] = useState('');

  const [isThumbnailModalOpen, setIsThumbnailModalOpen] = useState(false);
  const [thumbTopicInput, setThumbTopicInput] = useState('');
  const [selectedThumbConcept, setSelectedThumbConcept] = useState(
    () => buildThumbnailConcepts('VIRAL')[0]
  );
  const [thumbConcepts, setThumbConcepts] = useState(() => buildThumbnailConcepts('VIRAL'));

  const [selectedTimeSlot] = useState(() => {
    const now = new Date();
    const currentMinutes = now.getHours() * 60 + now.getMinutes();
    const upcoming =
      DAILY_AUTO_SLOTS.find((s) => s.hour * 60 + s.minute > currentMinutes) || DAILY_AUTO_SLOTS[0];
    return `${upcoming.label} • 4 Daily Slots`;
  });

  const [autoPublishStatus, setAutoPublishStatus] = useState('');

  const shortsQueueGroups = useMemo(() => {
    const successful = videoQueue.filter((clip) => Boolean(clip.youtubeVideoId));
    const errors = videoQueue.filter((clip) =>
      !clip.youtubeVideoId &&
      (Boolean(clip.uploadError) || String(clip.status || '').toLowerCase().includes('not uploaded'))
    );
    const scheduled = videoQueue.filter((clip) =>
      !clip.youtubeVideoId &&
      !clip.uploadError &&
      !String(clip.status || '').toLowerCase().includes('not uploaded')
    );
    return { error: errors, scheduled, successful };
  }, [videoQueue]);

  const visibleShortsQueue = shortsQueueGroups[shortsStatusTab] || [];
  const [manualPostMode, setManualPostMode] = useState(false);

  const [isNotificationOpen, setIsNotificationOpen] = useState(false);
  const [notificationsList, setNotificationsList] = useState([
    {
      id: 1,
      title: 'Auto-Post & Shorts Mode Active ✅',
      desc: 'Auto-posting is enabled by default for #Shorts.',
      unread: true
    }
  ]);

  const [showAiSupport, setShowAiSupport] = useState(false);
  const [supportMessages, setSupportMessages] = useState([
    {
      role: 'ai',
      text: 'Welcome! ShortsPilot is configured for automatic posting in #Shorts mode by default.'
    }
  ]);
  const [supportInput, setSupportInput] = useState('');

  const [isTermsOpen, setIsTermsOpen] = useState(false);
  const [isPricingOpen, setIsPricingOpen] = useState(false);
  const [selectedBilling, setSelectedBilling] = useState('yearly');
  const [upgradeReason] = useState('');

  const [isSettingsDrawerOpen, setIsSettingsDrawerOpen] = useState(false);
  const [previewClip, setPreviewClip] = useState(null);

  const [checkoutEmail, setCheckoutEmail] = useState(() => googleUser?.email || '');
  const [checkoutError, setCheckoutError] = useState('');
  const [checkoutPendingMsg, setCheckoutPendingMsg] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState(null);
  const [couponMessage, setCouponMessage] = useState('');

  const [isAdminOpen, setIsAdminOpen] = useState(false);
  const [adminPinInput, setAdminPinInput] = useState('');
  const [adminUnlocked, setAdminUnlocked] = useState(false);
  const [adminError, setAdminError] = useState('');
  const [adminActiveSection, setAdminActiveSection] = useState('overview');
  const [couponDraft, setCouponDraft] = useState({ code: '', discountType: 'percent', discountValue: '', planIds: 'all', expiresAt: '', maxUses: '', firstPurchaseOnly: true, active: true });
  const [couponEditorMessage, setCouponEditorMessage] = useState('');
  const [proTargetEmail, setProTargetEmail] = useState('');
  const [proActionStatus, setProActionStatus] = useState('');
  const [isSavingAdminConfig, setIsSavingAdminConfig] = useState(false);
  const [blockedEmailInput, setBlockedEmailInput] = useState('');
  const [liveDbUrl, setLiveDbUrl] = useState(
    () => localStorage.getItem('sp_firebase_url') || DEFAULT_FIREBASE_URL
  );
  const [transactions, setTransactions] = useState([]);
  const [registeredUsers, setRegisteredUsers] = useState([]);
  const [userSearch, setUserSearch] = useState('');

  const fileInputRef = useRef(null);
  const splitterInputRef = useRef(null);

  const dbBase = (liveDbUrl || DEFAULT_FIREBASE_URL).trim().replace(/\/$/, '');

  // Read referral activity and current plan records from Firebase.
  // The backend/payment integration must write /referrals entries for this list to populate.
  useEffect(() => {
    if (activeTab !== 'referrals' || !googleUser?.email || !dbBase) return;
    let cancelled = false;
    const loadReferralActivity = async () => {
      try {
        const [referralsRes, plansRes] = await Promise.all([
          fetch(`${dbBase}/referrals.json`),
          fetch(`${dbBase}/userPlans.json`)
        ]);
        if (!referralsRes.ok || !plansRes.ok) return;
        const [referralsData, plansData] = await Promise.all([
          referralsRes.json(),
          plansRes.json()
        ]);
        if (cancelled) return;
        const rows = referralsData && typeof referralsData === 'object'
          ? Object.entries(referralsData).map(([key, value]) => ({ id: key, ...(value || {}) }))
          : [];
        const myEmail = String(googleUser.email).trim().toLowerCase();
        const mine = rows.filter((item) =>
          String(item.referrerCode || item.referralCode || '').trim().toUpperCase() === referralCode ||
          String(item.referrerEmail || '').trim().toLowerCase() === myEmail
        );
        setReferralRecords(mine);
        setReferralPlanRecords(plansData && typeof plansData === 'object' ? plansData : {});
      } catch (error) {
        console.warn('Referral activity could not be loaded:', error);
      }
    };
    loadReferralActivity();
    return () => { cancelled = true; };
  }, [activeTab, googleUser?.email, referralCode, dbBase]);


  const isCurrentUserBlocked = useMemo(() => {
    const em = String(googleUser?.email || '').trim().toLowerCase();
    const blocked = Array.isArray(globalConfig?.blockedEmails)
      ? globalConfig.blockedEmails.map((x) => String(x).trim().toLowerCase())
      : [];
    const ownerEmail = String(OWNER_ADMIN_EMAIL || '').trim().toLowerCase();
    // Never apply the user blocklist to the configured owner account.
    return Boolean(em && em !== ownerEmail && blocked.includes(em));
  }, [googleUser?.email, globalConfig?.blockedEmails]);

  const handleCopyDescription = useCallback((clip) => {
    if (clip?.description && navigator.clipboard) {
      navigator.clipboard.writeText(clip.description).catch(() => {});
    }
  }, []);

  const handleSendThumbAI = useCallback(
    (clip, target = 'gemini') => {
      sendThumbnailPromptToAI({
        clip,
        customStyleNote: '',
        target,
        watermarkText: FIXED_BRAND_WATERMARK
      });
    },
    [globalConfig.watermarkText]
  );

  const applyConnectedGoogleProfile = useCallback((profile, tokens = {}) => {
    const cleanEmail = String(profile?.email || '').trim().toLowerCase();
    if (!cleanEmail) return;

    const userPayload = {
      name: profile.name || 'YouTube Creator',
      email: cleanEmail,
      avatar: profile.avatar || '',
      channelId: profile.channelId || '',
      connectedAt: Date.now()
    };

    setGoogleUser(userPayload);
    setCheckoutEmail(cleanEmail);
    try {
      localStorage.setItem('sp_google_user', JSON.stringify(userPayload));
      localStorage.setItem('shortspilot_google_user', JSON.stringify(userPayload));
    } catch {}

    if (tokens.accessToken) {
      setYoutubeAccessToken(tokens.accessToken);
      try {
        localStorage.setItem('sp_yt_access_token', tokens.accessToken);
        localStorage.setItem('shortspilot_yt_access_token', tokens.accessToken);
      } catch {}
    }

    if (tokens.refreshToken) {
      setYoutubeRefreshToken(tokens.refreshToken);
      try {
        localStorage.setItem('sp_yt_refresh_token', tokens.refreshToken);
        localStorage.setItem('shortspilot_yt_refresh_token', tokens.refreshToken);
      } catch {}
    }

    saveLocalRegistry(cleanEmail, {
      name: userPayload.name,
      avatar: userPayload.avatar,
      channelId: userPayload.channelId
    });

    setLoginError('');
    setIsAuthGateModalOpen(false);
    setIsGoogleAccountModalOpen(false);

    if (pendingActionRef.current) {
      const nextAction = pendingActionRef.current;
      pendingActionRef.current = null;
      setTimeout(() => nextAction?.(), 50);
    }
  }, []);

  const startGoogleLogin = useCallback(() => {
    setLoginError('');
    setIsLoggingIn(true);
    try {
      const origin =
        window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
          ? window.location.origin
          : FIXED_OAUTH_ORIGIN;
      // OAuth state contains routing context only. Never place a client secret in browser code/state.
      const payload = { origin };
      const statePayload = btoa(JSON.stringify(payload));
      const redirectUri = encodeURIComponent(`${origin}/api/youtube/callback`);
      const scope = encodeURIComponent(
        'openid email profile https://www.googleapis.com/auth/youtube.upload'
      );
      const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(
        GOOGLE_CLIENT_ID
      )}&redirect_uri=${redirectUri}&response_type=code&access_type=offline&prompt=consent&scope=${scope}&state=${encodeURIComponent(
        statePayload
      )}`;
      window.location.href = authUrl;
    } catch {
      setIsLoggingIn(false);
      setIsGoogleAccountModalOpen(true);
    }
  }, []);

  const logoutGoogle = useCallback(() => {
    setGoogleUser(null);
    setYoutubeAccessToken('');
    setYoutubeRefreshToken('');
    setActiveTab('home');
    setLoginError('');
    try {
      localStorage.removeItem('sp_google_user');
      localStorage.removeItem('shortspilot_google_user');
      localStorage.removeItem('sp_yt_access_token');
      localStorage.removeItem('shortspilot_yt_access_token');
      localStorage.removeItem('sp_yt_refresh_token');
      localStorage.removeItem('shortspilot_yt_refresh_token');
    } catch {}
  }, []);

  const refreshAccessToken = useCallback(async () => {
    if (!youtubeRefreshToken) return '';
    try {
      const res = await fetch('/api/youtube/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: youtubeRefreshToken })
      });
      const data = await res.json();
      if (res.ok && data.access_token) {
        setYoutubeAccessToken(data.access_token);
        try {
          localStorage.setItem('sp_yt_access_token', data.access_token);
          localStorage.setItem('shortspilot_yt_access_token', data.access_token);
        } catch {}
        return data.access_token;
      }
    } catch {}
    return '';
  }, [youtubeRefreshToken]);

  const uploadClipToYouTube = useCallback(
    async (clip) => {
      let token = youtubeAccessToken;
      if (!token && youtubeRefreshToken) {
        token = await refreshAccessToken();
      }
      if (!token) {
        return {
          uploaded: false,
          videoId: '',
          error: 'YouTube token not found. Please sign in with Google again.'
        };
      }

      let fileBlob = clip?.blob instanceof Blob ? clip.blob : null;
      if (!fileBlob || fileBlob.size === 0) {
        return {
          uploaded: false,
          videoId: '',
          error: 'The video file is missing or empty.'
        };
      }

      try {
        let media = await readVideoMetadataStrict(fileBlob);
        if (media.duration > SHORTS_SAFE_MAX_SECONDS) {
          return {
            uploaded: false,
            videoId: '',
            error:
              'A clip cannot be longer than 30 seconds. Split the source video into shorter clips.'
          };
        }
        const ratio = media.width / media.height;
        if (Math.abs(ratio - 9 / 16) > 0.025) {
          fileBlob = await createVerticalShortBlob(fileBlob, 0, media.duration);
          media = await readVideoMetadataStrict(fileBlob);
        }
        const finalRatio = media.width / media.height;
        if (media.height <= media.width || Math.abs(finalRatio - 9 / 16) > 0.04) {
          return {
            uploaded: false,
            videoId: '',
            error: `Short format verification failed (${media.width}x${media.height}). Upload was stopped.`,
          };
        }
        if (media.duration > SHORTS_SAFE_MAX_SECONDS) {
          return {
            uploaded: false,
            videoId: '',
            error: 'The converted clip is longer than 30 seconds.'
          };
        }
      } catch (mediaError) {
        return {
          uploaded: false,
          videoId: '',
          error: mediaError?.message || 'Video format verification failed'
        };
      }

      const cleanTitleBase = String(clip?.title || 'Viral Short')
        .replace(/\b\d{3,4}\s*x\s*\d{3,4}\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const cleanTitle = cleanTitleBase
        .replace(/\s+/g, ' ')
        .slice(0, 100);

      const metadata = {
        snippet: {
          title: cleanTitle,
          description: String(clip?.description || cleanTitle).slice(0, 4900),
          categoryId: '22'
        },
        status: {
          privacyStatus: 'public',
          selfDeclaredMadeForKids: false
        }
      };

      const sendUpload = async (bearerToken) => {
        const form = new FormData();
        form.append(
          'metadata',
          new Blob([JSON.stringify(metadata)], { type: 'application/json; charset=UTF-8' })
        );
        form.append(
          'file',
          fileBlob,
          `${String(clip?.title || 'short').replace(/[^\w.-]+/g, '_') || 'short'}.${
            fileBlob.type.includes('webm') ? 'webm' : 'mp4'
          }`
        );

        return fetch(
          'https://www.googleapis.com/upload/youtube/v3/videos?part=snippet,status&uploadType=multipart',
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${bearerToken}` },
            body: form
          }
        );
      };

      try {
        let res = await sendUpload(token);

        if (res.status === 401) {
          const fresh = await refreshAccessToken();
          if (fresh) {
            token = fresh;
            res = await sendUpload(fresh);
          }
        }

        const rawText = await res.text();
        let data = {};
        try {
          data = rawText ? JSON.parse(rawText) : {};
        } catch {
          data = {};
        }

        if (!res.ok || !data?.id) {
          return {
            uploaded: false,
            videoId: '',
            error:
              data?.error?.message ||
              data?.error_description ||
              `YouTube API Error (${res.status})`
          };
        }

        const videoId = String(data.id);
        let verified = false;
        try {
          const verifyResponse = await fetch(
            `https://www.googleapis.com/youtube/v3/videos?part=id,status,snippet&id=${encodeURIComponent(videoId)}`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          const verifyData = await verifyResponse.json().catch(() => ({}));
          verified = Boolean(verifyResponse.ok && verifyData?.items?.some((item) => item.id === videoId));
        } catch {
          // The upload returned a video ID, so preserve it and never upload it again automatically.
        }

        if (videoId && clip?.thumbnailBlob instanceof Blob && clip.thumbnailBlob.size > 0) {
          try {
            await fetch(
              `https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(
                videoId
              )}`,
              {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'image/png'
                },
                body: clip.thumbnailBlob
              }
            );
          } catch {}
        }

        return { uploaded: true, videoId, verified, error: verified ? '' : 'Upload accepted by YouTube; status verification is pending.' };
      } catch (err) {
        return {
          uploaded: false,
          videoId: '',
          uncertain: true,
          error: err?.message || 'Upload connection ended before YouTube confirmed the result. Check YouTube Studio before retrying.'
        };
      }
    },
    [youtubeAccessToken, youtubeRefreshToken, refreshAccessToken]
  );

  const handleRetryYouTubeUpload = useCallback(
    async (clip) => {
      if (!clip?.id) return;
      if (globalConfig?.globalEmergencyStop || globalConfig?.ytAutoUploadActive === false) {
        setLoginError('Owner has paused YouTube uploads from the admin console.');
        return;
      }
      setLoginError('');
      let ytRes = { uploaded: false, videoId: '', error: 'Upload failed' };
      const maxAttempts = 4;
      let attemptsMade = 0;

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        attemptsMade = attempt;
        setAutoPublishStatus(
          attempt === 1
            ? `Uploading Short to YouTube: ${clip.title}...`
            : `ShortsPilot is retrying YouTube upload (${attempt}/${maxAttempts})...`
        );

        setVideoQueue((prev) =>
          prev.map((item) =>
            item.id === clip.id
              ? {
                  ...item,
                  uploadAttemptCount: attempt,
                  uploadError: '',
                  status: attempt === 1
                    ? 'Uploading Short...'
                    : `Retrying YouTube Upload (${attempt}/${maxAttempts})...`
                }
              : item
          )
        );

        try {
          ytRes = await uploadClipToYouTube(clip);
        } catch (uploadException) {
          ytRes = {
            uploaded: false,
            videoId: '',
            uncertain: true,
            error: uploadException?.message || 'Upload connection ended before YouTube confirmed the result. Check YouTube Studio before retrying.'
          };
        }

        if ((ytRes.uploaded && ytRes.videoId) || ytRes.uncertain) break;

        if (attempt < maxAttempts) {
          await new Promise((resolve) =>
            setTimeout(resolve, 1500 * (2 ** (attempt - 1)))
          );
        }
      }

      setVideoQueue((prev) =>
        prev.map((item) => {
          if (item.id !== clip.id) return item;
          if (ytRes.uploaded && ytRes.videoId) {
            return {
              ...item,
              youtubeVideoId: ytRes.videoId,
              uploadError: '',
              uploadAttemptCount: 0,
              status: ytRes.verified ? `Uploaded SHORT (${ytRes.videoId}) · Verified ✅` : `Uploaded SHORT (${ytRes.videoId}) · Verification pending`
            };
          }
          return {
            ...item,
            uploadAttemptCount: attemptsMade,
            uploadError: ytRes.error || `Upload failed after ${attemptsMade} attempts`,
            status: ytRes.uncertain
              ? 'Upload result uncertain — check YouTube Studio before retrying'
              : `Not Uploaded after ${attemptsMade} attempts: ${ytRes.error || 'Failed'}`
          };
        })
      );

      if (!ytRes.uploaded) {
        setLoginError(
          ytRes.uncertain
            ? `YouTube upload result is uncertain. Check YouTube Studio before retrying: ${ytRes.error || 'Connection interrupted'}`
            : `YouTube upload failed after ${attemptsMade} attempts: ${ytRes.error || 'Upload failed'}`
        );
      }

      setAutoPublishStatus('');
    },
    [uploadClipToYouTube, globalConfig?.globalEmergencyStop, globalConfig?.ytAutoUploadActive]
  );

  useEffect(() => {
    if (manualPostMode || !isGoogleConnected || globalConfig?.globalEmergencyStop || globalConfig?.autoScheduleEnabled === false || globalConfig?.ytAutoUploadActive === false) return;

    const tickSlots = async () => {
      const nowMs = Date.now();
      const dueClip = videoQueue
        .filter((clip) => {
          if (clip.youtubeVideoId || clip.publishTargets?.youtube === false || !(clip.blob instanceof Blob) || clip.blob.size === 0) return false;
          if (!clip.scheduledAt || new Date(clip.scheduledAt).getTime() > nowMs) return false;
          if (String(clip.status || '').toLowerCase().includes('uploading')) return false;
          return localStorage.getItem(`sp_auto_clip_run_${clip.id}`) !== 'done';
        })
        .sort((a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime())[0];

      if (!dueClip) return;
      // Mark before starting the network request so overlapping timer ticks cannot upload twice.
      localStorage.setItem(`sp_auto_clip_run_${dueClip.id}`, 'done');
      await handleRetryYouTubeUpload(dueClip);
    };

    tickSlots();
    const timer = setInterval(tickSlots, 15000);
    return () => clearInterval(timer);
  }, [
    manualPostMode,
    isGoogleConnected,
    globalConfig?.ytAutoUploadActive,
    globalConfig?.globalEmergencyStop,
    globalConfig?.autoScheduleEnabled,
    videoQueue,
    handleRetryYouTubeUpload
  ]);

  useEffect(() => {
    let active = true;

    setPreviewClip(null);
    setVideoQueue((prev) => {
      prev.forEach((c) => {
        if (c?.croppedUrl && c.croppedUrl.startsWith('blob:')) {
          try {
            URL.revokeObjectURL(c.croppedUrl.split('#')[0]);
          } catch {}
        }
      });
      return [];
    });

    // Instagram is TESTING ONLY: never load or retain Instagram account data.
    setIgData({ username: '', token: '', connected: false });
    setIgUsernameDraft('');
    setIgTokenDraft('');
    // Remove any legacy Instagram credentials previously saved by older builds.
    if (activeAccountEmail) {
      try {
        const registry = readLocalRegistry();
        const accountKey = String(activeAccountEmail).trim().toLowerCase();
        if (registry[accountKey]) {
          delete registry[accountKey].igToken;
          delete registry[accountKey].igUsername;
          localStorage.setItem('sp_user_registry', JSON.stringify(registry));
        }
      } catch {}
    }
    if (!activeAccountEmail) {
      return () => { active = false; };
    }

    idbGetClipsForAccount(activeAccountEmail).then((clips) => {
      if (active) {
        setVideoQueue(clips);
      }
    });

    return () => {
      active = false;
    };
  }, [activeAccountEmail]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const oauthErr = params.get('error');
    const queryToken = params.get('access_token') || '';
    const queryRefresh = params.get('refresh_token') || '';
    const oauthCode = params.get('code') || '';

    if (oauthErr) {
      setLoginError(`Google Auth Error: ${decodeURIComponent(oauthErr)}`);
      setIsLoggingIn(false);
    }

    if (queryToken || oauthErr) {
      window.history.replaceState({}, document.title, window.location.pathname);
    }

    if (queryToken) {
      setIsLoggingIn(true);
      Promise.all([
        fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${queryToken}` }
        }).then((r) => (r.ok ? r.json() : null)),
        fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
          headers: { Authorization: `Bearer ${queryToken}` }
        })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      ])
        .then(([info, ytData]) => {
          const ytItem = ytData?.items?.[0];
          const ytChannel = ytItem?.snippet;
          if (info?.email) {
            applyConnectedGoogleProfile(
              {
                name: ytChannel?.title || info.name,
                email: info.email,
                avatar: ytChannel?.thumbnails?.default?.url || info.picture,
                channelId: ytItem?.id || ''
              },
              { accessToken: queryToken, refreshToken: queryRefresh }
            );
          } else {
            setLoginError('Could not read the Google profile.');
          }
        })
        .catch(() => setLoginError('Google profile fetch error.'))
        .finally(() => setIsLoggingIn(false));
    } else if (oauthCode && !window.location.hash.includes('access_token=')) {
      setLoginError(
        'An OAuth code was received, but no access token was returned. Check /api/youtube/callback.'
      );
      setIsLoggingIn(false);
    }

    if (window.location.hash && window.location.hash.includes('access_token=')) {
      const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
      const accessToken = hashParams.get('access_token');
      const refreshToken = hashParams.get('refresh_token') || '';
      window.history.replaceState({}, document.title, window.location.pathname);

      if (accessToken) {
        setIsLoggingIn(true);
        Promise.all([
          fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
            headers: { Authorization: `Bearer ${accessToken}` }
          }).then((r) => (r.ok ? r.json() : null)),
          fetch('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', {
            headers: { Authorization: `Bearer ${accessToken}` }
          })
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        ])
          .then(([info, ytData]) => {
            const ytItem = ytData?.items?.[0];
            const ytChannel = ytItem?.snippet;
            if (info?.email) {
              applyConnectedGoogleProfile(
                {
                  name: ytChannel?.title || info.name,
                  email: info.email,
                  avatar: ytChannel?.thumbnails?.default?.url || info.picture,
                  channelId: ytItem?.id || ''
                },
                { accessToken, refreshToken }
              );
            } else {
              setLoginError('Could not read Google profile. Please try again.');
              setIsGoogleAccountModalOpen(true);
            }
          })
          .catch(() => {
            setLoginError('Network error while connecting Google profile.');
            setIsGoogleAccountModalOpen(true);
          })
          .finally(() => setIsLoggingIn(false));
      }
    }
  }, [applyConnectedGoogleProfile]);

  // Public startup fetch: only the small site configuration is needed to render
  // the normal dashboard. Large admin-only collections are loaded on demand.
  const fetchFirebaseData = useCallback(async () => {
    if (!dbBase) return;
    try {
      const cfgRes = await fetch(`${dbBase}/siteConfig.json`);
      if (!cfgRes.ok) return;
      const cfgData = await cfgRes.json();
      if (cfgData && typeof cfgData === 'object') {
        setGlobalConfig((prev) => ({
          ...prev,
          ...cfgData,
          monthlyOriginalPrice: '499',
          monthlyPrice: cfgData.monthlyPrice || '99',
          yearlyOriginalPrice: '6999',
          yearlyPrice: cfgData.yearlyPrice || '3999',
          watermarkText: FIXED_BRAND_WATERMARK,
          blockedEmails: Array.isArray(cfgData.blockedEmails)
            ? cfgData.blockedEmails
            : prev.blockedEmails || []
        }));
      }
    } catch {}
  }, [dbBase]);

  useEffect(() => {
    fetchFirebaseData();
  }, [fetchFirebaseData]);

  // Do not download the complete transactions and user-plan databases for
  // every visitor. Fetch them only after the owner opens the unlocked console.
  useEffect(() => {
    if (!isOwnerAdmin || !isAdminOpen || !adminUnlocked || !dbBase) return;
    let cancelled = false;
    const loadAdminCollections = async () => {
      try {
        const [txnRes, usersRes] = await Promise.all([
          fetch(`${dbBase}/transactions.json`),
          fetch(`${dbBase}/userPlans.json`)
        ]);
        if (!txnRes.ok || !usersRes.ok) return;
        const [txnData, usersData] = await Promise.all([txnRes.json(), usersRes.json()]);
        if (cancelled) return;
        setRegisteredUsers(
          usersData && typeof usersData === 'object'
            ? Object.entries(usersData).map(([key, value]) => ({ key, ...(value || {}), email: value?.email || key }))
            : []
        );
        setTransactions(
          txnData && typeof txnData === 'object'
            ? Object.entries(txnData)
                .map(([k, v]) => ({ firebaseKey: k, ...v }))
                .reverse()
            : []
        );
      } catch {}
    };
    loadAdminCollections();
    return () => { cancelled = true; };
  }, [isOwnerAdmin, isAdminOpen, adminUnlocked, dbBase]);

  useEffect(() => {
    const email = String(googleUser?.email || '').trim().toLowerCase();
    if (!email) return;
    if (email === OWNER_ADMIN_EMAIL.toLowerCase()) {
      setTier('pro');
      return;
    }
    let cancelled = false;
    const loadPlan = async () => {
      try {
        const response = await fetch(`${dbBase}/userPlans/${encodeURIComponent(emailToKey(email))}.json`);
        if (!response.ok) throw new Error('Plan lookup failed');
        const planData = await response.json();
        if (cancelled) return;
        const localRecord = readLocalRegistry()[email] || {};
        const effectivePlan = planData?.tier || localRecord?.tier || 'free';
        setTier(String(effectivePlan).toLowerCase() === 'pro' ? 'pro' : 'free');
      } catch {
        if (!cancelled) {
          const localRecord = readLocalRegistry()[email] || {};
          setTier(String(localRecord.tier || 'free').toLowerCase() === 'pro' ? 'pro' : 'free');
        }
      }
    };
    loadPlan();
    return () => { cancelled = true; };
  }, [googleUser?.email, dbBase]);

  const handleSaveInstagramToken = async (e) => {
    e?.preventDefault();
    setIgError('Instagram is currently in testing mode. Account connection is not enabled.');
  };

  const handleFileUpload = async (e) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;

    if (!activeAccountEmail) {
      openGoogleGuidePopup(null, 'Upload Shorts');
      return;
    }

    if (globalConfig?.globalEmergencyStop || globalConfig?.autoShortsGeneration === false) {
      setLoginError('Owner has paused automatic Shorts generation.');
      return;
    }
    if (!publishTargets.youtube && !publishTargets.instagram) {
      setLoginError('Select at least one publishing platform: YouTube or Instagram.');
      return;
    }
    if (!publishTargets.youtube && publishTargets.instagram) {
      setLoginError('Instagram is selected, but publishing is still in Testing Mode. Your clip will be prepared only; it will not be posted to Instagram yet.');
    }
    setLoginError('');
    setAutoPublishStatus('Preparing Shorts...');

    let batchSchedules = [];
    try {
      // Manual-post clips do not need a reserved future slot.
      if (manualPostMode) {
        batchSchedules = files.map(() => ({ scheduledAt: null, slotLabel: 'Manual post' }));
      } else {
        const nowMs = Date.now();
        const reservedScheduleTimes = videoQueue
          .filter((clip) => !clip.youtubeVideoId && clip.scheduledAt)
          .map((clip) => clip.scheduledAt)
          .filter((value) => {
            const timestamp = new Date(value).getTime();
            return Number.isFinite(timestamp) && timestamp > nowMs;
          });
        batchSchedules = files.map(() => {
          const nextSchedule = getNextAvailableSchedule(reservedScheduleTimes);
          reservedScheduleTimes.push(nextSchedule.scheduledAt);
          return nextSchedule;
        });
      }
    } catch (scheduleError) {
      setLoginError(scheduleError?.message || 'Could not assign upload times. Please try again.');
      setAutoPublishStatus('');
      return;
    }

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      const { slotLabel, scheduledAt } = batchSchedules[i];
      setAutoPublishStatus(`Preparing Short ${i + 1}/${files.length}: reading video details...`);
      const detectedTopic = detectTopicFromFile(file.name);
      let meta;
      try {
        // Use the strict reader here: the legacy reader had no timeout and could
        // leave the preparation queue stuck forever when the browser emitted
        // neither loadedmetadata nor error for an unsupported/corrupt media file.
        meta = await readVideoMetadataStrict(file);
      } catch (metadataError) {
        setLoginError(metadataError?.message || 'Could not read this video. Please try an MP4 (H.264) file.');
        setAutoPublishStatus('');
        return;
      }
      let shortBlob;
      try {
        // Preserve the original file when it is already in 9:16 format.
        // Re-recording an already vertical video through canvas/MediaRecorder can
        // introduce dropped frames, frame-rate changes, and audio/video sync issues.
        const sourceRatio = Number(meta.width) / Number(meta.height);
        const isAlreadyVerticalShort =
          Number.isFinite(sourceRatio) &&
          meta.height > meta.width &&
          Math.abs(sourceRatio - 9 / 16) <= 0.025 &&
          Number(meta.duration) <= SHORTS_SAFE_MAX_SECONDS;

        shortBlob = isAlreadyVerticalShort
          ? file
          : await createVerticalShortBlob(file, 0, Math.min(meta.duration, SHORTS_SAFE_MAX_SECONDS));
      } catch (conversionError) {
        setLoginError(`Video conversion failed: ${conversionError?.message || 'Unknown error'}`);
        continue;
      }
      const durLabel = formatClockTime(Math.min(meta.duration, SHORTS_SAFE_MAX_SECONDS));
      const watermark = FIXED_BRAND_WATERMARK;
      setAutoPublishStatus(`ShortsPilot AI is analyzing video ${i + 1}/${files.length}...`);
      let videoMetadata;
      try {
        videoMetadata = await requestGeminiMetadata(file, trendingSeoKeywords);
      } catch (metadataError) {
        const fallbackTitle = `${detectedTopic} | YouTube Short`;
        videoMetadata = {
          title: fallbackTitle.slice(0, 90),
          description: `Watch this ${detectedTopic} short. Subscribe for more videos.`,
          hashtags: '#Shorts #YouTubeShorts #ShortsPilot',
          thumbnailHook: 'WATCH THIS!'
        };
        setLoginError(`AI metadata is temporarily unavailable. A basic title and hashtags were used instead. Details: ${metadataError?.message || 'AI service unavailable'}`);
      }
      const hookLabel = videoMetadata.thumbnailHook || videoMetadata.title;
      const baseMeta = buildClipPackage(detectedTopic, i, '', watermark, durLabel, hookLabel);
      const aiMeta = {
        ...baseMeta,
        title: videoMetadata.title,
        description: [videoMetadata.description, videoMetadata.hashtags].filter(Boolean).join('\n\n'),
        hashtags: videoMetadata.hashtags
      };
      let thumb;
      try {
        thumb = await generateThumbnailBlob({
          hookText: hookLabel,
          subText: videoMetadata.title,
          watermarkText: watermark,
          palette: selectedThumbConcept?.palette,
          videoBlob: shortBlob,
          seekSec: 2
        });
      } catch {
        thumb = { blob: null, dataUrl: '' };
      }
      const objectUrl = URL.createObjectURL(shortBlob);

      let clipStatus = manualPostMode
        ? `Manual (SHORT) • ${slotLabel}`
        : `Scheduled (SHORT) • ${slotLabel}`;
      let youtubeVideoId = '';
      let uploadError = '';

      const readyClip = {
        id: `${Date.now()}-${Math.random()}`,
        ownerEmail: activeAccountEmail,
        title: aiMeta.title,
        mediaFormat: 'short',
        hashtags: aiMeta.hashtags,
        description: aiMeta.description,
        watermarkText: aiMeta.watermarkText,
        thumbnailHook: hookLabel,
        thumbnailGradient:
          selectedThumbConcept?.gradient || 'from-pink-600 via-purple-900 to-slate-950',
        thumbnailDataUrl: thumb.dataUrl,
        thumbnailBlob: thumb.blob,
        slotLabel,
        scheduledAt: manualPostMode ? null : scheduledAt,
        youtubeVideoId,
        uploadError,
        publishTargets: { ...publishTargets },
        instagramStatus: publishTargets.instagram ? 'Testing mode — not published' : 'Not selected',
        status: !publishTargets.youtube && publishTargets.instagram
          ? 'Prepared for Instagram • Testing mode (not published)'
          : clipStatus,
        hookScore: aiMeta.hookScore,
        duration: durLabel,
        croppedUrl: objectUrl,
        blob: shortBlob
      };

      setVideoQueue((prev) => [readyClip, ...prev]);
      await idbSaveClip(readyClip, activeAccountEmail);
      setAutoPublishStatus(`Short ${i + 1}/${files.length} prepared • ${manualPostMode ? 'Ready for manual upload' : `scheduled for ${slotLabel}`}`);
    }
    setAutoPublishStatus('');
  };

  const handleSplitFullVideo = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!activeAccountEmail) {
      openGoogleGuidePopup(null, 'AI Clip Cutter');
      return;
    }

    setIsSplitterModalOpen(false);
    setLoginError('');
    const count = Math.max(1, Math.min(5, Number(clipSplitCount) || 3));
    setAutoPublishStatus(`ShortsPilot AI is preparing speech transcription and highlight analysis (${count} clips)...`);

    try {
      const detectedTopic = detectTopicFromFile(file.name);
      const meta = await readVideoMetadata(file);
      const totalDur = Number(meta.duration) || 0;
      if (totalDur < 5) throw new Error('The video is too short.');
      const watermark = FIXED_BRAND_WATERMARK;
      const defaultHook = selectedThumbConcept?.hookText || 'WATCH THIS!';
      let highlights;
      let usedEqualLengthFallback = false;

      try {
        highlights = await requestGeminiHighlights({ file, count, topic: detectedTopic });
        const hasValidHighlights =
          Array.isArray(highlights) &&
          highlights.length === count &&
          highlights.every((clip) =>
            Number.isFinite(clip.startSec) &&
            Number.isFinite(clip.endSec) &&
            clip.startSec >= 0 &&
            clip.endSec <= totalDur &&
            clip.endSec - clip.startSec >= 3 &&
            clip.endSec - clip.startSec <= SHORTS_SAFE_MAX_SECONDS
          );

        if (!hasValidHighlights) {
          throw new Error('AI returned incomplete or invalid clip timings.');
        }
      } catch (aiError) {
        // Keep the cutter usable during temporary AI outages/rate limits.
        // Create equal-duration segments from the source video instead.
        usedEqualLengthFallback = true;
        const clipLength = Math.min(SHORTS_SAFE_MAX_SECONDS, totalDur / count);
        if (clipLength < 3) {
          throw new Error(
            `AI highlight analysis is temporarily unavailable (${aiError?.message || 'unknown error'}), and the video is too short to create ${count} clips of at least 3 seconds.`
          );
        }

        const availableTravel = Math.max(0, totalDur - clipLength);
        highlights = Array.from({ length: count }, (_, index) => {
          const startSec =
            count === 1 ? 0 : (availableTravel * index) / (count - 1);
          return {
            startSec,
            endSec: startSec + clipLength,
            title: `${detectedTopic} • Clip ${index + 1}`,
            thumbnailHook: defaultHook,
            description: `Equal-length fallback clip ${index + 1} of ${count}. AI highlight selection was temporarily unavailable.`,
            hashtags: ''
          };
        });
        setAutoPublishStatus(
          `AI highlight service is busy. Creating ${count} equal-length clips instead...`
        );
      }

      const generated = [];
      for (let i = 0; i < highlights.length; i++) {
        const highlight = highlights[i];
        const startSec = Math.max(0, Math.min(totalDur - 1, highlight.startSec));
        const endSec = Math.min(totalDur, highlight.endSec);
        const clipLength = endSec - startSec;
        if (clipLength < 3 || clipLength > SHORTS_SAFE_MAX_SECONDS) {
          throw new Error(
            `AI clip ${i + 1} has an invalid duration (${Math.round(clipLength)} seconds).`
          );
        }

        setAutoPublishStatus(`Cutting clip ${i + 1}/${count} of ${highlights.length} (maximum 30 seconds)...`);
        const slotLabel = getNextSlotLabel(videoQueue.length + i);
        const durLabel = formatClockTime(clipLength);
        const timeRangeLabel = `${formatClockTime(startSec)}–${formatClockTime(endSec)}`;
        const partLabel = `AI Highlight ${i + 1}/${count}`;
        const aiMetaBase = buildClipPackage(
          detectedTopic,
          i,
          partLabel,
          watermark,
          durLabel,
          highlight.thumbnailHook || defaultHook
        );
        const segmentBlob = await createVerticalShortBlob(file, startSec, endSec);
        setAutoPublishStatus(`Clip ${i + 1}/${highlights.length} cut successfully. Creating title, description and hashtags...`);
        let segmentMetadata;
        try {
          setAutoPublishStatus(`AI metadata: clip ${i + 1}/${highlights.length}...`);
          segmentMetadata = await requestGeminiMetadata(segmentBlob, trendingSeoKeywords);
        } catch (metadataError) {
          // Metadata generation is optional: do not discard a successfully cut clip
          // just because the AI provider is busy or temporarily rate-limited.
          segmentMetadata = {
            title: aiMetaBase.title,
            description: aiMetaBase.description,
            hashtags: aiMetaBase.hashtags,
            thumbnailHook: highlight.thumbnailHook || defaultHook
          };
          setAutoPublishStatus(
            `Clip ${i + 1}/${count} is ready. AI metadata is temporarily unavailable; using the built-in title and hashtags.`
          );
        }
        const aiMeta = {
          ...aiMetaBase,
          title: segmentMetadata.title,
          description: [segmentMetadata.description, segmentMetadata.hashtags].filter(Boolean).join('\n\n'),
          hashtags: segmentMetadata.hashtags,
          thumbnailHook: segmentMetadata.thumbnailHook || segmentMetadata.title
        };

        setAutoPublishStatus(`Generating thumbnail for clip ${i + 1}/${highlights.length}...`);
        const thumb = await generateThumbnailBlob({
          hookText: aiMeta.thumbnailHook,
          subText: segmentMetadata.title || detectedTopic,
          watermarkText: watermark,
          palette: selectedThumbConcept?.palette,
          videoBlob: segmentBlob,
          seekSec: Math.min(2, clipLength / 3)
        });

        let clipStatus = usedEqualLengthFallback
          ? `Equal-Length Cut Ready (SHORT, ${timeRangeLabel}) • ${slotLabel}`
          : manualPostMode
            ? `AI Cut Ready (SHORT, ${timeRangeLabel}) • ${slotLabel}`
            : `Scheduled (SHORT) • ${slotLabel}`;
        let youtubeVideoId = '';
        let uploadError = '';

        if (!manualPostMode && !globalConfig?.globalEmergencyStop && globalConfig?.ytAutoUploadActive !== false && i < 4) {
          let ytRes = { uploaded: false, videoId: '', error: 'Upload failed' };
          for (let attempt = 1; attempt <= 4; attempt += 1) {
            setAutoPublishStatus(
              `ShortsPilot is uploading AI clip ${i + 1}/${highlights.length} (attempt ${attempt}/4)...`
            );
            try {
              ytRes = await uploadClipToYouTube({
                ...aiMeta,
                mediaFormat: 'short',
                blob: segmentBlob,
                thumbnailBlob: thumb.blob
              });
            } catch (uploadException) {
              ytRes = {
                uploaded: false,
                videoId: '',
                error: uploadException?.message || 'YouTube upload network error'
              };
            }
            if (ytRes.uploaded && ytRes.videoId) break;
            if (attempt < 4) {
              await new Promise((resolve) =>
                setTimeout(resolve, 1500 * (2 ** (attempt - 1)))
              );
            }
          }
          if (ytRes.uploaded && ytRes.videoId) {
            youtubeVideoId = ytRes.videoId;
            clipStatus = `Uploaded SHORT (${youtubeVideoId}) • ${slotLabel} ✅`;
          } else {
            uploadError = ytRes.error || 'Upload failed after 4 attempts';
            clipStatus = `Not Uploaded after 4 attempts (${slotLabel}): ${uploadError}`;
            setLoginError(`YouTube upload failed after 4 attempts: ${uploadError}`);
          }
        }

        setAutoPublishStatus(`Thumbnail ready for clip ${i + 1}/${highlights.length}. Saving clip...`);
        const clipItem = {
          id: `${Date.now()}-${Math.random()}-${i}`,
          ownerEmail: activeAccountEmail,
          title: aiMeta.title,
          mediaFormat: 'short',
          hashtags: aiMeta.hashtags,
          description: aiMeta.description,
          watermarkText: aiMeta.watermarkText,
          thumbnailHook: aiMeta.thumbnailHook || segmentMetadata.title,
          thumbnailGradient:
            selectedThumbConcept?.gradient || 'from-pink-600 via-purple-900 to-slate-950',
          thumbnailDataUrl: thumb.dataUrl,
          thumbnailBlob: thumb.blob,
          slotLabel,
          youtubeVideoId,
          uploadError,
          uploadAttemptCount: uploadError ? 4 : 0,
          status: clipStatus,
          hookScore: aiMeta.hookScore,
          duration: durLabel,
          croppedUrl: URL.createObjectURL(segmentBlob),
          blob: segmentBlob,
          startSec,
          endSec
        };
        generated.push(clipItem);
        await idbSaveClip(clipItem, activeAccountEmail);
        setAutoPublishStatus(`Clip ${i + 1}/${highlights.length} saved successfully.`);
      }

      setVideoQueue((prev) => [...generated, ...prev]);
      setAutoPublishStatus('');
    } catch (error) {
      setAutoPublishStatus('');
      setLoginError(error?.message || 'Smart clipping failed.');
    }
  };

const handleGenerateThumbnails = (e) => {
    e.preventDefault();
    const updated = buildThumbnailConcepts(thumbTopicInput || 'VIRAL');
    setThumbConcepts(updated);
    setSelectedThumbConcept(updated[0]);
  };

  const handleDeleteClip = async (clipId) => {
    const target = videoQueue.find((c) => c.id === clipId);
    if (target?.croppedUrl && target.croppedUrl.startsWith('blob:')) {
      URL.revokeObjectURL(target.croppedUrl.split('#')[0]);
    }
    setVideoQueue((prev) => prev.filter((item) => item.id !== clipId));
    await idbDeleteClip(clipId);
  };

  const handleClearAllClips = async () => {
    videoQueue.forEach((c) => {
      if (c.croppedUrl && c.croppedUrl.startsWith('blob:')) {
        URL.revokeObjectURL(c.croppedUrl.split('#')[0]);
      }
    });
    setVideoQueue([]);
    await idbClearAllClips();
  };

  const handleApplyCheckoutCoupon = () => {
    const code = String(couponInput || '').trim().toUpperCase();
    setCouponMessage('');
    setAppliedCoupon(null);
    if (!code) {
      setCouponMessage('Please enter a coupon code.');
      return;
    }
    const couponList = Array.isArray(globalConfig?.coupons) ? globalConfig.coupons : [];
    const coupon = couponList.find((item) => String(item?.code || '').trim().toUpperCase() === code);
    if (!coupon || coupon.active === false) {
      setCouponMessage('Invalid or inactive coupon code.');
      return;
    }
    if (coupon.expiresAt) {
      const expiry = new Date(`${coupon.expiresAt}T23:59:59`);
      if (!Number.isNaN(expiry.getTime()) && expiry.getTime() < Date.now()) {
        setCouponMessage('This coupon has expired.');
        return;
      }
    }
    if (coupon.maxUses && Number(coupon.usedCount || 0) >= Number(coupon.maxUses)) {
      setCouponMessage('This coupon has reached its usage limit.');
      return;
    }
    const allowed = String(coupon.planIds || 'all').toLowerCase();
    const aliases = selectedBilling === 'yearly'
      ? ['yearly', 'vip', 'yearly_3999', 'yearly_1499']
      : ['monthly', 'pro', 'monthly_299', 'monthly_99'];
    if (allowed !== 'all' && !aliases.some((a) => allowed.split(',').map((x) => x.trim()).includes(a))) {
      setCouponMessage('This coupon is not valid for the selected plan.');
      return;
    }
    setAppliedCoupon({ code, plan: selectedBilling });
    setCouponMessage(`Coupon ${code} applied! Offer price: ₹${selectedBilling === 'yearly' ? '1499' : '99'}.`);
  };

  const handleOpenRazorpayCheckout = useCallback(async () => {
    setCheckoutError('');
    setCheckoutPendingMsg('');

    const cleanEmail = (checkoutEmail || googleUser?.email || '').trim().toLowerCase();
    if (!cleanEmail) {
      return setCheckoutError('Please enter your Gmail address first.');
    }

    const couponIsApplied = Boolean(appliedCoupon && appliedCoupon.plan === selectedBilling);
    const amt = couponIsApplied
      ? (selectedBilling === 'yearly' ? 1499 : 99)
      : (selectedBilling === 'yearly' ? 3999 : 299);
    const targetUrl = couponIsApplied
      ? (selectedBilling === 'yearly' ? RAZORPAY_YEARLY_OFFER_LINK : RAZORPAY_MONTHLY_OFFER_LINK)
      : (selectedBilling === 'yearly' ? RAZORPAY_YEARLY_LINK : RAZORPAY_MONTHLY_LINK);
    if (!targetUrl) {
      return setCheckoutError(
        couponIsApplied
          ? `Coupon offer payment link for ₹${amt} is not configured yet. Add the Razorpay offer link in App.jsx.`
          : 'The Razorpay payment link for this plan is not configured.'
      );
    }
const loggedTxn = {
      id: 'RZP-' + Date.now(),
      user: cleanEmail,
      userKey: emailToKey(cleanEmail),
      plan: selectedBilling,
      numericAmount: amt,
      amount: 'Rs. ' + amt + ' (' + selectedBilling + ')',
      status: 'Checkout Opened',
      time: new Date().toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit'
      })
    };

    if (dbBase) {
      try {
        const response = await fetch(dbBase + '/transactions.json', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(loggedTxn)
        });
        if (!response.ok) {
          throw new Error('Transaction save failed: ' + response.status);
        }
      } catch (error) {
        console.error('Transaction save error:', error);
      }
    }

    setTransactions((prev) => [loggedTxn, ...prev]);
    setCheckoutPendingMsg('Opening the Razorpay payment page...');
    window.open(targetUrl, '_blank', 'noopener,noreferrer');
  }, [checkoutEmail, googleUser?.email, selectedBilling, globalConfig, dbBase, appliedCoupon]);

  const handleSendSupport = (e) => {
    e.preventDefault();
    if (!supportInput.trim()) return;
    const msg = supportInput.trim();
    setSupportMessages((prev) => [
      ...prev,
      { role: 'user', text: msg },
      {
        role: 'ai',
        text: 'ShortsPilot is configured for automatic posting in #Shorts mode by default.'
      }
    ]);
    setSupportInput('');
  };

  const totalPostedCount = useMemo(() => videoQueue.length, [videoQueue.length]);
  const currentMonthlyPrice = appliedCoupon?.plan === 'monthly' ? '99' : '299';
  const currentYearlyPrice = appliedCoupon?.plan === 'yearly' ? '1499' : '3999';
  const currentWatermark = FIXED_BRAND_WATERMARK;
  const safeAdUrl = sanitizeMediaUrl(globalConfig.adClickUrl) || 'https://www.shortspilot.in';

  // Serve public legal pages without mounting the app dashboard UI.
  const publicPath = window.location.pathname.replace(/\/+$/, '') || '/';
  if (publicPath === '/privacy') return <PrivacyPolicyPage />;
  if (publicPath === '/terms') return <TermsOfServicePage />;

  if (!isAdminOpen && (globalConfig?.maintenanceMode || isCurrentUserBlocked)) {
    return (
      <div className="min-h-screen w-full bg-[#05030a] text-white flex items-center justify-center p-6 text-center">
        <div className="max-w-md rounded-3xl bg-[#110c22] border border-rose-500/40 p-6 space-y-3">
          <h2 className="text-lg font-extrabold text-rose-300">
            {isCurrentUserBlocked ? 'Access Restricted' : 'Site Under Maintenance'}
          </h2>
          <p className="text-xs text-slate-300">
            {isCurrentUserBlocked
              ? 'Your account has been blocked by the owner administrator.'
              : globalConfig?.announcementBanner || 'The website is currently in maintenance mode.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full bg-[#05030a] text-slate-100 font-sans flex selection:bg-pink-500 selection:text-white">
      <DesktopSidebar
        activeTab={activeTab}
        onSelectTab={(tab) => requireGoogleAuth(() => setActiveTab(tab), tab + ' tab')}
        onTriggerUpload={() => requireGoogleAuth(() => fileInputRef.current?.click(), 'Upload Shorts')}
        onOpenSplitter={() =>
          requireGoogleAuth(() => setIsSplitterModalOpen(true), 'AI Clip Cutter')
        }
        onOpenThumbnail={() =>
          requireGoogleAuth(() => setIsThumbnailModalOpen(true), '9:16 Thumbnail Preset')
        }
        onOpenPricing={() => requireGoogleAuth(() => setIsPricingOpen(true), 'Offer Plans')}
        onOpenAdmin={() => requireGoogleAuth(() => { if (!isOwnerAdmin) { window.alert('Owner Admin access is restricted to the configured owner Gmail.'); return; } setAdminUnlocked(true); setIsAdminOpen(true); }, 'Full Control Admin Console')}
        onOpenTerms={() => requireGoogleAuth(() => setIsTermsOpen(true), 'Terms & Conditions')}
        onGoogleLogin={() => openGoogleGuidePopup(startGoogleLogin, 'Google Login')}
        onGoogleLogout={logoutGoogle}
        isGoogleConnected={isGoogleConnected}
        isLoggingIn={isLoggingIn}
        googleUser={googleUser}
        monthlyPrice={currentMonthlyPrice}
        yearlyPrice={currentYearlyPrice}
        videoCount={videoQueue.length}
      />

      <div className="shortspilot-beast flex-1 min-h-screen bg-[#070510] text-white flex flex-col">

        <style>{`
          .shortspilot-beast {
            --sp-cyan: #39e7ff;
            --sp-violet: #a78bfa;
            --sp-pink: #ff4fc8;
            background:
              radial-gradient(ellipse at 12% 4%, rgba(93, 45, 180, .20), transparent 34%),
              radial-gradient(ellipse at 92% 26%, rgba(0, 190, 255, .10), transparent 30%),
              #070510 !important;
          }
          .shortspilot-beast .sp-beast-panel {
            position: relative;
            isolation: isolate;
            border: 1px solid rgba(167, 139, 250, .42) !important;
            background:
              linear-gradient(145deg, rgba(42, 20, 78, .96), rgba(13, 10, 31, .98) 58%, rgba(9, 20, 39, .98)) !important;
            box-shadow: 0 16px 42px rgba(0,0,0,.34), 0 0 0 1px rgba(255,255,255,.025) inset,
              0 0 28px rgba(139,92,246,.13) !important;
            backdrop-filter: blur(18px);
            -webkit-backdrop-filter: blur(18px);
            transition: border-color .22s ease, transform .22s ease, box-shadow .22s ease;
          }
          .shortspilot-beast .sp-beast-panel::before {
            content: "";
            position: absolute;
            inset: 0 14% auto 14%;
            height: 1px;
            background: linear-gradient(90deg, transparent, rgba(57,231,255,.85), rgba(255,79,200,.75), transparent);
            opacity: .8;
            pointer-events: none;
          }
          .shortspilot-beast .sp-beast-panel:focus-within {
            border-color: rgba(57,231,255,.72) !important;
            box-shadow: 0 18px 46px rgba(0,0,0,.4), 0 0 30px rgba(57,231,255,.12) !important;
          }
          .shortspilot-beast button {
            -webkit-tap-highlight-color: transparent;
          }
          .shortspilot-beast button:focus-visible,
          .shortspilot-beast a:focus-visible {
            outline: 2px solid var(--sp-cyan);
            outline-offset: 3px;
          }
          @media (max-width: 640px) {
            .shortspilot-beast .sp-beast-panel {
              border-radius: 23px !important;
              box-shadow: 0 12px 30px rgba(0,0,0,.32), 0 0 22px rgba(139,92,246,.10) !important;
            }
            .shortspilot-beast .sp-beast-panel:active {
              transform: scale(.992);
            }
          }
          @media (prefers-reduced-motion: reduce) {
            .shortspilot-beast .sp-beast-panel { transition: none !important; }
          }

          /* ShortsPilot neon redesign v2 — scoped to dashboard visuals only */
          .shortspilot-beast {
            --sp-cyan: #9bdcff;
            --sp-violet: #d4ff00;
            --sp-pink: #ff3296;
            --sp-lime: #d4ff00;
            background:
              radial-gradient(ellipse at 12% 0%, rgba(212,255,0,.075), transparent 32%),
              radial-gradient(ellipse at 92% 12%, rgba(22,140,255,.09), transparent 30%),
              #080a0b !important;
          }
          .shortspilot-beast .sp-beast-panel {
            border: 1px solid rgba(212,255,0,.24) !important;
            background: linear-gradient(145deg,#171b1c 0%,#111516 68%,#0d1113 100%) !important;
            box-shadow: 0 16px 42px rgba(0,0,0,.38), inset 0 1px 0 rgba(255,255,255,.045) !important;
            border-radius: 22px !important;
          }
          .shortspilot-beast .sp-beast-panel::before {
            background: linear-gradient(90deg,transparent,rgba(212,255,0,.72),rgba(22,140,255,.55),transparent) !important;
          }
          .shortspilot-beast .sp-beast-panel:focus-within {
            border-color: rgba(212,255,0,.55) !important;
            box-shadow: 0 18px 46px rgba(0,0,0,.42),0 0 24px rgba(212,255,0,.08) !important;
          }
          .shortspilot-beast [class*="from-[#2a104e]"],
          .shortspilot-beast [class*="from-[#231042]"],
          .shortspilot-beast [class*="from-[#16102b]"],
          .shortspilot-beast [class*="from-[#221033]"],
          .shortspilot-beast [class*="from-[#1d1236]"],
          .shortspilot-beast [class*="from-[#120c24]"],
          .shortspilot-beast [class*="via-[#150a2e]"],
          .shortspilot-beast [class*="via-[#150b29]"],
          .shortspilot-beast [class*="to-[#0c071d]"],
          .shortspilot-beast [class*="to-[#0c1428]"],
          .shortspilot-beast [class*="to-[#0c0818]"],
          .shortspilot-beast [class*="to-[#11081f]"] {
            background-image: linear-gradient(145deg,#1b2020,#111516 72%,#0b0e10) !important;
          }
          .shortspilot-beast [class*="border-purple-"],
          .shortspilot-beast [class*="border-violet-"] {
            border-color: rgba(212,255,0,.27) !important;
          }
          .shortspilot-beast [class*="text-purple-"],
          .shortspilot-beast [class*="text-violet-"] {
            color: #d4ff00 !important;
          }
          .shortspilot-beast [class*="bg-purple-"] {
            background-color: rgba(212,255,0,.13) !important;
          }
          .shortspilot-beast [class*="from-cyan-"][class*="to-fuchsia-"],
          .shortspilot-beast [class*="from-cyan-"][class*="to-pink-"] {
            background-image: linear-gradient(100deg,#d4ff00 0%,#9bdcff 54%,#ff3296 100%) !important;
            color: #080a0b !important;
            box-shadow: 0 7px 24px rgba(212,255,0,.12) !important;
          }
          .shortspilot-beast [class*="bg-pink-600"],
          .shortspilot-beast [class*="bg-pink-500"] {
            background-color: #ff3296 !important;
          }
          .shortspilot-beast [class*="text-pink-"] { color: #ff78b8 !important; }
          .shortspilot-beast [class*="border-pink-"] { border-color: rgba(255,50,150,.42) !important; }
          .shortspilot-beast [class*="text-cyan-"] { color: #9bdcff !important; }
          .shortspilot-beast [class*="border-cyan-"] { border-color: rgba(22,140,255,.38) !important; }
          .shortspilot-beast [class*="bg-[#080512]"],
          .shortspilot-beast [class*="bg-[#080f20]"],
          .shortspilot-beast [class*="bg-[#120c24]"] {
            background-color: #0d1112 !important;
          }
          .shortspilot-beast [class*="rounded-[28px]"] { border-radius: 20px !important; }
          .shortspilot-beast [class*="shadow-[0_0_30px_rgba(168,85,247"],
          .shortspilot-beast [class*="shadow-[0_0_25px_rgba(236,72,153"] {
            box-shadow: 0 14px 38px rgba(0,0,0,.36),inset 0 1px 0 rgba(255,255,255,.04) !important;
          }
          .shortspilot-beast button { transition: filter .18s ease, transform .18s ease, box-shadow .18s ease; }
          .shortspilot-beast button:hover { filter: brightness(1.08); }
          .shortspilot-beast button:focus-visible,
          .shortspilot-beast a:focus-visible { outline-color: #d4ff00 !important; }
          @media (max-width: 640px) {
            .shortspilot-beast .sp-beast-panel { border-radius: 17px !important; }
          }
        `}
/* Home dashboard: calmer hierarchy and more useful section order */
.shortspilot-beast .sp-home-status > div {
  background: rgba(15, 23, 42, .72) !important;
  border-color: rgba(148, 163, 184, .20) !important;
  box-shadow: none !important;
}
.shortspilot-beast .sp-home-workspace > div {
  border-radius: 20px !important;
  box-shadow: 0 8px 24px rgba(0,0,0,.16) !important;
}
.shortspilot-beast .sp-home-workspace > div:first-child { order: 2; }
.shortspilot-beast .sp-home-workspace > div:nth-child(2) { order: 1; }
.shortspilot-beast .sp-home-referral { margin-top: .25rem; }
.shortspilot-beast .sp-home-referral button {
  background: rgba(15, 23, 42, .72) !important;
  border-color: rgba(52, 211, 153, .28) !important;
  box-shadow: none !important;
}
.shortspilot-beast .sp-home-pricing > div {
  border-radius: 18px !important;
  box-shadow: none !important;
}
.shortspilot-beast .sp-home-stats > div {
  background: rgba(15, 23, 42, .72) !important;
  border-color: rgba(148, 163, 184, .18) !important;
}
@media (min-width: 1024px) {
  .shortspilot-beast .sp-home-workspace { align-items: stretch; }
  .shortspilot-beast .sp-home-workspace > div { min-height: 100%; }
}
</style>

        <TopHeader
          tier={tier}
          hasUnread={notificationsList.some((n) => n.unread)}
          googleUser={googleUser}
          isGoogleConnected={isGoogleConnected}
          isLoggingIn={isLoggingIn}
          onOpenDrawer={() => setIsSettingsDrawerOpen(true)}
          onGoHome={() => setActiveTab('home')}
          onOpenPricing={() => requireGoogleAuth(() => setIsPricingOpen(true), 'Offer Plans')}
          onOpenNotifications={() =>
            requireGoogleAuth(() => {
              setIsNotificationOpen(true);
              setNotificationsList((prev) => prev.map((n) => ({ ...n, unread: false })));
            }, 'Notifications')
          }
          onGoogleLogin={() => openGoogleGuidePopup(startGoogleLogin, 'Google Login')}
          onGoogleLogout={logoutGoogle}
          onOpenSettings={() => requireGoogleAuth(() => setActiveTab('settings'), 'Settings')}
        />

        {globalConfig?.announcementBanner && (
          <div className="mx-4 lg:mx-8 mt-2 px-3.5 py-2 rounded-xl bg-cyan-500/15 border border-cyan-400/40 text-xs text-cyan-200 font-bold">
            {globalConfig.announcementBanner}
          </div>
        )}

        {loginError && (
          <div className="mx-4 lg:mx-8 mt-2 px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-300 font-bold">
            {loginError}
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="video/*"
          multiple
          onChange={handleFileUpload}
          className="hidden"
        />
        <input
          ref={splitterInputRef}
          type="file"
          accept="video/*"
          onChange={handleSplitFullVideo}
          className="hidden"
        />

        <div className="flex-1 w-full max-w-[460px] lg:max-w-6xl mx-auto px-4 lg:px-8 pt-3 lg:pt-6 pb-32 lg:pb-12 space-y-4 lg:space-y-6">
          {activeTab === 'home' && (
            <>
              <div className="flex justify-center">
                <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#120c24] border border-purple-400/35 text-[11px] font-bold text-slate-200 shadow-md">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  <span className="flex items-center gap-1.5"><span>Live user count is being connected</span><span className="text-[9px] uppercase tracking-wide text-amber-300">·COMING SOON</span></span>
                </div>
              </div>

              {/* Removed duplicate large Refer & Earn home banner. Use the sidebar/menu Refer & Earn entry to open the dedicated rewards page. */}


              {globalConfig?.adsEnabled && (
                <div className="p-3.5 rounded-2xl bg-gradient-to-r from-[#1d1236] via-[#131a2e] to-[#241129] border border-amber-400/45 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5 shadow-lg">
                  <div className="space-y-0.5 min-w-0">
                    <span className="inline-block px-2 py-0.5 rounded bg-amber-400/20 border border-amber-300/40 text-[9px] font-black text-amber-300 uppercase">
                      {globalConfig.adBadgeText || 'SPONSORED AD'}
                    </span>
                    <div className="text-xs font-extrabold text-white">
                      {globalConfig.adTitleText ||
                        'Upgrade to Yearly VIP (₹3,999/yr) for Priority 4x Daily Shorts Slots'}
                    </div>
                    {globalConfig.adDescriptionText && (
                      <p className="text-[10px] text-slate-300">{globalConfig.adDescriptionText}</p>
                    )}
                  </div>
                  <a
                    href={safeAdUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3.5 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-[11px] font-extrabold shrink-0 transition"
                  >
                    {globalConfig.adCtaLabel || 'Explore VIP'}
                  </a>
                </div>
              )}

              <div className="sp-home-status grid grid-cols-1 lg:grid-cols-3 gap-3 lg:gap-4">
                <div className="p-3.5 lg:p-4 rounded-2xl bg-gradient-to-r from-amber-500/20 via-purple-600/20 to-pink-600/20 border border-amber-400/50 flex items-center justify-between gap-3 shadow-lg">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Crown className="w-6 h-6 text-amber-400 fill-amber-400 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-xs lg:text-sm font-extrabold text-amber-300 truncate">
                        Shorts Engine Active
                      </div>
                      <div className="text-[10px] lg:text-xs text-slate-200">
                        4 Daily Slots • Auto Shorts • shortspilot.in
                      </div>
                    </div>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                    PRO
                  </span>
                </div>

                {isGoogleConnected ? (
                  <div className="p-3.5 lg:p-4 rounded-2xl bg-gradient-to-r from-emerald-600/20 via-purple-600/20 to-cyan-600/20 border border-emerald-400/50 flex items-center justify-between gap-3 shadow-lg">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ChannelAvatarBadge googleUser={googleUser} sizeClass="w-10 h-10" />
                      <div className="min-w-0">
                        <div className="text-xs lg:text-sm font-extrabold text-white truncate flex items-center gap-1.5">
                          <span>{googleUser?.name || 'Google Account'}</span>
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/25 text-emerald-300 text-[9.5px] font-extrabold">
                            Connected ✅
                          </span>
                        </div>
                        <div className="text-[10px] lg:text-xs text-slate-300 truncate">
                          {googleUser?.email}
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="p-3.5 lg:p-4 rounded-2xl bg-gradient-to-r from-red-600/20 via-purple-600/20 to-amber-600/20 border border-amber-400/50 flex items-center justify-between gap-3 shadow-lg">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ChannelAvatarBadge googleUser={googleUser} sizeClass="w-10 h-10" />
                      <div className="min-w-0">
                        <div className="text-xs lg:text-sm font-extrabold text-white truncate flex items-center gap-1.5">
                          <span>Google &amp; YouTube</span>
                          <span className="px-1.5 py-0.5 rounded bg-cyan-500/25 text-cyan-300 text-[9px] font-extrabold">
                            AUTO
                          </span>
                        </div>
                        <div className="text-[10px] lg:text-xs text-slate-300 truncate">
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => openGoogleGuidePopup(startGoogleLogin, 'Google Login')}
                      disabled={isLoggingIn}
                      className="px-3.5 py-1.5 rounded-xl bg-[#4285F4] hover:bg-blue-500 text-white text-[11px] lg:text-xs font-extrabold cursor-pointer shrink-0 shadow-lg disabled:opacity-60"
                    >
                      {isLoggingIn ? 'Connecting...' : 'Connect Google'}
                    </button>
                  </div>
                )}
              </div>

              <div className="sp-home-workspace grid grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-5">
                <div className="sp-beast-panel rounded-[28px] p-5 lg:p-6 bg-gradient-to-br from-[#2a104e] via-[#150a2e] to-[#0c071d] border border-purple-500/40 shadow-[0_0_30px_rgba(168,85,247,0.2)] relative overflow-hidden flex flex-col justify-between space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div className="max-w-[65%] space-y-1.5">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-pink-500/20 border border-pink-400/40 text-[9.5px] font-extrabold text-pink-300">
                        <Zap className="w-3 h-3 text-pink-400" /> Shorts Auto-Post Engine
                      </span>
                      <h2 className="text-[22px] lg:text-[26px] font-extrabold text-white leading-[1.15] tracking-tight">
                        Publish to <br />
                        YouTube{' '}
                        <span className="bg-gradient-to-r from-pink-400 to-cyan-400 bg-clip-text text-transparent">
                          Shorts
                        </span>
                      </h2>
                      <p className="text-[10.5px] lg:text-xs text-slate-300 font-medium">
                        {manualPostMode ? 'Mode: Manual Post' : 'Next: ' + selectedTimeSlot}
                      </p>
                    </div>
                    <div
                      onClick={() =>
                        requireGoogleAuth(() => fileInputRef.current?.click(), 'Upload Shorts')
                      }
                      className="w-24 h-24 rounded-3xl bg-gradient-to-tr from-purple-600/30 to-pink-600/30 border border-purple-400/50 flex items-center justify-center relative cursor-pointer shadow-xl shrink-0 group"
                    >
                      <span className="absolute -top-1 right-0 px-2 py-0.5 rounded-md bg-cyan-500 text-[9px] font-extrabold text-black">
                        AUTO
                      </span>
                      <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-red-600 to-orange-500 flex items-center justify-center shadow-lg group-hover:scale-105 transition-transform">
                        <Play className="w-7 h-7 text-white fill-white ml-0.5" />
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl bg-[#080512]/80 border border-red-500/30">
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-red-600 flex items-center justify-center shrink-0 shadow-md">
                        <Play className="w-3.5 h-3.5 text-white fill-white ml-0.5" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] font-extrabold text-white">Posting Control</div>
                        <div className="text-[9px] text-slate-400">YouTube Shorts schedule</div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        requireGoogleAuth(() => setManualPostMode(!manualPostMode), 'Posting Control')
                      }
                      className={`px-2.5 py-1.5 rounded-full border text-[10px] font-extrabold cursor-pointer transition-all shrink-0 ${
                        manualPostMode
                          ? 'bg-amber-500/25 border-amber-400 text-amber-300'
                          : 'bg-emerald-500/25 border-emerald-400 text-emerald-300'
                      }`}
                    >
                      {manualPostMode ? 'Manual Post' : 'Auto-Post ON'}
                    </button>
                  </div>

                  {autoPublishStatus && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="p-3 rounded-xl bg-cyan-500/15 border border-cyan-400/50 text-cyan-100 text-xs font-bold space-y-2.5 shadow-[0_0_22px_rgba(34,211,238,0.16)]"
                    >
                      <div className="flex items-center justify-center gap-2 text-center">
                        <span className="w-2.5 h-2.5 rounded-full bg-cyan-300 animate-pulse shrink-0" />
                        <span>{autoPublishStatus}</span>
                      </div>
                      <div className="h-2.5 w-full rounded-full bg-slate-950/80 overflow-hidden border border-cyan-300/20">
                        <div className="h-full w-1/3 rounded-full bg-gradient-to-r from-cyan-400 via-blue-400 to-fuchsia-400 animate-pulse" />
                      </div>
                      <div className="text-[10px] text-cyan-200/80 text-center">
                        Upload / processing in progress — keep this page open
                      </div>
                    </div>
                  )}

                  <div className="rounded-2xl border border-slate-700/80 bg-[#080512]/80 p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wide text-slate-300">Publish to</span>
                      <span className="text-[9px] font-bold text-slate-500">Choose one or both</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" role="switch" aria-checked={publishTargets.youtube}
                        onClick={() => setPublishTargets((prev) => ({ ...prev, youtube: !prev.youtube }))}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-extrabold transition-colors ${publishTargets.youtube ? 'border-red-400/60 bg-red-500/15 text-white' : 'border-slate-700 bg-slate-900/60 text-slate-400'}`}>
                        <span className="flex items-center gap-1.5"><Youtube className="h-4 w-4 text-red-400" /> YouTube</span>
                        <span className={`h-4 w-7 rounded-full p-0.5 ${publishTargets.youtube ? 'bg-emerald-500' : 'bg-slate-600'}`}><span className={`block h-3 w-3 rounded-full bg-white transition-transform ${publishTargets.youtube ? 'translate-x-3' : ''}`} /></span>
                      </button>
                      <button type="button" role="switch" aria-checked={publishTargets.instagram}
                        onClick={() => setPublishTargets((prev) => ({ ...prev, instagram: !prev.instagram }))}
                        className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-extrabold transition-colors ${publishTargets.instagram ? 'border-pink-400/60 bg-pink-500/15 text-white' : 'border-slate-700 bg-slate-900/60 text-slate-400'}`}>
                        <span className="flex items-center gap-1.5"><Instagram className="h-4 w-4 text-pink-400" /> Instagram</span>
                        <span className={`h-4 w-7 rounded-full p-0.5 ${publishTargets.instagram ? 'bg-emerald-500' : 'bg-slate-600'}`}><span className={`block h-3 w-3 rounded-full bg-white transition-transform ${publishTargets.instagram ? 'translate-x-3' : ''}`} /></span>
                      </button>
                    </div>
                    {publishTargets.instagram && <p className="text-[10px] leading-4 text-amber-300">Instagram is in Testing Mode. Selecting it saves your preference, but does not publish until official Meta login and publishing are enabled.</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      requireGoogleAuth(() => fileInputRef.current?.click(), 'Upload Shorts')
                    }
                    className="w-full py-3 lg:py-3.5 px-4 rounded-2xl bg-gradient-to-r from-cyan-400 via-blue-500 to-fuchsia-500 text-white font-extrabold text-xs lg:text-sm flex items-center justify-center gap-2 shadow-[0_0_20px_rgba(56,189,248,0.4)] border border-white/20 active:scale-95 transition-all cursor-pointer"
                  >
                    <Play className="w-4 h-4 fill-white" />
                    <span>
                      {manualPostMode
                        ? 'Upload Short to Manual Vault'
                        : 'Upload & Auto-Post Shorts'}
                    </span>
                  </button>
               </div>
               <div className="sp-beast-panel p-4 lg:p-6 rounded-[28px] bg-gradient-to-br from-[#231042] via-[#150b29] to-[#0c1428] border border-pink-500/50 flex flex-col justify-between space-y-3 shadow-[0_0_25px_rgba(236,72,153,0.22)]">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-10 h-10 lg:w-11 lg:h-11 rounded-2xl bg-pink-500/25 border border-pink-400/50 flex items-center justify-center shrink-0">
                        <Scissors className="w-5 h-5 text-pink-300" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <h3 className="text-sm lg:text-base font-extrabold text-white truncate">
                            AI Engaging Shorts Cutter
                          </h3>
                          <span className="px-1.5 py-0.5 rounded bg-pink-500/30 text-[8.5px] font-extrabold text-pink-200">
                            AUTO CUT
                          </span>
                        </div>
                        <p className="text-[10.5px] lg:text-xs text-slate-300">
                          Cut 1, 3, or 5 Shorts • 4 daily slots (9 AM–9 PM)
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        requireGoogleAuth(() => setIsSplitterModalOpen(true), 'AI Clip Cutter')
                      }
                      className="px-3 py-1.5 rounded-xl bg-pink-600 hover:bg-pink-500 text-white text-[11px] font-extrabold cursor-pointer shadow-md shrink-0"
                    >
                      Open Cutter
                    </button>
                  </div>

                  <div className="rounded-xl border border-emerald-400/35 bg-emerald-500/[0.07] px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="text-[11px] font-extrabold text-white">Format Mode</h4>
                      <p className="text-[10px] text-emerald-200 font-semibold">Shorts Only (#Shorts auto-added)</p>
                    </div>
                    <span className="shrink-0 px-2.5 py-1 rounded-full border border-emerald-400/40 bg-emerald-500/15 text-emerald-200 text-[9px] font-extrabold">
                      ⚡ Shorts Active
                    </span>
                  </div>

                  <div className="rounded-xl border border-cyan-400/30 bg-[#080f20]/80 overflow-hidden">
                    <button
                      type="button"
                      aria-expanded={isTrendingSeoExpanded}
                      onClick={() => setIsTrendingSeoExpanded((value) => !value)}
                      className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <TrendingUp className="w-4 h-4 text-cyan-300 shrink-0" />
                        <span className="min-w-0">
                          <span className="block text-[11px] font-extrabold text-white">AI Trending SEO</span>
                          <span className="block text-[9px] text-slate-400">Automatic titles + hashtags • Review before posting</span>
                        </span>
                      </span>
                      <span className="text-[10px] font-bold text-cyan-200 shrink-0">
                        {isTrendingSeoExpanded ? 'Hide −' : 'Setup +'}
                      </span>
                    </button>
                    {isTrendingSeoExpanded && (
                      <div className="px-3 pb-3 space-y-2">
                        <div className="flex flex-wrap gap-1.5">
                          <span className="px-2 py-1 rounded-md bg-cyan-500/10 border border-cyan-400/20 text-[9px] text-cyan-200 font-bold">YouTube topic signals</span>
                          <span className="px-2 py-1 rounded-md bg-pink-500/10 border border-pink-400/20 text-[9px] text-pink-200 font-bold">Instagram topic ideas</span>
                          <span className="px-2 py-1 rounded-md bg-violet-500/10 border border-violet-400/20 text-[9px] text-violet-200 font-bold">AI metadata</span>
                        </div>
                        <label className="block text-[10px] text-slate-300 font-semibold" htmlFor="sp-trending-keywords">
                          Optional niche / trend keywords
                        </label>
                        <input
                          id="sp-trending-keywords"
                          type="text"
                          value={trendingSeoKeywords}
                          onChange={(event) => setTrendingSeoKeywords(event.target.value.slice(0, 160))}
                          placeholder="e.g. cricket highlights, fitness, tech news"
                          className="w-full rounded-lg border border-slate-700 bg-[#080b16] px-3 py-2 text-[11px] text-white placeholder:text-slate-500 outline-none focus:border-cyan-400"
                        />
                        <p className="text-[9px] leading-4 text-amber-200/90">
                          AI uses your video and these keywords to create relevant SEO. Live trending feeds are not connected yet, so it will not label unverified topics as trending.
                        </p>
                        <p className="text-[9px] text-slate-400">
                          Mode: Automatic generation + editable review in your Shorts workflow.
                        </p>
                      </div>
                    )}
                  </div>

                  <div className="sp-home-stats grid grid-cols-3 gap-2">
                    {[1, 3, 5].map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={() =>
                          requireGoogleAuth(() => setClipSplitCount(num), String(num) + ' Clips Mode')
                        }
                        className={`py-2 lg:py-2.5 rounded-xl border text-xs font-extrabold cursor-pointer transition-all ${
                          clipSplitCount === num
                            ? 'bg-pink-500/30 border-pink-400 text-pink-200 shadow-[0_0_12px_rgba(236,72,153,0.35)]'
                            : 'bg-[#0b0718] border-slate-800 text-slate-400'
                        }`}
                      >
                        {num} {num === 1 ? 'Clip' : 'Clips'}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      requireGoogleAuth(
                        () => splitterInputRef.current?.click(),
                        'Long Video Clip Cutter'
                      )
                    }
                    className="w-full py-2.5 lg:py-3.5 px-3 rounded-2xl bg-gradient-to-r from-pink-600 to-purple-600 hover:from-pink-500 hover:to-purple-500 text-white font-extrabold text-xs lg:text-sm flex items-center justify-center gap-1.5 cursor-pointer shadow-md"
                  >
                    <Scissors className="w-3.5 h-3.5" />
                    <span>
                      Select Video &amp; Cut {clipSplitCount}{' '}
                      {clipSplitCount === 1 ? 'Short' : 'Shorts'} Now
                    </span>
                  </button>
                </div>
              </div>

              <div className="sp-home-referral grid grid-cols-1 gap-3 lg:gap-4">
                <button
                  type="button"
                  onClick={() => requireGoogleAuth(() => setActiveTab('referrals'), 'Refer & Earn')}
                  className="w-full p-4 rounded-[24px] bg-gradient-to-r from-[#0b2b25] to-[#1a0c2e] border border-emerald-400/40 flex items-center justify-between gap-2 shadow-lg text-left hover:border-emerald-300/70 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-10 h-10 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
                      <Gift className="w-5 h-5 text-emerald-300" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-sm font-extrabold text-white">Refer &amp; Earn</h3>
                      <p className="text-[10.5px] text-slate-300">
                        Invite friends and earn free subscription time
                      </p>
                    </div>
                  </div>
                  <span className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#04110f] text-[11px] font-extrabold shadow-md shrink-0">
                    Open
                  </span>
                </button>

              </div>

              <div className="sp-home-pricing grid grid-cols-2 gap-2.5 lg:gap-5">
                <div
                  onClick={() =>
                    requireGoogleAuth(() => {
                      setSelectedBilling('monthly');
                      setIsPricingOpen(true);
                    }, 'Monthly Pro Plan')
                  }
                  className="p-3.5 lg:p-5 rounded-2xl bg-gradient-to-b from-[#16102b] to-[#0c0818] border border-cyan-500/50 space-y-2 cursor-pointer hover:border-cyan-400 transition-all"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] lg:text-xs font-extrabold text-cyan-300 uppercase">
                      Monthly Pro
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/20 text-[8.5px] font-extrabold text-cyan-300">
                      80% OFF
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-base lg:text-2xl font-extrabold text-white">
                      ₹{currentMonthlyPrice}
                    </span>
                    <span className="text-[11px] lg:text-sm text-slate-400 line-through">
                      ₹{globalConfig.monthlyOriginalPrice || '499'}
                    </span>
                    <span className="text-[9px] lg:text-xs text-slate-400">/mo</span>
                  </div>
                  <div className="text-xs lg:text-sm font-extrabold text-emerald-400 flex items-center gap-1">
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>50K+ Views</span>
                  </div>
                </div>

                <div
                  onClick={() =>
                    requireGoogleAuth(() => {
                      setSelectedBilling('yearly');
                      setIsPricingOpen(true);
                    }, 'Yearly VIP Plan')
                  }
                  className="p-3.5 lg:p-5 rounded-2xl bg-gradient-to-b from-[#221033] to-[#11081f] border border-amber-500/60 space-y-2 shadow-lg cursor-pointer hover:border-amber-400 transition-all"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] lg:text-xs font-extrabold text-amber-300 uppercase">
                      Yearly VIP
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-[8.5px] font-extrabold text-amber-300">
                      VIP OFFER
                    </span>
                  </div>
                  <div className="flex items-baseline gap-1.5">
                    <span className="text-base lg:text-2xl font-extrabold text-amber-400">
                      ₹{currentYearlyPrice}
                    </span>
                    <span className="text-[11px] lg:text-sm text-slate-400 line-through">
                      ₹{globalConfig.yearlyOriginalPrice || '6999'}
                    </span>
                    <span className="text-[9px] lg:text-xs text-slate-400">/yr</span>
                  </div>
                  <div className="text-xs lg:text-sm font-extrabold text-white flex items-center gap-1">
                    <Crown className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                    <span>100K+ Views</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div
                  onClick={() => requireGoogleAuth(() => setActiveTab('projects'), 'Queue Vault')}
                  className="p-2.5 lg:p-4 rounded-2xl bg-[#0e0a1c] border border-blue-500/35 cursor-pointer text-center"
                >
                  <div className="text-sm lg:text-lg font-extrabold text-white">
                    {totalPostedCount}
                  </div>
                  <div className="text-[9px] lg:text-[11px] text-slate-400">Queued Shorts</div>
                </div>
                <div
                  onClick={() =>
                    requireGoogleAuth(() => setActiveTab('analytics'), 'Channel Analytics')
                  }
                  className="p-2.5 lg:p-4 rounded-2xl bg-[#0e0a1c] border border-purple-500/35 cursor-pointer text-center"
                >
                  <div className="text-sm lg:text-lg font-extrabold text-purple-300">
                    4 Slots/Day
                  </div>
                  <div className="text-[9px] lg:text-[11px] text-slate-400">Auto Schedule</div>
                </div>
                <div className="p-2.5 lg:p-4 rounded-2xl bg-[#0e0a1c] border border-amber-500/35 text-center">
                  <div className="text-sm lg:text-lg font-extrabold text-amber-400">10/10</div>
                  <div className="text-[9px] lg:text-[11px] text-slate-400">Pro Score</div>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between px-1">
                  <h3 className="text-xs lg:text-sm font-extrabold text-white flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-pink-400" /> Your Published &amp; Cut Shorts
                  </h3>
                  <button
                    type="button"
                    onClick={() => requireGoogleAuth(() => setActiveTab('projects'), 'Queue Vault')}
                    className="text-[11px] lg:text-xs font-bold text-cyan-300 cursor-pointer"
                  >
                    View Vault ({videoQueue.length}) →
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'error', label: 'Error', count: shortsQueueGroups.error.length, tone: 'rose' },
                    { id: 'scheduled', label: 'Scheduled', count: shortsQueueGroups.scheduled.length, tone: 'amber' },
                    { id: 'successful', label: 'Successful Upload', count: shortsQueueGroups.successful.length, tone: 'emerald' }
                  ].map((tab) => {
                    const selected = shortsStatusTab === tab.id;
                    const toneClasses = {
                      rose: selected ? 'border-rose-400 bg-rose-500/20 text-rose-200' : 'border-rose-500/25 bg-rose-500/5 text-rose-300',
                      amber: selected ? 'border-amber-400 bg-amber-500/20 text-amber-100' : 'border-amber-500/25 bg-amber-500/5 text-amber-300',
                      emerald: selected ? 'border-emerald-400 bg-emerald-500/20 text-emerald-100' : 'border-emerald-500/25 bg-emerald-500/5 text-emerald-300'
                    };
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setShortsStatusTab(tab.id)}
                        aria-pressed={selected}
                        className={`min-w-0 flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-[10px] sm:text-[11px] font-bold transition ${toneClasses[tab.tone]} ${selected ? 'shadow-[0_0_10px_rgba(255,255,255,0.06)]' : ''}`}
                      >
                        <span className="truncate">{tab.label}</span>
                        <span className="shrink-0 rounded-full bg-black/20 px-1.5 py-0.5 text-[9px] leading-none font-extrabold">{tab.count}</span>
                      </button>
                    );
                  })}
                </div>

                {visibleShortsQueue.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-purple-400/30 bg-[#100a20] px-4 py-7 text-center space-y-1.5">
                    <div className="text-sm font-extrabold text-white">
                      {shortsStatusTab === 'error'
                        ? 'No upload errors'
                        : shortsStatusTab === 'scheduled'
                          ? 'No scheduled Shorts'
                          : 'No successful uploads yet'}
                    </div>
                    <p className="text-[10px] text-slate-400">
                      {shortsStatusTab === 'error'
                        ? 'Failed uploads will appear here with a retry option.'
                        : shortsStatusTab === 'scheduled'
                          ? 'Shorts waiting for their publishing slot will appear here.'
                          : 'Published YouTube Shorts will appear here.'}
                    </p>
                  </div>
                ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 lg:gap-4">
                  {visibleShortsQueue.slice(0, 6).map((clip) => (
                    <div
                      key={clip.id}
                      className="p-3.5 rounded-2xl bg-[#120c24] border border-purple-500/35 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            onClick={() => requireGoogleAuth(() => setPreviewClip(clip), 'Watch Clip')}
                            className={`w-12 h-16 rounded-xl bg-gradient-to-b ${
                              clip.thumbnailGradient || 'from-pink-600 to-slate-950'
                            } border border-purple-400/40 flex flex-col items-center justify-center shrink-0 cursor-pointer p-1 text-center overflow-hidden`}
                          >
                            {clip.thumbnailDataUrl ? (
                              <img
                                src={sanitizeMediaUrl(clip.thumbnailDataUrl)}
                                alt={clip.title}
                                className="w-full h-full object-cover rounded-lg"
                              />
                            ) : (
                              <>
                                <span className="text-[6.5px] font-black text-white leading-tight uppercase">
                                  {clip.thumbnailHook || 'SHORT'}
                                </span>
                                <Play className="w-3.5 h-3.5 text-white fill-white mt-0.5" />
                              </>
                            )}
                          </div>
                          <div className="min-w-0">
                            <h4
                              onClick={() =>
                                requireGoogleAuth(() => setPreviewClip(clip), 'Watch Clip')
                              }
                              className="text-xs font-extrabold text-white truncate cursor-pointer hover:text-pink-300"
                            >
                              {clip.title}
                            </h4>
                            <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-300 font-bold uppercase">
                                SHORT
                              </span>
                              <span className="text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-bold">
                               {clip.status?.includes("Could not read the video's actual details.") ? '' : clip.status}
                              </span>
                              <span className="text-[9px] text-amber-300 font-bold">
                                Hook: {clip.hookScore}
                              </span>
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            requireGoogleAuth(() => handleDeleteClip(clip.id), 'Delete Clip')
                          }
                          className="p-1.5 text-rose-400 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <div className="text-[9.5px] text-cyan-300/90 font-mono truncate bg-[#080512] px-2.5 py-1.5 rounded-lg border border-slate-800">
                        {clip.hashtags}
                      </div>
                      {clip.uploadError && !String(clip.uploadError).includes("Could not read the video's actual details.") && (
                        <div className="text-[10px] text-rose-300 bg-rose-500/10 border border-rose-500/30 px-2.5 py-1.5 rounded-lg break-words">
                          {clip.uploadError}
                        </div>
                      )}
                      {!clip.youtubeVideoId && String(clip.status || '').toLowerCase().includes('manual') && (
                        <button
                          type="button"
                          onClick={() => requireGoogleAuth(() => handleRetryYouTubeUpload(clip), 'Post to YouTube')}
                          className="w-full py-2 rounded-xl bg-red-600 hover:bg-red-500 border border-red-400/50 text-white text-[11px] font-extrabold cursor-pointer transition flex items-center justify-center gap-2"
                        >
                          <Play className="w-3.5 h-3.5 fill-white" />
                          Post to YouTube Now
                        </button>
                      )}
                      {!clip.youtubeVideoId && Number(clip.uploadAttemptCount || 0) >= 4 && clip.uploadError && String(clip.status || '').toLowerCase().includes('not uploaded') && (
                        <button
                          type="button"
                          onClick={() =>
                            requireGoogleAuth(
                              () => handleRetryYouTubeUpload(clip),
                              'Retry YouTube Upload'
                            )
                          }
                          className="w-full py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 text-[10.5px] font-extrabold cursor-pointer transition"
                        >
                          ↻ Retry YouTube Upload
                        </button>
                      )}
                      <ClipActionShortcuts
                        clip={clip}
                        onPreview={(c) => requireGoogleAuth(() => setPreviewClip(c), 'Watch Clip')}
                        onCopyDescription={(c) =>
                          requireGoogleAuth(() => handleCopyDescription(c), 'Copy Description')
                        }
                        onSendThumbAI={(c, target) =>
                          requireGoogleAuth(
                            () => handleSendThumbAI(c, target),
                            'AI Thumbnail Prompt'
                          )
                        }
                      />
                    </div>
                  ))}
                </div>
                )}
              </div>

              <footer className="pt-2 pb-1 flex flex-wrap items-center justify-between gap-2 text-[10.5px] text-slate-400 border-t border-white/10">
                <span>{FIXED_BRAND_WATERMARK}</span>
                <div className="flex flex-wrap items-center gap-3">
                  <a
                    href="https://shortspilot.in/privacy.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-cyan-300 hover:underline font-bold"
                  >
                    Privacy Policy
                  </a>
                  <button
                  type="button"
                  onClick={() =>
                    requireGoogleAuth(() => setIsTermsOpen(true), 'Terms & Conditions')
                  }
                  className="text-cyan-300 hover:underline font-bold cursor-pointer"
                >
                    Terms &amp; Conditions
                  </button>
                </div>
              </footer>
            </>
          )}

          {activeTab === 'competitors' && <AIStudio mode="competitors" />}
          {activeTab === 'ai-editor' && <AIStudio mode="editor" />}

          {activeTab === 'referrals' && (
            <div className="max-w-3xl mx-auto space-y-4 pt-2">
              <div className="rounded-3xl border border-emerald-400/40 bg-gradient-to-br from-emerald-950/70 via-[#120d24] to-purple-950/70 p-5 lg:p-7 space-y-4">
                <div className="flex items-center gap-3"><div className="w-12 h-12 rounded-2xl bg-emerald-400/15 flex items-center justify-center"><Gift className="w-6 h-6 text-emerald-300" /></div><div><h1 className="text-xl lg:text-2xl font-black text-white">Refer &amp; Earn</h1><p className="text-xs text-slate-300">Share ShortsPilot with friends and earn free subscription time.</p></div></div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div className="p-4 rounded-2xl bg-black/25 border border-emerald-300/25"><p className="text-xs text-slate-300">When your friend buys the ₹99 plan</p><p className="text-2xl font-black text-emerald-300 mt-1">7 days free</p></div>
                  <div className="p-4 rounded-2xl bg-black/25 border border-emerald-300/25"><p className="text-xs text-slate-300">When your friend buys the ₹1,499 plan</p><p className="text-2xl font-black text-emerald-300 mt-1">2 months free</p></div>
                </div>
                <div className="p-3 rounded-xl bg-black/25 border border-white/10 space-y-2"><p className="text-xs text-slate-300 font-bold">Your personal referral code</p><p className="text-lg font-black tracking-wider text-white">{referralCode}</p><p className="text-[11px] text-slate-400 break-all">{referralLink}</p><button type="button" onClick={handleCopyReferralLink} className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 text-[#04110f] font-black text-sm flex items-center justify-center gap-2"><Copy className="w-4 h-4" />{referralCopied ? 'Copied!' : 'Copy Referral Link'}</button></div>
                <div className="rounded-2xl border border-emerald-400/25 bg-black/25 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-extrabold text-white">Your Referral List</h2>
                      <p className="text-[11px] text-slate-400">Friends who joined using your referral code</p>
                    </div>
                    <div className="text-right">
                      <div className="text-2xl font-black text-emerald-300">{referralRecords.length}</div>
                      <div className="text-[10px] uppercase tracking-wider text-slate-400">Total referred</div>
                    </div>
                  </div>
                  {referralRecords.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-slate-700 p-4 text-center text-xs text-slate-400">
                      No verified referral records found yet.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {referralRecords.map((item) => {
                        const referredEmail = String(item.referredEmail || item.friendEmail || item.email || '').trim();
                        const emailKey = referredEmail.toLowerCase().replace(/[.#$\[\]/]/g, '_');
                        const plan = referralPlanRecords[emailKey] || referralPlanRecords[referredEmail] || {};
                        const rawTier = String(plan.tier || item.tier || item.plan || 'free').toLowerCase();
                        const planLabel = rawTier.includes('vip') || rawTier.includes('year') ? 'VIP' : rawTier === 'pro' || rawTier.includes('pro') || rawTier.includes('monthly') ? 'PRO' : 'FREE';
                        const paymentStatus = String(item.paymentStatus || item.status || 'Pending verification');
                        const statusIsSuccess = /paid|success|verified|complete/i.test(paymentStatus);
                        return (
                          <div key={item.id} className="rounded-xl border border-slate-700/80 bg-[#0b0914] p-3 space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-white break-all">{referredEmail || 'Email not recorded'}</div>
                                <div className="text-[10px] text-slate-500">Joined: {item.createdAt ? new Date(item.createdAt).toLocaleDateString() : 'Date not available'}</div>
                              </div>
                              <span className={`shrink-0 px-2 py-1 rounded-lg text-[10px] font-black ${planLabel === 'VIP' ? 'bg-amber-400/15 text-amber-300' : planLabel === 'PRO' ? 'bg-cyan-400/15 text-cyan-300' : 'bg-slate-700/60 text-slate-300'}`}>{planLabel}</span>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[10px]">
                              <span className="text-slate-400">Payment: {paymentStatus}</span>
                              <span className={statusIsSuccess ? 'text-emerald-300 font-bold' : 'text-amber-300 font-bold'}>{statusIsSuccess ? 'Eligible / verified' : 'Not yet verified'}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
                <div className="text-[11px] leading-5 text-slate-400">Plan status is read from Firebase userPlans and referral activity from Firebase referrals. This list only shows records written by your referral/payment backend; it does not invent or estimate referrals. Automatic referral capture, payment verification and reward crediting still need backend/webhook integration.</div>
              </div>
            </div>
          )}

          {activeTab === 'analytics' && isGoogleConnected && (
            <div className="space-y-4 pt-2 max-w-3xl mx-auto">
              <h2 className="text-base lg:text-xl font-extrabold text-white">Channel Analytics</h2>
              <div className="p-4 rounded-2xl bg-[#110c22] border border-purple-500/30 space-y-1.5 text-xs">
                <div>
                  Google Account: <b>{googleUser?.email || 'Not Connected'}</b>
                </div>
                <div>
                  Google Status: <b className="text-emerald-400">Connected ✅</b>
                </div>
                <div>
                  YouTube Token:{' '}
                  <b className={youtubeAccessToken ? 'text-emerald-400' : 'text-slate-400'}>
                    {youtubeAccessToken ? 'Active' : 'Not Issued'}
                  </b>
                </div>
                <div>
                  Active Mode: <b className="text-emerald-400">SHORTS ONLY (#Shorts)</b>
                </div>
                <div>
                  Daily Auto Slots: <b>09:00 AM, 01:30 PM, 05:30 PM, 09:00 PM</b>
                </div>
                <div>
                  Instagram:{' '}
                  <b className={igData.connected ? 'text-emerald-400' : 'text-amber-300'}>
                    Testing mode 🧪
                  </b>
                </div>
                <div>
                  Total Queued Shorts: <b>{totalPostedCount}</b>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'projects' && isGoogleConnected && (
            <div className="space-y-4 pt-2">
              <div className="flex items-center justify-between">
                <h2 className="text-base lg:text-xl font-extrabold text-white">
                  Queue Vault ({videoQueue.length})
                </h2>
                {videoQueue.length > 0 && (
                  <button
                    type="button"
                    onClick={handleClearAllClips}
                    className="text-xs text-rose-400 underline cursor-pointer"
                  >
                    Clear All
                  </button>
                )}
              </div>

              {videoQueue.length === 0 ? (
                <div className="p-10 rounded-3xl bg-[#110c22] border border-dashed border-purple-500/30 text-center space-y-3">
                  <p className="text-xs lg:text-sm text-slate-400">Queue Vault is currently empty.</p>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-5 py-2.5 rounded-xl bg-purple-600/30 border border-purple-400/40 text-xs font-bold text-purple-200 cursor-pointer"
                  >
                    + Upload Short
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                  {videoQueue.map((clip) => (
                    <div
                      key={clip.id}
                      className="p-4 rounded-2xl bg-[#110c22] border border-purple-500/30 space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            onClick={() => setPreviewClip(clip)}
                            className={`w-11 h-14 rounded-lg bg-gradient-to-b ${
                              clip.thumbnailGradient || 'from-pink-600 to-slate-950'
                            } border border-purple-400/30 flex flex-col items-center justify-center shrink-0 cursor-pointer p-1 text-center overflow-hidden`}
                          >
                            {clip.thumbnailDataUrl ? (
                              <img
                                src={sanitizeMediaUrl(clip.thumbnailDataUrl)}
                                alt={clip.title}
                                className="w-full h-full object-cover rounded-md"
                              />
                            ) : (
                              <>
                                <span className="text-[6px] font-black text-white leading-tight uppercase">
                                  {clip.thumbnailHook || 'SHORT'}
                                </span>
                                <Play className="w-3 h-3 text-white fill-white mt-0.5" />
                              </>
                            )}
                          </div>
                          <div className="min-w-0">
                            <div
                              onClick={() => setPreviewClip(clip)}
                              className="text-xs lg:text-sm font-bold text-white truncate cursor-pointer"
                            >
                              {clip.title}
                            </div>
                            <div className="text-[10px] text-emerald-400 font-bold">
                              SHORT • {clip.status?.includes("Could not read the video's actual details.") ? '' : clip.status} • {clip.duration}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteClip(clip.id)}
                          className="p-1.5 text-rose-400 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <pre className="text-[10px] text-slate-300 whitespace-pre-wrap font-sans bg-[#070412] p-2.5 rounded-xl border border-slate-800 max-h-28 overflow-y-auto">
                        {clip.description}
                      </pre>
                      {clip.uploadError && !String(clip.uploadError).includes("Could not read the video's actual details.") && (
                        <div className="text-[10px] text-rose-300 bg-rose-500/10 border border-rose-500/30 px-2.5 py-1.5 rounded-lg break-words">
                          {clip.uploadError}
                        </div>
                      )}
                      {!clip.youtubeVideoId && Number(clip.uploadAttemptCount || 0) >= 4 && clip.uploadError && String(clip.status || '').toLowerCase().includes('not uploaded') && (
                        <button
                          type="button"
                          onClick={() => handleRetryYouTubeUpload(clip)}
                          className="w-full py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 text-[10.5px] font-extrabold cursor-pointer transition"
                        >
                          ↻ Retry YouTube Upload
                        </button>
                      )}
                      <ClipActionShortcuts
                        clip={clip}
                        onPreview={setPreviewClip}
                        onCopyDescription={handleCopyDescription}
                        onSendThumbAI={handleSendThumbAI}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'settings' && isGoogleConnected && (
            <div className="space-y-4 pt-2 max-w-4xl mx-auto">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base lg:text-xl font-extrabold text-white">
                    Master Control &amp; Settings Dashboard
                  </h2>
                  <p className="text-xs text-slate-400">
                    Control accounts, auto-post slots, ads, clip cutter, and branding from one place
                  </p>
                </div>
                <span className="px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-xs font-extrabold">
                  ● Live Control Ready
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-center">
                <div className="p-3 rounded-2xl bg-[#110c22] border border-purple-500/30">
                  <div className="text-base font-black text-white">{videoQueue.length}</div>
                  <div className="text-[10px] text-slate-400">Total Shorts</div>
                </div>
                <div className="p-3 rounded-2xl bg-[#110c22] border border-emerald-500/30">
                  <div className="text-base font-black text-emerald-400">
                    {videoQueue.filter((c) => c.youtubeVideoId).length}
                  </div>
                  <div className="text-[10px] text-slate-400">Uploaded Live</div>
                </div>
                <div className="p-3 rounded-2xl bg-[#110c22] border border-cyan-500/30">
                  <div className="text-base font-black text-cyan-300">
                    {manualPostMode ? 'MANUAL' : 'AUTO ON'}
                  </div>
                  <div className="text-[10px] text-slate-400">Posting Mode</div>
                </div>
                <div className="p-3 rounded-2xl bg-[#110c22] border border-amber-500/30">
                  <div className="text-base font-black text-amber-300">
                    ₹{currentYearlyPrice}
                  </div>
                  <div className="text-[10px] text-slate-400">Yearly VIP Price</div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="p-4 rounded-2xl bg-[#110c22] border border-cyan-500/40 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-cyan-300">
                      Google &amp; YouTube Account
                    </span>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                      Connected ✅
                    </span>
                  </div>
                  <div className="flex items-center gap-3">
                    <ChannelAvatarBadge googleUser={googleUser} sizeClass="w-11 h-11" />
                    <div className="min-w-0 text-xs">
                      <div className="font-extrabold text-white truncate">
                        {googleUser?.name || 'YouTube Creator'}
                      </div>
                      <div className="text-slate-300 truncate">{googleUser?.email}</div>
                      <div className="text-[10px] text-slate-400 mt-0.5">
                        Token:{' '}
                        <b className={youtubeAccessToken ? 'text-emerald-400' : 'text-rose-400'}>
                          {youtubeAccessToken ? 'Active' : 'Reconnect Needed'}
                        </b>
                      </div>
                    </div>
                  </div>
                  <div className="flex gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => openGoogleGuidePopup(startGoogleLogin, 'Switch Google')}
                      disabled={isLoggingIn}
                      className="flex-1 py-2 rounded-xl bg-[#4285F4] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                    >
                      {isLoggingIn ? 'Connecting...' : 'Switch Google'}
                    </button>
                    <button
                      type="button"
                      onClick={logoutGoogle}
                      className="px-3 py-2 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-extrabold cursor-pointer"
                    >
                      Logout
                    </button>
                  </div>
                </div>

                <div className="p-4 rounded-2xl bg-[#110c22] border border-pink-500/35 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-pink-300">Instagram</span>
                    <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold">TESTING MODE</span>
                  </div>
                  <p className="text-xs text-slate-300">Instagram integration is being prepared. Official Meta login, Reels publishing and scheduling are not active yet.</p>
                  <button type="button" onClick={() => setIsIgModalOpen(true)} className="w-full py-2 rounded-xl bg-pink-600 hover:bg-pink-500 text-white text-xs font-extrabold cursor-pointer">Open Instagram Testing</button>
                </div>
              </div>

              <div className="p-4 rounded-2xl bg-[#110c22] border border-purple-500/35 space-y-3 text-xs">
                <div className="font-extrabold text-sm text-white">Studio &amp; Posting Controls</div>

                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#080512] border border-slate-800">
                  <div>
                    <div className="font-bold text-white">Auto-Post Scheduler (4 Slots/Day)</div>
                    <div className="text-[11px] text-slate-400">
                      09:00 AM • 01:30 PM • 05:30 PM • 09:00 PM
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setManualPostMode(!manualPostMode)}
                    className={`px-3.5 py-1.5 rounded-full font-extrabold cursor-pointer ${
                      manualPostMode
                        ? 'bg-amber-500/25 border border-amber-400 text-amber-300'
                        : 'bg-emerald-500/25 border border-emerald-400 text-emerald-300'
                    }`}
                  >
                    {manualPostMode ? '⚡ Manual Post Active' : '🤖 Auto-Post ON'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-[#080512] border border-slate-800">
                  <div>
                    <div className="font-bold text-white">Default AI Clip Cutter</div>
                    <div className="text-[11px] text-slate-400">
                      Choose 1, 3, or 5 vertical Shorts per video
                    </div>
                  </div>
                  <div className="flex gap-1.5">
                    {[1, 3, 5].map((num) => (
                      <button
                        key={num}
                        type="button"
                        onClick={() => setClipSplitCount(num)}
                        className={`px-3 py-1.5 rounded-lg border font-extrabold cursor-pointer ${
                          clipSplitCount === num
                            ? 'bg-pink-600 border-pink-400 text-white'
                            : 'bg-[#120c24] border-slate-700 text-slate-300'
                        }`}
                      >
                        {num}x
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#080512] border border-slate-800">
                  <div className="min-w-0">
                    <div className="font-bold text-white">9:16 Thumbnail Preset</div>
                    <div className="text-[11px] text-amber-300 truncate">
                      {selectedThumbConcept?.hookText} ({selectedThumbConcept?.ctrScore})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsThumbnailModalOpen(true)}
                    className="px-3.5 py-1.5 rounded-xl bg-cyan-500 text-black font-extrabold cursor-pointer shrink-0"
                  >
                    Choose Style
                  </button>
                </div>

                <div className="space-y-1 pt-1 text-[11px] text-cyan-300 font-bold">Permanent watermark: {FIXED_BRAND_WATERMARK}</div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <button
                  type="button"
                  onClick={() => setIsPricingOpen(true)}
                  className="py-3 px-4 rounded-2xl bg-amber-500 text-black font-extrabold cursor-pointer shadow-lg"
                >
                  🔥 Plans (₹{currentMonthlyPrice}/mo • ₹{currentYearlyPrice}/yr)
                </button>
                <button
                  type="button"
                  onClick={() => setIsAdminOpen(true)}
                  className="py-3 px-4 rounded-2xl bg-purple-600/25 border border-purple-500/40 text-purple-300 font-extrabold cursor-pointer"
                >
                  🔐 Full Control Admin Console
                </button>
                <button
                  type="button"
                  onClick={() => setIsTermsOpen(true)}
                  className="py-3 px-4 rounded-2xl bg-[#110c22] border border-cyan-500/35 text-cyan-300 font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FileText className="w-4 h-4" />
                  <span>Terms &amp; Conditions</span>
                </button>
              </div>
            </div>
          )}
        </div>
<button
          type="button"
          onClick={() => requireGoogleAuth(() => setShowAiSupport(true), 'AI Support Chat')}
          aria-label="Floating AI Support"
          className="fixed bottom-24 lg:bottom-6 right-4 lg:right-6 z-20 w-12 h-12 rounded-full bg-gradient-to-tr from-cyan-500 to-purple-600 text-white shadow-xl border border-white/20 flex items-center justify-center cursor-pointer hover:scale-105 active:scale-95 transition-transform"
        >
          <Bot className="w-6 h-6" />
        </button>

        <MobileBottomNavBar
          activeTab={activeTab}
          onSelectTab={(tab) => requireGoogleAuth(() => setActiveTab(tab), String(tab) + ' tab')}
          onTriggerUpload={() => requireGoogleAuth(() => fileInputRef.current?.click(), 'Upload Shorts')}
        />
      </div>

      <GoogleVerificationGuideModal
        isOpen={isAuthGateModalOpen}
        onClose={() => {
          pendingActionRef.current = null;
          setIsAuthGateModalOpen(false);
        }}
        onConnectGoogle={startGoogleLogin}
        isLoggingIn={isLoggingIn}
        blockedOptionName={blockedOptionName}
      />

      {isTermsOpen && isGoogleConnected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85">
          <div className="relative w-full max-w-md rounded-3xl bg-[#0b0818] border border-cyan-500/40 p-6 space-y-3 max-h-[85vh] overflow-y-auto text-xs text-slate-300">
            <button
              type="button"
              onClick={() => setIsTermsOpen(false)}
              className="absolute top-4 right-4 text-slate-400 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="text-base font-extrabold text-white">Terms &amp; Conditions</h3>
            <p className="text-[11px] text-slate-400">Service: ShortsPilot AI (shortspilot.in)</p>
            <div className="space-y-2 leading-relaxed">
              <p>
                <b className="text-white">1. Content Rights:</b> Only upload, edit, and publish videos that you own or are authorized to use under applicable copyright rules.
              </p>
              <p>
                <b className="text-white">2. YouTube &amp; Third-Party Rules:</b> Shorts YouTube ke
                Shorts must comply with YouTube Community Guidelines and Terms of Service. The platform does not guarantee moderation outcomes or reach.
              </p>
              <p>
                <b className="text-white">3. Subscriptions &amp; Payments:</b> Plans (Monthly / Yearly)
                Subscriptions provide access to digital automation features. A plan is activated after the Razorpay payment is confirmed.
              </p>
              <p>
                <b className="text-white">4. Local Storage &amp; Tokens:</b> Clips local IndexedDB mein
                Clips are stored in local IndexedDB, while account and token details are stored in your browser. Sign out on public or shared devices.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsTermsOpen(false)}
              className="w-full py-2.5 rounded-2xl bg-cyan-500 text-black font-extrabold text-xs cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}

      {isGoogleAccountModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!manualGoogleEmail.trim()) return;
              applyConnectedGoogleProfile({
                name: manualGoogleName.trim() || manualGoogleEmail.trim().split('@')[0],
                email: manualGoogleEmail.trim()
              });
              setManualGoogleEmail('');
              setManualGoogleName('');
              setIsGoogleAccountModalOpen(false);
            }}
            className="relative w-full max-w-sm rounded-3xl bg-[#0b0818] border border-cyan-500/50 p-6 space-y-3"
          >
            <button
              type="button"
              onClick={() => setIsGoogleAccountModalOpen(false)}
              className="absolute top-4 right-4 text-slate-400 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="text-base font-extrabold text-white">Connect Google Account</h3>
            <input
              type="text"
              value={manualGoogleName}
              onChange={(e) => setManualGoogleName(e.target.value)}
              placeholder="Channel / Creator Name"
              className="w-full px-3 py-2.5 rounded-xl bg-[#06040c] border border-slate-700 text-xs text-white"
            />
            <input
              type="email"
              required
              value={manualGoogleEmail}
              onChange={(e) => setManualGoogleEmail(e.target.value)}
              placeholder="Enter Google Gmail ID"
              className="w-full px-3 py-2.5 rounded-xl bg-[#06040c] border border-slate-700 text-xs text-white"
            />
            <button
              type="submit"
              className="w-full py-3 rounded-2xl bg-[#4285F4] text-white font-extrabold text-xs cursor-pointer"
            >
              Save &amp; Connect Google
            </button>
          </form>
        </div>
      )}

      {isIgModalOpen && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm" onClick={() => setIsIgModalOpen(false)}>
          <div role="dialog" aria-modal="true" aria-labelledby="instagram-testing-title" onClick={(e) => e.stopPropagation()} className="relative w-full max-w-md rounded-3xl bg-[#0b0818] border border-pink-500/50 p-6 space-y-4 shadow-2xl">
            <button type="button" aria-label="Close Instagram testing modal" onClick={() => setIsIgModalOpen(false)} className="absolute top-4 right-4 text-slate-400 hover:text-white cursor-pointer"><X className="w-5 h-5" /></button>
            <div className="flex items-center gap-3 pr-8">
              <div className="w-11 h-11 rounded-2xl bg-pink-500/15 border border-pink-400/30 flex items-center justify-center"><Instagram className="w-5 h-5 text-pink-300" /></div>
              <div><h3 id="instagram-testing-title" className="text-base font-extrabold text-white">Instagram Integration</h3><span className="text-[10px] font-extrabold tracking-wider text-amber-300">TESTING MODE</span></div>
            </div>
            <div className="rounded-2xl bg-[#160d20] border border-pink-500/20 p-4 space-y-2">
              <p className="text-sm font-bold text-white">Coming soon</p>
              <p className="text-xs leading-5 text-slate-300">We are preparing Instagram connection through Meta's official authorization. Reels publishing and scheduling are not available during this testing phase.</p>
            </div>
            <p className="text-[11px] text-slate-400">Privacy: Never enter your Instagram password or access token here. This testing modal does not collect or save Instagram account details.</p>
            <button type="button" onClick={() => setIsIgModalOpen(false)} className="w-full py-3 rounded-2xl bg-gradient-to-r from-pink-600 to-purple-600 text-white text-xs font-extrabold cursor-pointer">Got it</button>
          </div>
        </div>
      )}

      {isThumbnailModalOpen && isGoogleConnected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85">
          <div className="relative w-full max-w-md rounded-3xl bg-[#0b0818] border border-cyan-500/50 p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setIsThumbnailModalOpen(false)}
              className="absolute top-4 right-4 text-slate-400 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2">
              <ImageIcon className="w-5 h-5 text-cyan-300" />
              <h3 className="text-base font-extrabold text-white">9:16 Thumbnail Preset</h3>
            </div>

            <form onSubmit={handleGenerateThumbnails} className="flex gap-2">
              <input
                type="text"
                value={thumbTopicInput}
                onChange={(e) => setThumbTopicInput(e.target.value)}
                placeholder="Enter cover label..."
                className="flex-1 px-3 py-2.5 rounded-xl bg-[#06040c] border border-cyan-500/40 text-xs text-white"
              />
              <button
                type="submit"
                className="px-4 py-2.5 rounded-xl bg-cyan-500 text-black font-extrabold text-xs cursor-pointer"
              >
                Generate
              </button>
            </form>

            <div className="grid grid-cols-3 gap-2.5">
              {thumbConcepts.map((item) => {
                const isSelected = selectedThumbConcept?.id === item.id;
                return (
                  <div
                    key={item.id}
                    onClick={() => setSelectedThumbConcept(item)}
                    className={`aspect-[9/16] rounded-2xl bg-gradient-to-b ${item.gradient} p-2.5 flex flex-col justify-between border-2 cursor-pointer transition-all ${
                      isSelected
                        ? 'border-amber-400 scale-[1.02] shadow-[0_0_15px_rgba(251,191,36,0.4)]'
                        : 'border-white/15 opacity-85'
                    }`}
                  >
                    <span className="px-1.5 py-0.5 rounded bg-black/60 text-[7px] font-extrabold text-white self-start">
                      {item.badge}
                    </span>
                    <div className="text-center space-y-1 my-auto">
                      <div className="text-xs font-black text-white leading-tight drop-shadow">
                        {item.hookText}
                      </div>
                      <div className={`text-[8.5px] font-extrabold ${item.accentText} truncate`}>
                        {item.subText}
                      </div>
                    </div>
                    <div className="text-[7.5px] font-extrabold text-emerald-300 bg-black/50 rounded px-1.5 py-0.5 text-center">
                      {item.ctrScore}
                    </div>
                  </div>
                );
              })}
            </div>

            <button
              type="button"
              onClick={() => setIsThumbnailModalOpen(false)}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-cyan-500 to-purple-600 text-white font-extrabold text-xs cursor-pointer shadow-lg"
            >
              Apply Selected 9:16 Thumbnail ({selectedThumbConcept?.hookText})
            </button>
          </div>
        </div>
      )}

      {isSplitterModalOpen && isGoogleConnected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85">
          <div className="relative w-full max-w-md rounded-3xl bg-[#0b0818] border border-pink-500/50 p-6 space-y-4">
            <button
              type="button"
              onClick={() => setIsSplitterModalOpen(false)}
              className="absolute top-4 right-4 text-slate-400 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2">
              <Scissors className="w-5 h-5 text-pink-400" />
              <h3 className="text-base font-extrabold text-white">AI Engaging Shorts Cutter</h3>
            </div>
            <p className="text-xs text-slate-300">
              Select how many Shorts you want AI to cut from your video:
            </p>
            <div className="grid grid-cols-3 gap-2.5">
              {[1, 3, 5].map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => setClipSplitCount(count)}
                  className={`py-3 rounded-2xl border text-xs font-extrabold cursor-pointer ${
                    clipSplitCount === count
                      ? 'bg-pink-600 border-pink-400 text-white shadow-lg'
                      : 'bg-[#130c26] border-slate-700 text-slate-300'
                  }`}
                >
                  {count} {count === 1 ? 'Short' : 'Shorts'}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => splitterInputRef.current?.click()}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-pink-600 to-purple-600 text-white font-extrabold text-xs cursor-pointer shadow-lg"
            >
              Select Video &amp; Cut {clipSplitCount} {clipSplitCount === 1 ? 'Short' : 'Shorts'}
            </button>
          </div>
        </div>
      )}

      {isPricingOpen && isGoogleConnected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85">
          <div className="relative w-full max-w-md rounded-3xl bg-[#0b0818] border border-amber-400/50 p-6 space-y-4 max-h-[92vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setIsPricingOpen(false)}
              className="absolute top-4 right-4 text-slate-400 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="space-y-1">
              <span className="px-2.5 py-0.5 rounded-full bg-rose-500/20 text-rose-300 text-[10px] font-extrabold">
                LIMITED TIME LAUNCH OFFER
              </span>
              <h3 className="text-base font-extrabold text-white">
                Choose Your ShortsPilot Offer Plan
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => { setSelectedBilling('monthly'); setAppliedCoupon(null); setCouponMessage(''); }}
                className={`p-3 rounded-2xl border text-left cursor-pointer ${
                  selectedBilling === 'monthly'
                    ? 'bg-cyan-500/20 border-cyan-400 text-white'
                    : 'bg-[#120d24] border-slate-800 text-slate-400'
                }`}
              >
                <div className="text-[10px] font-extrabold text-cyan-300">MONTHLY PRO</div>
                <div className="flex items-baseline gap-1.5 mt-1">
                  <span className="text-lg font-extrabold text-white">₹{currentMonthlyPrice}</span>
                  <span className="text-xs line-through text-slate-500">₹499</span>
                </div>
                <div className="text-[9.5px] text-emerald-400 font-bold mt-1">
                  50K+ Views Guarantee
                </div>
              </button>

              <button
                type="button"
                onClick={() => { setSelectedBilling('yearly'); setAppliedCoupon(null); setCouponMessage(''); }}
                className={`p-3 rounded-2xl border text-left cursor-pointer ${
                  selectedBilling === 'yearly'
                    ? 'bg-amber-500/20 border-amber-400 text-white'
                    : 'bg-[#120d24] border-slate-800 text-slate-400'
                }`}
              >
                <div className="text-[10px] font-extrabold text-amber-300">YEARLY VIP</div>
                <div className="flex items-baseline gap-1.5 mt-1">
                  <span className="text-lg font-extrabold text-amber-400">
                    ₹{currentYearlyPrice}
                  </span>
                  <span className="text-xs line-through text-slate-500">₹6999</span>
                </div>
                <div className="text-[9.5px] text-amber-200 font-bold mt-1">
                  100K+ Views Guarantee
                </div>
              </button>
            </div>

            {upgradeReason && <p className="text-xs text-amber-200">{upgradeReason}</p>}

            <div className="space-y-2.5">
              <input
                type="email"
                value={checkoutEmail}
                onChange={(e) => setCheckoutEmail(e.target.value)}
                placeholder="Enter Your Gmail ID"
                className="w-full px-3 py-2.5 rounded-xl bg-[#06040c] border border-slate-700 text-xs text-white"
              />

              {checkoutError && <p className="text-xs text-rose-400 font-bold">{checkoutError}</p>}
              <div className="rounded-xl border border-fuchsia-500/30 bg-[#120d24] p-3 space-y-2">
                <label className="block text-xs font-bold text-fuchsia-200">Have a coupon code?</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => {
                      setCouponInput(e.target.value.toUpperCase().replace(/\\s/g, ''));
                      setAppliedCoupon(null);
                      setCouponMessage('');
                    }}
                    placeholder="Enter coupon code"
                    className="min-w-0 flex-1 px-3 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-xs text-white uppercase"
                  />
                  <button
                    type="button"
                    onClick={handleApplyCheckoutCoupon}
                    className="px-4 py-2 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 text-white text-xs font-extrabold"
                  >
                    Apply
                  </button>
                </div>
                {couponMessage && (
                  <p className={`text-[11px] font-bold ${appliedCoupon ? 'text-emerald-300' : 'text-rose-300'}`}>
                    {couponMessage}
                  </p>
                )}
              </div>

              {checkoutPendingMsg && (
                <p className="text-xs text-emerald-300 font-bold">{checkoutPendingMsg}</p>
              )}

              <button
                type="button"
                onClick={handleOpenRazorpayCheckout}
                className="w-full py-3 rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-white font-extrabold text-xs cursor-pointer shadow-lg"
              >
                💳 Pay Instantly via Razorpay (₹
                {selectedBilling === 'yearly' ? currentYearlyPrice : currentMonthlyPrice})
              </button>
            </div>
          </div>
        </div>
      )}

      {isSettingsDrawerOpen && (
        <div className="fixed inset-0 z-50 flex bg-black/75 lg:hidden">
          <div className="w-68 bg-[#0b0818] border-r border-purple-500/30 h-full p-5 flex flex-col justify-between">
            <div className="space-y-3">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <span className="font-extrabold text-sm text-white">ShortsPilot AI</span>
                <button
                  type="button"
                  onClick={() => setIsSettingsDrawerOpen(false)}
                  className="text-slate-400 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="space-y-1 text-xs font-bold">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('home');
                    setIsSettingsDrawerOpen(false);
                  }}
                  className="w-full p-2.5 rounded-xl text-left text-slate-200 cursor-pointer"
                >
                  Home Dashboard
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsSettingsDrawerOpen(false);
                    openGoogleGuidePopup(startGoogleLogin, 'Google Connect');
                  }}
                  className="w-full p-2.5 rounded-xl text-left text-[#4285F4] cursor-pointer"
                >
                  {isGoogleConnected ? '✅ Google Connected' : 'Connect Google'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsSettingsDrawerOpen(false);
                    setIsIgModalOpen(true);
                  }}
                  className="w-full p-2.5 rounded-xl text-left text-pink-300 flex items-center justify-between cursor-pointer"
                >
                  <span>📸 Instagram</span>
                  <span className="text-[10px] text-amber-300">
                    Testing 🧪
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsSettingsDrawerOpen(false);
                    requireGoogleAuth(() => setIsSplitterModalOpen(true), 'AI Clip Cutter');
                  }}
                  className="w-full p-2.5 rounded-xl text-left text-pink-300 cursor-pointer"
                >
                  ✂️ AI Engaging Shorts (1, 3, 5)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsSettingsDrawerOpen(false);
                    requireGoogleAuth(() => setIsThumbnailModalOpen(true), '9:16 Thumbnail Preset');
                  }}
                  className="w-full p-2.5 rounded-xl text-left text-cyan-300 cursor-pointer"
                >
                  🎨 9:16 Thumbnail Preset
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsSettingsDrawerOpen(false);
                    requireGoogleAuth(() => setIsPricingOpen(true), 'Offer Plans');
                  }}
                  className="w-full p-2.5 rounded-xl text-left text-amber-300 cursor-pointer"
                >
                  🔥 Offer Plans (₹{currentMonthlyPrice} / ₹{currentYearlyPrice})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsSettingsDrawerOpen(false);
                    requireGoogleAuth(() => setActiveTab('settings'), 'Settings');
                  }}
                  className="w-full p-2.5 rounded-xl text-left text-slate-300 cursor-pointer"
                >
                  Control &amp; Settings
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsSettingsDrawerOpen(false);
                    requireGoogleAuth(() => setIsTermsOpen(true), 'Terms & Conditions');
                  }}
                  className="w-full p-2.5 rounded-xl text-left text-cyan-300 cursor-pointer"
                >
                  📄 Terms &amp; Conditions
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsSettingsDrawerOpen(false);
                    requireGoogleAuth(() => setIsAdminOpen(true), 'Full Control Admin Console');
                  }}
                  className="w-full p-2.5 rounded-xl text-left text-rose-400 cursor-pointer"
                >
                  🔐 Full Control Admin Console
                </button>
              </div>
            </div>
            <div className="space-y-2">
              {isGoogleConnected && (
                <button
                  type="button"
                  onClick={() => {
                    logoutGoogle();
                    setIsSettingsDrawerOpen(false);
                  }}
                  className="w-full py-2.5 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" /> Logout
                </button>
              )}
              <div className="text-[10px] text-slate-500">{FIXED_BRAND_WATERMARK}</div>
            </div>
          </div>
          <div className="flex-1" onClick={() => setIsSettingsDrawerOpen(false)} />
        </div>
      )}

      {isNotificationOpen && isGoogleConnected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85">
          <div className="relative w-full max-w-sm rounded-3xl bg-[#0b0818] border border-purple-500/40 p-6 space-y-2.5">
            <button
              type="button"
              onClick={() => setIsNotificationOpen(false)}
              className="absolute top-4 right-4 text-slate-400 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <h3 className="text-sm font-extrabold text-white">Notifications</h3>
            {notificationsList.map((n) => (
              <div key={n.id} className="p-3 rounded-xl bg-[#130d26] text-xs space-y-1">
                <div className="font-bold text-white">{n.title}</div>
                <p className="text-slate-300 text-[11px]">{n.desc}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {showAiSupport && isGoogleConnected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85">
          <div className="relative w-full max-w-sm h-[420px] rounded-3xl bg-[#0b0818] border border-cyan-500/40 p-4 flex flex-col">
            <div className="flex justify-between items-center pb-2.5 border-b border-slate-800">
              <span className="text-xs font-extrabold text-white">ShortsPilot AI Support</span>
              <button
                type="button"
                onClick={() => setShowAiSupport(false)}
                className="text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2 py-3 text-xs">
              {supportMessages.map((m, i) => (
                <div
                  key={i}
                  className={`p-2.5 rounded-xl ${
                    m.role === 'user'
                      ? 'bg-purple-600 text-white ml-6'
                      : 'bg-[#140e28] text-slate-200 mr-6'
                  }`}
                >
                  {m.text}
                </div>
              ))}
            </div>
            <form onSubmit={handleSendSupport} className="flex gap-2 pt-2 border-t border-slate-800">
              <input
                type="text"
                value={supportInput}
                onChange={(e) => setSupportInput(e.target.value)}
                placeholder="Ask anything..."
                className="flex-1 px-3 py-2 rounded-xl bg-[#06040c] border border-slate-700 text-xs text-white"
              />
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-cyan-500 text-black font-extrabold text-xs cursor-pointer"
              >
                Send
              </button>
            </form>
          </div>
        </div>
      )}

      {previewClip && isGoogleConnected && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90">
          <div className="relative w-full max-w-sm rounded-3xl bg-[#0b0818] border border-purple-500/40 p-4 space-y-3 max-h-[92vh] overflow-y-auto">
            <button
              type="button"
              onClick={() => setPreviewClip(null)}
              className="absolute top-3 right-3 p-1.5 rounded-full bg-slate-900 text-white cursor-pointer z-20"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="text-xs font-extrabold text-white text-center pr-6 truncate">
              {previewClip.title}
            </div>

            <div className="relative w-full max-w-[230px] mx-auto rounded-2xl overflow-hidden border border-purple-500/40">
              <video
                src={sanitizeMediaUrl(previewClip.croppedUrl)}
                controls
                autoPlay
                playsInline
                className="w-full aspect-[9/16] bg-black"
              />
              <div className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/65 border border-white/15 text-[8.5px] font-extrabold text-cyan-300 pointer-events-none">
                {FIXED_BRAND_WATERMARK}
              </div>
            </div>

            <div className="space-y-1.5 text-left">
              <div className="text-[10px] font-extrabold text-pink-300">Description &amp; #Tags:</div>
              <pre className="text-[10px] text-slate-200 whitespace-pre-wrap font-sans bg-[#06040c] p-2.5 rounded-xl border border-slate-800 max-h-36 overflow-y-auto">
                {previewClip.description}
              </pre>
            </div>

            <ClipActionShortcuts
              clip={previewClip}
              onPreview={setPreviewClip}
              onCopyDescription={handleCopyDescription}
              onSendThumbAI={handleSendThumbAI}
            />
          </div>
        </div>
      )}

      {isAdminOpen && isGoogleConnected && isOwnerAdmin && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85">
          <div className="relative w-full max-w-7xl rounded-3xl bg-[#080611] border border-purple-500/50 p-4 md:p-6 space-y-4 max-h-[94vh] overflow-y-auto shadow-[0_0_60px_rgba(124,58,237,0.18)]">
            <button
              type="button"
              onClick={() => setIsAdminOpen(false)}
              className="absolute top-4 right-4 text-slate-400 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3 pr-8">
              <div>
                <div className="text-lg md:text-xl font-black text-white">ShortsPilot Owner Console <span className="text-amber-300">👑</span></div>
                <p className="text-[10px] text-slate-400 mt-1">Platform control center • account, users, plans, payments, automation & security</p>
              </div>
              <div className="flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2">
                <div className="w-8 h-8 rounded-full bg-amber-300/15 border border-amber-300/30 flex items-center justify-center text-amber-200 font-black">O</div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[9px] font-black tracking-widest text-amber-300">OWNER ACCOUNT</span>
                    <span className="px-1.5 py-0.5 rounded bg-amber-300 text-[#211300] text-[8px] font-black">ADMIN</span>
                  </div>
                  <div className="text-[11px] font-bold text-white break-all">{googleUser?.email || OWNER_ADMIN_EMAIL}</div>
                </div>
                <button type="button" title="Copy owner Gmail" onClick={() => navigator.clipboard?.writeText(googleUser?.email || OWNER_ADMIN_EMAIL)} className="ml-1 p-1.5 rounded-lg hover:bg-white/10 text-amber-200"><Copy className="w-3.5 h-3.5" /></button>
              </div>
            </div>
            <div className="rounded-xl border border-amber-400/25 bg-amber-400/5 px-3 py-2 text-[10px] text-amber-200/90">
              Owner access is restricted to the configured Gmail. Before public launch, enforce owner roles and database permissions on the server; this browser-side console is not a substitute for server authorization.
            </div>

            {!adminUnlocked ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (
                    isOwnerAdmin &&
                    adminPinInput.trim() &&
                    adminPinInput.trim() === String(globalConfig.adminPin || '')
                  ) {
                    setAdminUnlocked(true);
                    setAdminError('');
                    fetchFirebaseData();
                  } else {
                    setAdminError('Invalid Admin PIN.');
                  }
                }}
                className="space-y-2.5"
              >
                <input
                  type="password"
                  value={adminPinInput}
                  onChange={(e) => setAdminPinInput(e.target.value)}
                  placeholder="Optional legacy admin PIN (if configured)"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#06040c] border border-slate-700 text-xs text-white"
                />
                {adminError && <p className="text-xs text-rose-400">{adminError}</p>}
                <button
                  type="submit"
                  className="w-full py-2.5 rounded-xl bg-purple-600 text-white text-xs font-extrabold cursor-pointer"
                >
                  Unlock Full Control Console
                </button>
              </form>
            ) : (
              <div className="space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3 pr-8">
                  <div>
                    <div className="text-xl md:text-2xl font-black text-white">Owner Admin Console <span className="text-amber-300">👑</span></div>
                    <p className="text-[11px] text-slate-400 mt-1">Platform overview • users • revenue • automation • integrations • security</p>
                  </div>
                  <div className={`px-3 py-1.5 rounded-full border font-extrabold ${globalConfig.globalEmergencyStop ? 'bg-rose-500/15 border-rose-400/40 text-rose-300' : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'}`}>
                    ● {globalConfig.globalEmergencyStop ? 'GLOBAL PAUSED' : 'SYSTEM CONTROLS ACTIVE'}
                  </div>
                </div>

                {adminActiveSection === 'overview' && (
                  <div className="grid grid-cols-2 xl:grid-cols-5 gap-2.5">
                    {[
                      { label: 'Queued / Saved Shorts', value: videoQueue.length, tint: 'text-fuchsia-300', icon: '▶' },
                      { label: 'Transactions', value: transactions.length, tint: 'text-amber-300', icon: '₹' },
                      { label: 'Blocked Accounts', value: (globalConfig.blockedEmails || []).length, tint: 'text-rose-300', icon: '⊘' },
                      { label: 'Auto Upload', value: globalConfig.ytAutoUploadActive !== false ? 'ON' : 'OFF', tint: 'text-cyan-300', icon: '↥' },
                      { label: 'Maintenance', value: globalConfig.maintenanceMode ? 'ON' : 'OFF', tint: 'text-violet-300', icon: '⚙' }
                    ].map((metric) => (
                      <div key={metric.label} className="rounded-2xl p-3 bg-[#120d24] border border-purple-500/25">
                        <div className="flex justify-between text-slate-400"><span>{metric.label}</span><b className={metric.tint}>{metric.icon}</b></div>
                        <div className={`text-xl font-black mt-1 ${metric.tint}`}>{metric.value}</div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-10 gap-2">
                  {[
                    ['Overview', 'overview'], ['Users', 'users'], ['Plans & Pricing', 'plans'],
                    ['Payments', 'payments'], ['Automation', 'automation'], ['Coupons', 'coupons'], ['Referrals', 'referrals'], ['Integrations', 'integrations'], ['Security', 'security'], ['Logs & Backup', 'logs']
                  ].map(([label, key]) => (
                    <button key={key} type="button" onClick={() => setAdminActiveSection(key)}
                      className={`px-2 py-2.5 rounded-xl border font-bold transition-all ${adminActiveSection === key ? 'bg-purple-600/35 border-purple-400 text-white' : 'bg-[#100b1e] border-slate-800 text-slate-400 hover:text-white'}`}>
                      {label}
                    </button>
                  ))}
                </div>

                {adminActiveSection === 'overview' && (
                  <div className="space-y-3">
                    <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-2.5">
                      <div className="rounded-xl border border-amber-400/25 bg-gradient-to-br from-amber-400/10 to-transparent p-3">
                        <div className="text-[9px] uppercase tracking-widest text-amber-300 font-black">Signed-in owner</div>
                        <div className="mt-1 text-[11px] font-bold text-white break-all">{googleUser?.email || 'Not connected'}</div>
                        <div className="mt-1 text-[9px] text-emerald-300">{isOwnerAdmin ? 'Owner identity matched' : 'Owner identity not matched'}</div>
                      </div>
                      <div className="rounded-xl border border-cyan-400/20 bg-cyan-400/5 p-3">
                        <div className="text-[9px] uppercase tracking-widest text-cyan-300 font-black">Website</div>
                        <a href="https://www.shortspilot.in" target="_blank" rel="noreferrer" className="mt-1 block text-[11px] font-bold text-white hover:text-cyan-300">shortspilot.in ↗</a>
                        <div className="mt-1 text-[9px] text-slate-400">Public website URL configured in app</div>
                      </div>
                      <div className="rounded-xl border border-violet-400/20 bg-violet-400/5 p-3">
                        <div className="text-[9px] uppercase tracking-widest text-violet-300 font-black">Data connection</div>
                        <div className="mt-1 text-[11px] font-bold text-white">{dbBase ? 'Firebase URL set' : 'Not configured'}</div>
                        <div className="mt-1 text-[9px] text-slate-400">Connection and security rules need server-side validation</div>
                      </div>
                      <div className="rounded-xl border border-rose-400/20 bg-rose-400/5 p-3">
                        <div className="text-[9px] uppercase tracking-widest text-rose-300 font-black">Public launch gate</div>
                        <div className="mt-1 text-[11px] font-bold text-white">Verification required</div>
                        <div className="mt-1 text-[9px] text-slate-400">Google OAuth approval and backend security are separate tasks</div>
                      </div>
                    </div>
                    <div className="grid lg:grid-cols-3 gap-3">
                    <div className="lg:col-span-2 p-4 rounded-2xl bg-[#120d24] border border-purple-500/30 space-y-2">
                      <div className="font-bold text-purple-300">Platform Health</div>
                      {[
                        ['Owner access', isOwnerAdmin ? 'Verified in this session' : 'Not verified'],
                        ['Firebase endpoint', dbBase ? 'Configured' : 'Missing'],
                        ['Payment records', `${transactions.length} loaded`],
                        ['Video queue', `${videoQueue.length} clips in this browser session`],
                        ['YouTube auto-upload', globalConfig.ytAutoUploadActive !== false ? 'Enabled in config' : 'Paused in config']
                      ].map(([label, value]) => <div key={label} className="flex justify-between gap-3 border-b border-white/5 py-2"><span className="text-slate-400">{label}</span><b className="text-slate-200 text-right">{value}</b></div>)}
                      <p className="text-[10px] text-amber-300 pt-1">Live user totals, revenue totals, processing metrics and cloud storage require dedicated backend/API data; no placeholder totals are shown.</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-[#120d24] border border-rose-500/30 space-y-3">
                      <div className="font-bold text-rose-300">Emergency System Control</div>
                      <p className="text-slate-400">Pause scheduled uploads and automatic generation immediately. Existing user data is not deleted.</p>
                      <button type="button" onClick={() => setGlobalConfig(prev => ({ ...prev, globalEmergencyStop: !prev.globalEmergencyStop }))}
                        className={`w-full py-3 rounded-xl font-black ${globalConfig.globalEmergencyStop ? 'bg-emerald-500 text-black' : 'bg-rose-600 text-white'}`}>
                        {globalConfig.globalEmergencyStop ? 'RESUME AUTOMATION' : 'STOP ALL AUTOMATION'}
                      </button>
                    </div>
                    </div>
                  </div>
                )}

                {adminActiveSection === 'users' && (
                  <div className="p-4 rounded-2xl bg-[#120d24] border border-rose-500/30 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-bold text-rose-300">Users & Accounts</div>
                      <span className="text-[10px] text-slate-400">{registeredUsers.length} plan records loaded</span>
                    </div>
                    <input type="search" value={userSearch} onChange={(e) => setUserSearch(e.target.value)} placeholder="Search by email" className="w-full px-3 py-2 rounded-xl bg-[#06040c] border border-slate-700 text-white" />
                    {registeredUsers.length === 0 ? (
                      <p className="text-slate-400">No user plan records were returned by Firebase. This list only includes accounts present in /userPlans; it is not a complete authentication-user directory.</p>
                    ) : (
                      <div className="space-y-2 max-h-72 overflow-y-auto">
                        {registeredUsers.filter((user) => String(user.email || '').toLowerCase().includes(userSearch.toLowerCase())).map((user) => {
                          const email = String(user.email || '').toLowerCase();
                          const isBlocked = (globalConfig.blockedEmails || []).includes(email);
                          return (
                            <div key={user.key} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-[#080611] border border-slate-800">
                              <div className="min-w-0"><div className="text-white font-bold break-all">{email}</div><div className="text-[10px] text-slate-400">Plan: {String(user.tier || 'free').toUpperCase()} • {isBlocked ? 'Blocked' : 'Active access'}</div></div>
                              <div className="flex gap-2">
                                <button type="button" onClick={async () => { const next = { ...user, tier: user.tier === 'pro' ? 'free' : 'pro', updatedAt: Date.now(), updatedBy: OWNER_ADMIN_EMAIL }; const response = await fetch(`${dbBase}/userPlans/${encodeURIComponent(user.key)}.json`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next) }); if (!response.ok) { setProActionStatus(`Could not update ${email}: Firebase returned ${response.status}`); return; } setRegisteredUsers((prev) => prev.map((item) => item.key === user.key ? next : item)); setProActionStatus(`${email} plan updated to ${next.tier.toUpperCase()}.`); }} className="px-3 py-1.5 rounded-lg bg-cyan-600 text-white font-bold">{user.tier === 'pro' ? 'Set Free' : 'Give Pro'}</button>
                                <button type="button" onClick={() => setGlobalConfig((prev) => ({ ...prev, blockedEmails: isBlocked ? (prev.blockedEmails || []).filter((item) => item !== email) : Array.from(new Set([...(prev.blockedEmails || []), email])) }))} className={`px-3 py-1.5 rounded-lg font-bold ${isBlocked ? 'bg-emerald-700 text-white' : 'bg-rose-700 text-white'}`}>{isBlocked ? 'Unblock' : 'Block'}</button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                    {proActionStatus && <p className="text-[10px] text-cyan-300">{proActionStatus}</p>}
                    <p className="text-[10px] text-amber-300">For secure production control, protect Firebase writes with verified owner authentication and server-side authorization rules. This browser UI alone cannot secure user accounts or delete Firebase Authentication users.</p>
                  </div>
                )}

                {adminActiveSection === 'plans' && (
                  <div className="p-4 rounded-2xl bg-[#120d24] border border-cyan-500/30 space-y-2">
                    <div className="font-bold text-cyan-300">Plans & Pricing</div>
                    <div className="grid md:grid-cols-3 gap-2">
                      <label className="text-slate-400 space-y-1">Monthly plan price (₹)<input type="number" min="0" value={globalConfig.monthlyPrice || '99'} onChange={(e) => setGlobalConfig((prev) => ({ ...prev, monthlyPrice: e.target.value }))} className="w-full px-3 py-2 rounded-lg bg-[#080611] border border-slate-700 text-white" /></label>
                      <label className="text-slate-400 space-y-1">Yearly plan price (₹)<input type="number" min="0" value={globalConfig.yearlyPrice || '3999'} onChange={(e) => setGlobalConfig((prev) => ({ ...prev, yearlyPrice: e.target.value }))} className="w-full px-3 py-2 rounded-lg bg-[#080611] border border-slate-700 text-white" /></label>
                      <label className="text-slate-400 space-y-1">Free plan clip limit<input type="number" min="0" step="1" value={globalConfig.freeLimit ?? 3} onChange={(e) => setGlobalConfig((prev) => ({ ...prev, freeLimit: Math.max(0, Math.floor(Number(e.target.value) || 0)) }))} className="w-full px-3 py-2 rounded-lg bg-[#080611] border border-slate-700 text-white" /></label>
                    </div>
                    <div className="grid md:grid-cols-3 gap-2">
                      <div className="p-3 rounded-xl bg-[#080611] border border-slate-800"><div className="text-slate-400">Monthly plan</div><b className="text-xl text-white">₹{globalConfig.monthlyPrice || '99'}</b></div>
                      <div className="p-3 rounded-xl bg-[#080611] border border-slate-800"><div className="text-slate-400">Yearly plan</div><b className="text-xl text-white">₹{globalConfig.yearlyPrice || '3999'}</b></div>
                      <div className="p-3 rounded-xl bg-[#080611] border border-slate-800"><div className="text-slate-400">Free plan limit</div><b className="text-xl text-white">{globalConfig.freeLimit ?? 3} clips</b></div>
                    </div>
                  </div>
                )}

                {adminActiveSection === 'payments' && (
                  <div className="p-4 rounded-2xl bg-[#120d24] border border-amber-400/30 space-y-2">
                    <div className="font-bold text-amber-300">Payments & Revenue Records</div>
                    <p className="text-slate-400">Showing payment/transaction records returned by Firebase. Revenue totals are not estimated from incomplete records.</p>

                    <div className="text-lg font-black text-white">{transactions.length} transaction records loaded</div>
                  </div>
                )}

                {adminActiveSection === 'automation' && (
                  <div className="p-4 rounded-2xl bg-[#120d24] border border-emerald-400/30 space-y-2">
                    <div className="font-bold text-emerald-300">Global Automation</div>
                    <p className="text-slate-400">Use the controls below to enable or pause upload, generation and scheduling.</p>
                    <div className="flex flex-wrap gap-2">
                      <span className="px-3 py-2 rounded-lg bg-[#080611] border border-slate-800">Generation: {globalConfig.autoShortsGeneration !== false ? 'ON' : 'OFF'}</span>
                      <span className="px-3 py-2 rounded-lg bg-[#080611] border border-slate-800">Upload: {globalConfig.ytAutoUploadActive !== false ? 'ON' : 'OFF'}</span>
                      <span className="px-3 py-2 rounded-lg bg-[#080611] border border-slate-800">Scheduler: {globalConfig.autoScheduleEnabled !== false ? 'ON' : 'OFF'}</span>
                    </div>
                  </div>
                )}

                {adminActiveSection === 'coupons' && (
                  <div className="p-4 rounded-2xl bg-[#120d24] border border-fuchsia-500/30 space-y-3">
                    <div>
                      <div className="font-bold text-fuchsia-300">Coupon Code Manager</div>
                      <p className="text-slate-400 mt-1">Create your own discount codes here. No sample coupon codes are pre-created or active.</p>
                    </div>
                    <div className="grid md:grid-cols-2 gap-2">
                      <label className="text-slate-400 space-y-1">Coupon code<input value={couponDraft.code} onChange={(e) => setCouponDraft((v) => ({ ...v, code: e.target.value.toUpperCase().replace(/\s/g, '') }))} placeholder="Enter your own code" className="w-full px-3 py-2 rounded-lg bg-[#080611] border border-slate-700 text-white uppercase" /></label>
                      <label className="text-slate-400 space-y-1">Discount type<select value={couponDraft.discountType} onChange={(e) => setCouponDraft((v) => ({ ...v, discountType: e.target.value }))} className="w-full px-3 py-2 rounded-lg bg-[#080611] border border-slate-700 text-white"><option value="percent">Percentage (%)</option><option value="fixed">Fixed amount (₹)</option></select></label>
                      <label className="text-slate-400 space-y-1">Discount value<input type="number" min="1" value={couponDraft.discountValue} onChange={(e) => setCouponDraft((v) => ({ ...v, discountValue: e.target.value }))} placeholder={couponDraft.discountType === 'percent' ? 'e.g. 20' : 'e.g. 100'} className="w-full px-3 py-2 rounded-lg bg-[#080611] border border-slate-700 text-white" /></label>
                      <label className="text-slate-400 space-y-1">Applicable plan IDs<input value={couponDraft.planIds} onChange={(e) => setCouponDraft((v) => ({ ...v, planIds: e.target.value }))} placeholder="all or monthly_99,yearly_3999" className="w-full px-3 py-2 rounded-lg bg-[#080611] border border-slate-700 text-white" /></label>
                      <label className="text-slate-400 space-y-1">Expiry date<input type="date" value={couponDraft.expiresAt} onChange={(e) => setCouponDraft((v) => ({ ...v, expiresAt: e.target.value }))} className="w-full px-3 py-2 rounded-lg bg-[#080611] border border-slate-700 text-white" /></label>
                      <label className="text-slate-400 space-y-1">Maximum uses (blank = unlimited)<input type="number" min="1" value={couponDraft.maxUses} onChange={(e) => setCouponDraft((v) => ({ ...v, maxUses: e.target.value }))} placeholder="Unlimited" className="w-full px-3 py-2 rounded-lg bg-[#080611] border border-slate-700 text-white" /></label>
                    </div>
                    <label className="flex items-center gap-2 text-slate-300"><input type="checkbox" checked={couponDraft.firstPurchaseOnly} onChange={(e) => setCouponDraft((v) => ({ ...v, firstPurchaseOnly: e.target.checked }))} /> First purchase only</label>
                    <label className="flex items-center gap-2 text-slate-300"><input type="checkbox" checked={couponDraft.active} onChange={(e) => setCouponDraft((v) => ({ ...v, active: e.target.checked }))} /> Activate coupon immediately</label>
                    <button type="button" onClick={() => {
                      const code = couponDraft.code.trim().toUpperCase();
                      const value = Number(couponDraft.discountValue);
                      if (!code || !/^[A-Z0-9_-]{3,32}$/.test(code)) { setCouponEditorMessage('Enter a coupon code with 3–32 letters, numbers, _ or -.'); return; }
                      if (!Number.isFinite(value) || value <= 0 || (couponDraft.discountType === 'percent' && value > 100)) { setCouponEditorMessage('Enter a valid discount value (percentage must be 1–100).'); return; }
                      const coupons = Array.isArray(globalConfig.coupons) ? globalConfig.coupons : [];
                      if (coupons.some((c) => c.code === code)) { setCouponEditorMessage('That coupon code already exists. Edit or remove it first.'); return; }
                      const record = { id: `coupon_${Date.now()}`, code, discountType: couponDraft.discountType, discountValue: value, planIds: couponDraft.planIds.trim() || 'all', expiresAt: couponDraft.expiresAt || null, maxUses: couponDraft.maxUses ? Math.max(1, Number(couponDraft.maxUses)) : null, firstPurchaseOnly: couponDraft.firstPurchaseOnly, active: couponDraft.active, usedCount: 0, createdAt: Date.now() };
                      setGlobalConfig((prev) => ({ ...prev, coupons: [...(Array.isArray(prev.coupons) ? prev.coupons : []), record] }));
                      setCouponDraft({ code: '', discountType: 'percent', discountValue: '', planIds: 'all', expiresAt: '', maxUses: '', firstPurchaseOnly: true, active: true });
                      setCouponEditorMessage(`${code} added. Click Save All Full Control Settings to sync it.`);
                    }} className="px-4 py-2.5 rounded-xl bg-fuchsia-600 text-white font-bold">Add Coupon</button>
                    {couponEditorMessage && <p className="text-cyan-300">{couponEditorMessage}</p>}
                    <div className="space-y-2">
                      {(globalConfig.coupons || []).length === 0 ? <p className="text-slate-500">No coupons created yet.</p> : (globalConfig.coupons || []).map((coupon) => (
                        <div key={coupon.id || coupon.code} className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-[#080611] border border-slate-800">
                          <div><b className="text-white text-sm">{coupon.code}</b><div className="text-slate-400">{coupon.discountType === 'percent' ? `${coupon.discountValue}% off` : `₹${coupon.discountValue} off`} · {coupon.planIds || 'all plans'} · Uses: {coupon.usedCount || 0}{coupon.maxUses ? `/${coupon.maxUses}` : '/∞'}</div><div className="text-[10px] text-slate-500">{coupon.expiresAt ? `Expires ${coupon.expiresAt}` : 'No expiry'} · {coupon.firstPurchaseOnly ? 'First purchase only' : 'All customers'}</div></div>
                          <div className="flex gap-2"><button type="button" onClick={() => setGlobalConfig((prev) => ({ ...prev, coupons: (prev.coupons || []).map((c) => c.id === coupon.id ? { ...c, active: !c.active } : c) }))} className={`px-3 py-1.5 rounded-lg font-bold ${coupon.active ? 'bg-emerald-700 text-white' : 'bg-slate-700 text-slate-200'}`}>{coupon.active ? 'Active' : 'Inactive'}</button><button type="button" onClick={() => setGlobalConfig((prev) => ({ ...prev, coupons: (prev.coupons || []).filter((c) => c.id !== coupon.id) }))} className="px-3 py-1.5 rounded-lg bg-rose-700 text-white font-bold">Delete</button></div>
                        </div>
                      ))}
                    </div>
                    <p className="text-[10px] text-amber-300">This stores coupon settings in the owner config. Checkout validation, usage counting and discount enforcement must also be implemented in the trusted payment backend before coupons are used for real payments.</p>
                  </div>
                )}

                {adminActiveSection === 'referrals' && (
                  <div className="p-4 rounded-2xl bg-[#120d24] border border-emerald-500/30 space-y-3">
                    <div className="font-bold text-emerald-300">Referral Rewards</div>
                    <p className="text-slate-400">Reward the person who referred a friend with free subscription time after the referred friend's payment is verified.</p>
                    <div className="grid md:grid-cols-2 gap-3">
                      <div className="p-3 rounded-xl bg-[#080611] border border-slate-800 space-y-2"><div className="font-bold text-white">Plan ID: starter_99</div><label className="text-slate-400 space-y-1">Current display price (₹)<input type="number" min="0" value={globalConfig.referralStarterPrice ?? '99'} onChange={(e) => setGlobalConfig((prev) => ({ ...prev, referralStarterPrice: e.target.value }))} className="w-full px-3 py-2 rounded-lg bg-[#120d24] border border-slate-700 text-white" /></label><label className="text-slate-400 space-y-1">Referrer reward (days)<input type="number" min="0" value={globalConfig.referralStarterRewardDays ?? 7} onChange={(e) => setGlobalConfig((prev) => ({ ...prev, referralStarterRewardDays: Number(e.target.value) }))} className="w-full px-3 py-2 rounded-lg bg-[#120d24] border border-slate-700 text-white" /></label></div>
                      <div className="p-3 rounded-xl bg-[#080611] border border-slate-800 space-y-2"><div className="font-bold text-white">Plan ID: pro_1499</div><label className="text-slate-400 space-y-1">Current display price (₹)<input type="number" min="0" value={globalConfig.referralProPrice ?? '1499'} onChange={(e) => setGlobalConfig((prev) => ({ ...prev, referralProPrice: e.target.value }))} className="w-full px-3 py-2 rounded-lg bg-[#120d24] border border-slate-700 text-white" /></label><label className="text-slate-400 space-y-1">Referrer reward (days)<input type="number" min="0" value={globalConfig.referralProRewardDays ?? 60} onChange={(e) => setGlobalConfig((prev) => ({ ...prev, referralProRewardDays: Number(e.target.value) }))} className="w-full px-3 py-2 rounded-lg bg-[#120d24] border border-slate-700 text-white" /></label></div>
                    </div>
                    <label className="flex items-center gap-2 text-slate-300"><input type="checkbox" checked={globalConfig.referralsEnabled !== false} onChange={(e) => setGlobalConfig((prev) => ({ ...prev, referralsEnabled: e.target.checked }))} /> Enable referral program</label>
                    <div className="p-3 rounded-xl bg-[#080611] border border-slate-800 text-slate-300">Rules: reward only after successful verified payment; no self-referrals; one reward per qualifying purchase; maintain a referral audit record.</div>
                    <p className="text-[10px] text-amber-300">These are referral reward settings, not live automatic payouts yet. Referral links, fraud checks, payment-webhook verification and subscription-day crediting must be implemented server-side before launch.</p>
                  </div>
                )}

                {adminActiveSection === 'integrations' && (
                  <div className="p-4 rounded-2xl bg-[#120d24] border border-cyan-500/30 space-y-2">
                    <div className="font-bold text-cyan-300">Integrations & Storage</div>
                    <div className="flex justify-between border-b border-white/5 py-2"><span className="text-slate-400">Firebase RTDB</span><b>{dbBase ? 'URL configured' : 'Not configured'}</b></div>
                    <div className="flex justify-between border-b border-white/5 py-2"><span className="text-slate-400">Google account</span><b>{googleUser?.email ? 'Connected' : 'Disconnected'}</b></div>
                    <div className="flex justify-between py-2"><span className="text-slate-400">Google Drive usage</span><b>Requires Drive API integration</b></div>
                  </div>
                )}

                {adminActiveSection === 'security' && (
                  <div className="p-4 rounded-2xl bg-[#120d24] border border-rose-500/30 space-y-3">
                    <div className="font-bold text-rose-300">Security & Access</div>
                    <div className="grid md:grid-cols-2 gap-2">
                      <div className="p-3 rounded-xl bg-[#080611] border border-slate-800"><div className="text-slate-400">Configured owner</div><b className="text-white break-all">{OWNER_ADMIN_EMAIL}</b></div>
                      <div className="p-3 rounded-xl bg-[#080611] border border-slate-800"><div className="text-slate-400">Current session</div><b className={isOwnerAdmin ? 'text-emerald-300' : 'text-rose-300'}>{isOwnerAdmin ? 'Owner email matched' : 'Owner not verified'}</b></div>
                      <div className="p-3 rounded-xl bg-[#080611] border border-slate-800"><div className="text-slate-400">Blocked email rules</div><b className="text-white">{(globalConfig.blockedEmails || []).length} configured</b></div>
                      <div className="p-3 rounded-xl bg-[#080611] border border-slate-800"><div className="text-slate-400">Maintenance mode</div><b className="text-white">{globalConfig.maintenanceMode ? 'Enabled' : 'Disabled'}</b></div>
                    </div>
                    <p className="text-[10px] text-amber-300">Security requirement: use Firebase Authentication ID-token verification in server endpoints, restrict database writes to the verified owner, and never rely on this client-side email check as the only authorization layer.</p>
                  </div>
                )}

                {adminActiveSection === 'logs' && (
                  <div className="p-4 rounded-2xl bg-[#120d24] border border-violet-500/30 space-y-2">
                    <div className="font-bold text-violet-300">System Logs & Backup</div>
                    <p className="text-slate-400">Export the current owner configuration and transaction snapshot as a JSON backup.</p>
                    <button type="button" onClick={() => {
                      const payload = { exportedAt: new Date().toISOString(), globalConfig, transactions, coupons: globalConfig.coupons || [], blockedEmails: globalConfig.blockedEmails || [] };
                      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a'); a.href = url; a.download = 'shortspilot-owner-backup.json'; a.click();
                      URL.revokeObjectURL(url);
                    }} className="px-4 py-2.5 rounded-xl bg-violet-600 text-white font-bold">Export Owner Backup</button>
                    <p className="text-[10px] text-amber-300">This is a browser-side snapshot, not a full database backup or server audit log.</p>
                  </div>
                )}

                {adminActiveSection === 'automation' && (
                  <div className="space-y-4">
                <div className="p-3.5 rounded-2xl bg-[#120d24] border border-purple-500/30 space-y-2.5">
                  <div className="font-bold text-purple-300">Engine &amp; Access Controls</div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-200 font-semibold">YouTube Auto-Upload</span>
                    <button
                      type="button"
                      onClick={() =>
                        setGlobalConfig((prev) => ({
                          ...prev,
                          ytAutoUploadActive: prev.ytAutoUploadActive === false
                        }))
                      }
                      className={`px-3 py-1 rounded-full font-extrabold cursor-pointer ${
                        globalConfig.ytAutoUploadActive !== false
                          ? 'bg-emerald-500/20 border border-emerald-400 text-emerald-300'
                          : 'bg-rose-500/20 border border-rose-400 text-rose-300'
                      }`}
                    >
                      {globalConfig.ytAutoUploadActive !== false ? 'ENABLED' : 'PAUSED'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-200 font-semibold">Auto Shorts Generation</span>
                    <button type="button" onClick={() => setGlobalConfig(prev => ({ ...prev, autoShortsGeneration: prev.autoShortsGeneration === false }))}
                      className={`px-3 py-1 rounded-full font-extrabold ${globalConfig.autoShortsGeneration !== false ? 'bg-emerald-500/20 border border-emerald-400 text-emerald-300' : 'bg-rose-500/20 border border-rose-400 text-rose-300'}`}>
                      {globalConfig.autoShortsGeneration !== false ? 'ENABLED' : 'PAUSED'}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-200 font-semibold">Daily Scheduler</span>
                    <button type="button" onClick={() => setGlobalConfig(prev => ({ ...prev, autoScheduleEnabled: prev.autoScheduleEnabled === false }))}
                      className={`px-3 py-1 rounded-full font-extrabold ${globalConfig.autoScheduleEnabled !== false ? 'bg-emerald-500/20 border border-emerald-400 text-emerald-300' : 'bg-rose-500/20 border border-rose-400 text-rose-300'}`}>
                      {globalConfig.autoScheduleEnabled !== false ? 'ENABLED' : 'PAUSED'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-200 font-semibold">Maintenance Mode</span>
                    <button
                      type="button"
                      onClick={() =>
                        setGlobalConfig((prev) => ({
                          ...prev,
                          maintenanceMode: !prev.maintenanceMode
                        }))
                      }
                      className={`px-3 py-1 rounded-full font-extrabold cursor-pointer ${
                        globalConfig.maintenanceMode
                          ? 'bg-rose-500/25 border border-rose-400 text-rose-300'
                          : 'bg-slate-800 border border-slate-600 text-slate-300'
                      }`}
                    >
                      {globalConfig.maintenanceMode ? 'ON (Locked)' : 'OFF (Live)'}
                    </button>
                  </div>

                  <input
                    type="text"
                    value={globalConfig.announcementBanner || ''}
                    onChange={(e) =>
                      setGlobalConfig((prev) => ({ ...prev, announcementBanner: e.target.value }))
                    }
                    placeholder="Top Announcement Banner Text (optional)"
                    className="w-full px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white"
                  />
                </div>

                <div className="p-3.5 rounded-2xl bg-[#120d24] border border-amber-400/35 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold text-amber-300">App Ads Control</span>
                    <button
                      type="button"
                      onClick={() =>
                        setGlobalConfig((prev) => ({
                          ...prev,
                          adsEnabled: !(prev.adsEnabled !== false)
                        }))
                      }
                      className={`px-3 py-1 rounded-full font-extrabold cursor-pointer ${
                        globalConfig.adsEnabled !== false
                          ? 'bg-amber-400/20 border border-amber-300 text-amber-200'
                          : 'bg-slate-800 border border-slate-600 text-slate-400'
                      }`}
                    >
                      {globalConfig.adsEnabled !== false ? 'ADS ON ✅' : 'ADS OFF'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={globalConfig.adBadgeText || ''}
                      onChange={(e) =>
                        setGlobalConfig((prev) => ({ ...prev, adBadgeText: e.target.value }))
                      }
                      placeholder="Ad Badge (e.g. SPONSORED AD)"
                      className="px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white"
                    />
                    <input
                      type="text"
                      value={globalConfig.adCtaLabel || ''}
                      onChange={(e) =>
                        setGlobalConfig((prev) => ({ ...prev, adCtaLabel: e.target.value }))
                      }
                      placeholder="Ad Button Text"
                      className="px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white"
                    />
                  </div>

                  <input
                    type="text"
                    value={globalConfig.adTitleText || ''}
                    onChange={(e) =>
                      setGlobalConfig((prev) => ({ ...prev, adTitleText: e.target.value }))
                    }
                    placeholder="Ad Headline / Promo Message"
                    className="w-full px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white"
                  />

                  <textarea
                    value={globalConfig.adDescriptionText || ''}
                    onChange={(e) => setGlobalConfig((prev) => ({ ...prev, adDescriptionText: e.target.value }))}
                    placeholder="Optional ad description / supporting message"
                    rows={2}
                    className="w-full px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white"
                  />

                  <input
                    type="text"
                    value={globalConfig.adClickUrl || ''}
                    onChange={(e) =>
                      setGlobalConfig((prev) => ({ ...prev, adClickUrl: e.target.value }))
                    }
                    placeholder="Ad Destination URL (https://...)"
                    className="w-full px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-cyan-300 font-mono"
                  />
                </div>

                <div className="p-3.5 rounded-2xl bg-[#120d24] border border-cyan-500/30 space-y-2">
                  <div className="font-bold text-cyan-300">Pricing, Watermark &amp; DB</div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={globalConfig.monthlyPrice}
                      onChange={(e) =>
                        setGlobalConfig((prev) => ({ ...prev, monthlyPrice: e.target.value }))
                      }
                      placeholder="Monthly Price"
                      className="px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white"
                    />
                    <input
                      type="text"
                      value={globalConfig.yearlyPrice}
                      onChange={(e) =>
                        setGlobalConfig((prev) => ({ ...prev, yearlyPrice: e.target.value }))
                      }
                      placeholder="Yearly Price"
                      className="px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white"
                    />
                  </div>
                  <div className="px-2.5 py-2 rounded-lg bg-[#06040c] border border-cyan-500/30 text-cyan-300 font-mono">
                    Permanent watermark: {FIXED_BRAND_WATERMARK}
                  </div>
                  <input
                    type="text"
                    value={globalConfig.receiverUpi}
                    onChange={(e) =>
                      setGlobalConfig((prev) => ({ ...prev, receiverUpi: e.target.value }))
                    }
                    placeholder="Receiver UPI"
                    className="w-full px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white font-mono"
                  />
                  <input
                    type="email"
                    value={globalConfig.ownerAlertEmail || ''}
                    onChange={(e) => setGlobalConfig((prev) => ({ ...prev, ownerAlertEmail: e.target.value }))}
                    placeholder="Owner alert email (optional)"
                    className="w-full px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white"
                  />
                  <input
                    type="url"
                    value={globalConfig.paymentWebhookUrl || ''}
                    onChange={(e) => setGlobalConfig((prev) => ({ ...prev, paymentWebhookUrl: e.target.value }))}
                    placeholder="Payment webhook URL (configure server endpoint)"
                    className="w-full px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white font-mono"
                  />
                  <input
                    type="text"
                    value={liveDbUrl}
                    onChange={(e) => setLiveDbUrl(e.target.value)}
                    placeholder="Firebase RTDB URL"
                    className="w-full px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white font-mono"
                  />
                </div>

                <div className="p-3.5 rounded-2xl bg-[#120d24] border border-amber-400/35 space-y-3">
                  <div className="font-bold text-amber-300">👑 Pro Access Manager</div>
                  <p className="text-[10px] text-slate-400">Give any registered user Pro access, or revoke it whenever you want. Use the exact Gmail they use to sign in.</p>
                  <input
                    type="email"
                    value={proTargetEmail}
                    onChange={(e) => setProTargetEmail(e.target.value)}
                    placeholder="Enter user's Google Gmail"
                    className="w-full px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const email = proTargetEmail.trim().toLowerCase();
                        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                          setProActionStatus('Please enter a valid Gmail address.');
                          return;
                        }
                        if (email === OWNER_ADMIN_EMAIL.toLowerCase()) {
                          setProActionStatus('Owner account already has permanent Pro access.');
                          return;
                        }
                        const record = { email, tier: 'pro', grantedBy: OWNER_ADMIN_EMAIL, updatedAt: Date.now() };
                        saveLocalRegistry(email, record);
                        try {
                          const response = await fetch(`${dbBase}/userPlans/${encodeURIComponent(emailToKey(email))}.json`, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify(record)
                          });
                          if (!response.ok) throw new Error(`Firebase returned ${response.status}`);
                          setProActionStatus(`Pro access granted to ${email}.`);
                        } catch (error) {
                          setProActionStatus(`Saved on this browser only. Firebase sync failed: ${error.message}`);
                        }
                      }}
                      className="py-2.5 rounded-xl bg-emerald-600 text-white font-extrabold"
                    >
                      Give Pro
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const email = proTargetEmail.trim().toLowerCase();
                        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
                          setProActionStatus('Please enter a valid Gmail address.');
                          return;
                        }
                        if (email === OWNER_ADMIN_EMAIL.toLowerCase()) {
                          setProActionStatus('Owner Pro access cannot be revoked.');
                          return;
                        }
                        saveLocalRegistry(email, { email, tier: 'free', revokedBy: OWNER_ADMIN_EMAIL, updatedAt: Date.now() });
                        try {
                          const response = await fetch(`${dbBase}/userPlans/${encodeURIComponent(emailToKey(email))}.json`, {
                            method: 'PUT',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ email, tier: 'free', revokedBy: OWNER_ADMIN_EMAIL, updatedAt: Date.now() })
                          });
                          if (!response.ok) throw new Error(`Firebase returned ${response.status}`);
                          setProActionStatus(`Pro access revoked for ${email}; account is now Free.`);
                        } catch (error) {
                          setProActionStatus(`Saved on this browser only. Firebase sync failed: ${error.message}`);
                        }
                      }}
                      className="py-2.5 rounded-xl bg-rose-600 text-white font-extrabold"
                    >
                      Remove Pro
                    </button>
                  </div>
                  {proActionStatus && <p className="text-[10px] text-cyan-300">{proActionStatus}</p>}
                  <p className="text-[9px] text-amber-300">For cross-device access, Firebase RTDB rules must allow only the verified owner/admin backend to write /userPlans. Browser-only fallback does not update other users' devices.</p>
                </div>

                <div className="p-3.5 rounded-2xl bg-[#120d24] border border-rose-500/30 space-y-2">
                  <div className="font-bold text-rose-300">Blocked User Emails</div>
                  <div className="flex gap-2">
                    <input
                      type="email"
                      value={blockedEmailInput}
                      onChange={(e) => setBlockedEmailInput(e.target.value)}
                      placeholder="user@gmail.com"
                      className="flex-1 px-2.5 py-2 rounded-lg bg-[#06040c] border border-slate-700 text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const em = blockedEmailInput.trim().toLowerCase();
                        if (!em) return;
                        setGlobalConfig((prev) => ({
                          ...prev,
                          blockedEmails: Array.from(
                            new Set([...(prev.blockedEmails || []), em])
                          )
                        }));
                        setBlockedEmailInput('');
                      }}
                      className="px-3 py-2 rounded-lg bg-rose-600 text-white font-extrabold cursor-pointer"
                    >
                      Block
                    </button>
                  </div>
                  {(globalConfig.blockedEmails || []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(globalConfig.blockedEmails || []).map((em) => (
                        <span
                          key={em}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 text-[10px]"
                        >
                          <span>{em}</span>
                          <button
                            type="button"
                            onClick={() =>
                              setGlobalConfig((prev) => ({
                                ...prev,
                                blockedEmails: (prev.blockedEmails || []).filter(
                                  (x) => x !== em
                                )
                              }))
                            }
                            className="text-rose-300 hover:text-white cursor-pointer"
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                  </div>
                )}

                <button
                  type="button"
                  onClick={async () => {
                    setIsSavingAdminConfig(true);
                    const payload = { ...globalConfig, watermarkText: FIXED_BRAND_WATERMARK };
                    try {
                      localStorage.setItem('sp_global_config', JSON.stringify(payload));
                      localStorage.setItem('sp_firebase_url', liveDbUrl);
                      if (!dbBase) throw new Error('Firebase URL is empty.');
                      const response = await fetch(`${dbBase}/siteConfig.json`, {
                        method: 'PUT',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(payload)
                      });
                      if (!response.ok) throw new Error(`Firebase returned ${response.status}`);
                      setAutoPublishStatus('Owner settings saved to Firebase successfully ✅');
                    } catch (error) {
                      setAutoPublishStatus(`Local settings saved; cloud sync failed: ${error.message}`);
                    } finally {
                      setIsSavingAdminConfig(false);
                      setTimeout(() => setAutoPublishStatus(''), 5000);
                    }
                  }}
                  className="w-full py-2.5 rounded-xl bg-emerald-500 text-black font-extrabold cursor-pointer"
                >
                  {isSavingAdminConfig ? 'Saving...' : 'Save All Full Control Settings'}
                </button>
                {autoPublishStatus && <p className="text-[10px] text-cyan-300">{autoPublishStatus}</p>}

                {adminActiveSection === 'payments' && (
                <div className="space-y-1.5">
                  <div className="font-bold text-amber-300">
                    Transactions ({transactions.length})
                  </div>
                  {transactions.slice(0, 8).map((t, idx) => (
                    <div
                      key={t.firebaseKey || t.id || idx}
                      className="p-2.5 rounded-xl bg-[#120d24] border border-slate-800 flex items-center justify-between text-[11px]"
                    >
                      <div className="truncate">
                        <b>{t.user}</b> • {t.amount} • ID:{' '}
                        <span className="font-mono">{t.id}</span>
                      </div>
                      <span className="text-amber-300 font-bold ml-2">
                        {t.status || 'Checkout Opened'}
                      </span>
                    </div>
                  ))}
                </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

