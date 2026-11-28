// Vercel serverless endpoint: /api/generate-metadata
// Groq Vision integration.
// Add GROQ_API_KEY and GROQ_VISION_MODEL in Vercel Environment Variables.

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
      if (attempt < 3) await sleep(1000 * (2 ** (attempt - 1)));
      continue;
    }

    const data = await response.json().catch(() => ({}));

    if (response.ok) return data;

    lastError = data?.error?.message || `Groq API error (${response.status})`;

    const retryable = [408, 429, 500, 502, 503, 504].includes(response.status);

    if (!retryable) {
      const error = new Error(lastError);
      error.status = response.status;
      throw error;
    }

    if (attempt < 3) await sleep(retryDelay(response, attempt));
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
    throw new Error("A sampled frame is not valid base64 image data.");
  }

  return { mimeType: "image/jpeg", data: raw };
}

function buildMessages(frames, duration) {
  const content = [{
    type: "text",
    text:
      `You are an expert YouTube Shorts editor and metadata writer. ` +
      `Analyze the sampled video frames as one complete short video. ` +
      `Video duration is ${Number(duration) || "unknown"} seconds, ` +
      `but duration and frame count are technical metadata, not the subject.\n\n` +

      `First identify the actual visible subject, action, setting, mood, ` +
      `and most interesting moment. Then write metadata that accurately ` +
      `matches that content. If the frames do not provide enough context, ` +
      `use a concise neutral description of only what is clearly visible. Never guess.\n\n` +

      `TITLE RULES: Write one natural, curiosity-building title under 70 characters. ` +
      `Make it specific to the visible event or subject. Avoid vague clickbait, ` +
      `false claims, all-caps spam, and generic phrases such as Viral Video, ` +
      `Must Watch, Insane Moment. Do not repeat the same title structure across videos. ` +
      `Do not mention seconds, duration, number of frames, editing speed, or montage ` +
      `unless that is genuinely the video's topic.\n\n` +

      `DESCRIPTION RULES: Write 1-2 useful, natural sentences about what viewers actually see. ` +
      `Add context only when supported by the frames. Do not begin with filler such as ` +
      `Watch this, Check out this, or A fast-paced video. Do not mention duration, ` +
      `frame counts, or technical editing details. Avoid keyword stuffing.\n\n` +

      `HASHTAG RULES: Return 3-5 concise hashtags closely related to the actual subject ` +
      `and action. Include #Shorts once. Do not automatically add #Viral, #Trending, ` +
      `#ForYou, or #MustWatch unless truly relevant. Avoid duplicates.\n\n` +

      `THUMBNAIL HOOK: 2-5 short words, accurate to the main visible moment.\n\n` +

      `Return JSON only using this exact schema: ` +
      `{"title":"specific title under 70 characters",` +
      `"description":"1-2 natural content-specific sentences",` +
      `"hashtags":["#Shorts","#subjectTag","#actionTag"],` +
      `"thumbnailHook":"2-5 words"}.\n\n` +

      `Quality check: Could this title and description fit thousands of unrelated videos? ` +
      `If yes, make them more specific. Never invent names, locations, identities, events, or outcomes.`
  }];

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
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.GROQ_API_KEY;
  const primaryModel = process.env.GROQ_VISION_MODEL;
  const fallbackModel = process.env.GROQ_FALLBACK_VISION_MODEL || "";

  if (!apiKey) {
    return res.status(500).json({
      error: "GROQ_API_KEY is missing in Vercel Environment Variables."
    });
  }

  if (!primaryModel) {
    return res.status(500).json({
      error: "GROQ_VISION_MODEL is missing. Set a vision-capable model ID from your Groq Console."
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
      const temporary = [408, 429, 500, 502, 503, 504].includes(
        primaryError.status
      );

      if (!fallbackModel || fallbackModel === primaryModel || !temporary) {
        throw primaryError;
      }

      result = await callGroq({
        apiKey,
        model: fallbackModel,
        messages
      });

      usedModel = fallbackModel;
    }

    const output = result?.choices?.[0]?.message?.content?.trim();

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

    const hashtags = [...new Set(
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
    )].slice(0, 5);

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
      error: error.message || "Groq metadata generation failed."
    });
  }
}
