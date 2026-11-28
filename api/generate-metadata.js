
// Vercel serverless endpoint: /api/generate-metadata
// Groq Vision integration.
// Required: GROQ_API_KEY
// Optional: GROQ_VISION_MODEL, GROQ_FALLBACK_VISION_MODEL

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function retryDelay(response, attempt) {
  const retryAfter = Number(response?.headers?.get("retry-after"));

  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter * 1000, 15000);
  }

  return Math.min(1000 * (2 ** (attempt - 1)), 8000);
}

async function callGroq({ apiKey, model, messages }) {
  let lastError = "Groq request failed.";

  for (let attempt = 1; attempt <= 3; attempt += 1) {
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
      lastError = error?.message || "Could not connect to Groq.";

      if (attempt < 3) {
        await sleep(1000 * (2 ** (attempt - 1)));
      }

      continue;
    }

    const data = await response.json().catch(() => ({}));

    if (response.ok) return data;

    lastError =
      data?.error?.message || `Groq API error (${response.status})`;

    const retryable = [408, 429, 500, 502, 503, 504].includes(
      response.status
    );

    if (!retryable) {
      const error = new Error(lastError);
      error.status = response.status;
      throw error;
    }

    if (attempt < 3) {
      await sleep(retryDelay(response, attempt));
    }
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

    return {
      mimeType,
      data: match[2]
    };
  }

  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    throw new Error("A sampled frame is not valid base64 image data.");
  }

  return {
    mimeType: "image/jpeg",
    data: raw
  };
}

function buildMessages(frames, duration) {
  const content = [
    {
      type: "text",
      text:
        `Analyze these sampled frames from a ${Number(duration) || "unknown"} second video.\n\n` +
        `Generate accurate YouTube Shorts metadata based only on visible content.\n` +
        `Identify the actual subject, action, setting and most interesting moment.\n\n` +
        `TITLE RULES:\n` +
        `- Write an engaging, natural title under 70 characters.\n` +
        `- Make it specific to the actual video.\n` +
        `- Do not invent facts or use misleading clickbait.\n` +
        `- Never mention frame count, duration or editing speed.\n\n` +
        `DESCRIPTION RULES:\n` +
        `- Write 1-2 natural sentences about the visible content.\n` +
        `- Avoid generic filler and keyword stuffing.\n` +
        `- Do not invent names, locations or events.\n\n` +
        `HASHTAG RULES:\n` +
        `- Return 3-5 relevant hashtags.\n` +
        `- Include #Shorts once.\n` +
        `- Avoid automatically repeating #Viral and #Trending.\n\n` +
        `THUMBNAIL HOOK:\n` +
        `- Write 2-5 short words matching the video.\n\n` +
        `Return valid JSON only:\n` +
        `{"title":"Specific title","description":"Natural description","hashtags":["#Shorts","#RelevantTag"],"thumbnailHook":"Short hook"}`
    }
  ];

  // IMPORTANT: Qwen Vision supports a maximum of 3 images per request.
  for (const frame of frames.slice(0, 3)) {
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

  return [
    {
      role: "user",
      content
    }
  ];
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");

    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const apiKey = process.env.GROQ_API_KEY;

  const primaryModel =
    process.env.GROQ_VISION_MODEL || "qwen/qwen3.8-27b";

  const fallbackModel =
    process.env.GROQ_FALLBACK_VISION_MODEL || "";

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
        error: "At least two valid video frame images are required."
      });
    }

    let result;
    let usedModel = primaryModel;

    try {
      result = await callGroq({
        apiKey,
        model: primaryModel,
        messages
      });
    } catch (primaryError) {
      const temporary = [
        408, 429, 500, 502, 503, 504
      ].includes(primaryError.status);

      if (
        !fallbackModel ||
        fallbackModel === primaryModel ||
        !temporary
      ) {
        throw primaryError;
      }

      result = await callGroq({
        apiKey,
        model: fallbackModel,
        messages
      });

      usedModel = fallbackModel;
    }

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

    const description = String(
      data.description || ""
    ).trim();

    const hashtags = [
      ...new Set(
        (Array.isArray(data.hashtags) ? data.hashtags : [])
          .map((tag) => {
            const clean = String(tag)
              .trim()
              .replace(/[^\p{L}\p{N}_#]/gu, "");

            return clean
              ? clean.startsWith("#")
                ? clean
                : `#${clean}`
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
      thumbnailHook: String(
        data.thumbnailHook || title
      ).trim().slice(0, 40),
      model: usedModel,
      provider: "groq"
    });

  } catch (error) {
    console.error("Groq generate metadata error:", error);

    const status = [
      400, 401, 403, 404, 408, 413, 422, 429,
      500, 502, 503, 504
    ].includes(error.status)
      ? (error.status >= 500 ? 503 : error.status)
      : 503;

    return res.status(status).json({
      error:
        error.message || "Groq metadata generation failed."
    });
  }
}
