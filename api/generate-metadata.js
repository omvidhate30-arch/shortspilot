
// Vercel API: /api/generate-metadata
// Groq Vision API for YouTube Shorts metadata

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function callGroq({ apiKey, model, messages }) {
  let lastError = "Groq request failed.";

  for (let attempt = 1; attempt <= 3; attempt++) {
    let response;

    try {
      response = await fetch(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            model,
            messages,
            temperature: 0.3,
            max_tokens: 1200,
            response_format: { type: "json_object" }
          })
        }
      );
    } catch (error) {
      lastError = error.message || "Could not connect to Groq.";
      if (attempt < 3) await sleep(1000 * (2 ** (attempt - 1)));
      continue;
    }

    const data = await response.json().catch(() => ({}));

    if (response.ok) return data;

    lastError = data?.error?.message || `Groq API error (${response.status})`;

    if (![408, 429, 500, 502, 503, 504].includes(response.status)) {
      const error = new Error(lastError);
      error.status = response.status;
      throw error;
    }

    if (attempt < 3) await sleep(1000 * (2 ** (attempt - 1)));
  }

  const error = new Error(lastError);
  error.status = 503;
  throw error;
}

function parseFrameData(value) {
  const raw = String(value || "");

  const match = raw.match(
    /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i
  );

  if (match) {
    const mimeType =
      match[1].toLowerCase() === "image/jpg"
        ? "image/jpeg"
        : match[1].toLowerCase();

    return { mimeType, data: match[2] };
  }

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    throw new Error("Invalid base64 image data.");
  }

  return { mimeType: "image/jpeg", data: raw };
}

function buildMessages(frames, duration) {
  const content = [
    {
      type: "text",
      text: `
You are an expert YouTube Shorts content analyst and SEO writer.

Analyze all supplied video frames together.

Video duration: ${Number(duration) || "unknown"} seconds.

FIRST identify:
- The actual subject of the video.
- What is happening.
- The setting and visible objects.
- The most interesting or surprising moment.
- The mood or purpose of the video.

TITLE:
- Write one engaging, natural title under 70 characters.
- Make it specific to the actual video.
- Use curiosity without misleading viewers.
- Never mention frame count, video duration, or editing speed.
- Avoid generic titles like "Amazing Viral Video" or "Must Watch".

DESCRIPTION:
- Write 1-2 natural sentences.
- Describe what actually happens in the video.
- Do not invent people, locations, events, or facts.
- Avoid repetitive filler and keyword stuffing.

HASHTAGS:
- Return 3-5 relevant hashtags.
- Include #Shorts once.
- Choose hashtags based on the actual video subject.
- Do not automatically use #Viral or #Trending.

THUMBNAIL HOOK:
- Return 2-5 short, interesting words.
- Must match the visible content.

IMPORTANT:
Every video's metadata must be different when its content is different.
Do not use generic templates.
Do not describe technical video properties as the video topic.

Return valid JSON only:
{
  "title": "Specific video title",
  "description": "Natural content-specific description",
  "hashtags": ["#Shorts", "#RelevantTopic"],
  "thumbnailHook": "Short hook"
}
`
    }
  ];

  for (const frame of frames.slice(0, 12)) {
    if (!frame?.data) continue;

    const image = parseFrameData(frame.data);

    content.push({
      type: "text",
      text: `Video frame at ${Number(frame.time) || 0} seconds.`
    });

    content.push({
      type: "image_url",
      image_url: {
        url: `data:${image.mimeType};base64,${image.data}`
      }
    });
  }

  return [{ role: "user", content }];
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const apiKey = process.env.GROQ_API_KEY;

  const model =
    process.env.GROQ_VISION_MODEL || "qwen/qwen3.8-27b";

  if (!apiKey) {
    return res.status(500).json({
      error: "GROQ_API_KEY is missing in Vercel Environment Variables."
    });
  }

  try {
    const { frames, duration } = req.body || {};

    if (!Array.isArray(frames) || frames.length < 2) {
      return res.status(400).json({
        error: "At least two video frames are required."
      });
    }

    const messages = buildMessages(frames, duration);

    const imageCount = messages[0].content.filter(
      (part) => part.type === "image_url"
    ).length;

    if (imageCount < 2) {
      return res.status(400).json({
        error: "At least two valid video frames are required."
      });
    }

    const result = await callGroq({
      apiKey,
      model,
      messages
    });

    const output =
      result?.choices?.[0]?.message?.content?.trim();

    if (!output) {
      return res.status(502).json({
        error: "Groq returned an empty response."
      });
    }

    let data;

    try {
      const cleaned = output
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/, "");

      data = JSON.parse(cleaned);
    } catch {
      return res.status(502).json({
        error: "Groq returned invalid JSON."
      });
    }

    const title = String(data.title || "").trim();
    const description = String(data.description || "").trim();

    const hashtags = [
      ...new Set(
        (Array.isArray(data.hashtags) ? data.hashtags : [])
          .map((tag) => {
            const clean = String(tag)
              .trim()
              .replace(/[^\p{L}\p{N}_#]/gu, "");

            return clean
              ? (clean.startsWith("#") ? clean : `#${clean}`)
              : "";
          })
          .filter((tag) => tag.length > 1)
      )
    ].slice(0, 5);

    if (!title || !description || !hashtags.length) {
      return res.status(502).json({
        error: "Groq metadata was incomplete."
      });
    }

    return res.status(200).json({
      title: title.slice(0, 95),
      description: description.slice(0, 1800),
      hashtags,
      thumbnailHook: String(data.thumbnailHook || title)
        .trim()
        .slice(0, 40),
      model,
      provider: "groq"
    });

  } catch (error) {
    console.error("Groq metadata error:", error);

    const status =
      [400, 401, 403, 404, 408, 413, 422, 429].includes(error.status)
        ? error.status
        : 503;

    return res.status(status).json({
      error: error.message || "Groq metadata generation failed."
    });
  }
}
