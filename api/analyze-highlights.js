
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchWithRetry(url, options, attempts = 2) {
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 35000);

    try {
      const response = await fetch(url, {
        ...options,
        signal: controller.signal
      });

      if (
        response.ok ||
        ![408, 429, 500, 502, 503, 504].includes(response.status) ||
        attempt === attempts
      ) {
        return response;
      }

      lastError = new Error(
        `AI provider temporarily unavailable (${response.status})`
      );
    } catch (error) {
      lastError = error;
      if (attempt === attempts) break;
    } finally {
      clearTimeout(timeout);
    }

    await sleep(700 * attempt);
  }

  throw lastError || new Error("AI provider request failed.");
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    return res.status(500).json({
      error: "GEMINI_API_KEY is not configured on the server."
    });
  }

  try {
    const {
      frames,
      duration,
      requestedClips = 3,
      topic = "YouTube Short",
      transcriptText = "",
      transcriptSegments = [],
      transcriptLanguage = ""
    } = req.body || {};

    if (!Array.isArray(frames) || frames.length < 2) {
      return res.status(400).json({
        error: "Send at least two sampled video frames."
      });
    }

    const safeFrames = frames.slice(0, 24).map((frame, index) => {
      const raw =
        typeof frame === "string"
          ? frame
          : frame?.dataUrl || frame?.image || "";

      const match = raw.match(
        /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/
      );

      if (!match) {
        throw new Error(
          `Frame ${index + 1} is not a supported base64 image.`
        );
      }

      return {
        mimeType: match[1],
        data: match[2],
        timestamp:
          typeof frame === "object"
            ? Number(frame.timestamp) || 0
            : 0
      };
    });

    const clipCount = Math.max(
      1,
      Math.min(5, Number(requestedClips) || 3)
    );

    const safeTranscript = String(transcriptText || "").slice(0, 45000);

    const safeTranscriptSegments = Array.isArray(transcriptSegments)
      ? transcriptSegments.slice(0, 1200).map((segment) => ({
          start: Math.max(0, Number(segment?.start) || 0),
          end: Math.max(0, Number(segment?.end) || 0),
          text: String(segment?.text || "").slice(0, 500)
        })).filter((segment) => segment.end > segment.start && segment.text)
      : [];

    const transcriptContext = safeTranscript
      ? `\nSpeech transcript (language: ${String(transcriptLanguage || "auto").slice(0, 30)}):\n${safeTranscript}\n` +
        `Timestamped transcript segments: ${JSON.stringify(safeTranscriptSegments).slice(0, 35000)}\n` +
        `Prioritize complete, engaging spoken moments and align clip start/end to the segment timestamps when useful. ` +
        `Do not select a clip solely because it contains a keyword; preserve enough context for the spoken idea to make sense.`
      : "No usable speech transcript was supplied. Select highlights from the sampled visual frames and timestamps.";

    const parts = [
      {
        text:
          `Analyze these sampled frames from a video about ${String(topic || "YouTube Short").slice(0, 120)}. ` +
          `Video duration: ${Number(duration) || "unknown"} seconds. ` +
          transcriptContext +
          `Suggest exactly ${clipCount} distinct highlight segments ` +
          `suitable for YouTube Shorts. Use timestamps in seconds. ` +
          `Each segment should be 15 to 60 seconds when the source allows it, ` +
          `avoid overlap, avoid dead or blank sections, and do not invent ` +
          `events not visible. Return ONLY valid JSON in this schema: ` +
          `{"highlights":[{"start":0,"end":30,"reason":"...","hook":"..."}]}. ` +
          `The timestamps supplied with each image identify its approximate ` +
          `position in the video.`
      },
      ...safeFrames.flatMap((frame) => [
        {
          text: `Frame timestamp: ${frame.timestamp} seconds`
        },
        {
          inline_data: {
            mime_type: frame.mimeType,
            data: frame.data
          }
        }
      ])
    ];

    let response = null;
    let result = {};

    try {
      response = await fetchWithRetry(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=" +
          encodeURIComponent(apiKey),
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts }],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.2
            }
          })
        },
        2
      );

      result = await response.json().catch(() => ({}));
    } catch (geminiError) {
      result = {
        error: {
          message:
            geminiError?.name === "AbortError"
              ? "Gemini request timed out."
              : (geminiError?.message || "Gemini request failed.")
        }
      };
    }

    let output = response?.ok
      ? result?.candidates?.[0]?.content?.parts
          ?.map((part) => part.text || "")
          .join("")
          .trim()
      : "";

    // Backup provider: Groq Vision.
    if (
      !output &&
      process.env.GROQ_API_KEY &&
      process.env.GROQ_VISION_MODEL
    ) {
      const groqContent = [{
        type: "text",
        text:
          `Analyze sampled frames and this speech transcript from a ${Number(duration) || "unknown"} second video. ` +
          transcriptContext +
          `Return exactly ${clipCount} distinct non-overlapping highlight segments suitable for YouTube Shorts. ` +
          `Each segment should be 15-60 seconds when possible, and never exceed 178 seconds. ` +
          `Use the frame timestamps. Do not invent events. Return JSON only: ` +
          `{"highlights":[{"start":0,"end":30,"reason":"...","hook":"..."}]}.`
      }];

      for (const frame of safeFrames) {
        groqContent.push({
          type: "text",
          text: `Frame timestamp: ${frame.timestamp} seconds`
        });

        groqContent.push({
          type: "image_url",
          image_url: {
            url: `data:${frame.mimeType};base64,${frame.data}`
          }
        });
      }

      const backupResponse = await fetchWithRetry(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model: process.env.GROQ_VISION_MODEL,
            messages: [{
              role: "user",
              content: groqContent
            }],
            temperature: 0.2,
            max_tokens: 1400,
            response_format: {
              type: "json_object"
            }
          })
        },
        2
      );

      const backupData = await backupResponse.json().catch(() => ({}));

      if (backupResponse.ok) {
        output =
          backupData?.choices?.[0]?.message?.content?.trim() || "";
      } else {
        console.error("Groq highlight backup error:", backupData);
      }
    }

    if (!output) {
      const providerMessage =
        result?.error?.message || "Gemini highlight analysis failed.";

      return res.status(503).json({
        error: `${providerMessage} ${
          process.env.GROQ_API_KEY && process.env.GROQ_VISION_MODEL
            ? "Groq backup was also unavailable."
            : "Configure GROQ_API_KEY and GROQ_VISION_MODEL to enable the backup provider."
        }`
      });
    }

    let parsed;

    try {
      const cleaned = output
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "");

      parsed = JSON.parse(cleaned);
    } catch {
      return res.status(502).json({
        error: "AI provider returned invalid highlight JSON."
      });
    }

    const maxDuration =
      Number(duration) > 0
        ? Number(duration)
        : Infinity;

    const highlights = (
      Array.isArray(parsed.highlights)
        ? parsed.highlights
        : []
    )
      .map((item) => ({
        start: Math.max(0, Number(item.start) || 0),
        end: Math.min(
          maxDuration,
          Number(item.end) || 0
        ),
        reason: String(item.reason || ""),
        hook: String(item.hook || "")
      }))
      .filter(
        (item) =>
          item.end > item.start &&
          item.end - item.start <= 178
      )
      .sort((a, b) => a.start - b.start)
      .slice(0, 5);

    if (!highlights.length) {
      return res.status(502).json({
        error: "No valid highlight segments were returned."
      });
    }

    return res.status(200).json({
      highlights
    });

  } catch (error) {
    console.error("Analyze highlights error:", error);

    return res.status(400).json({
      error: error?.message || "Invalid request."
    });
  }
}
