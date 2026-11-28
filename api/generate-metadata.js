
// Vercel API: /api/generate-metadata
// Required Environment Variable: GEMINI_API_KEY
// Optional: GEMINI_MODEL
// Optional: GEMINI_FALLBACK_MODEL

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

async function callGemini({ apiKey, model, parts }) {
  const url =
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

  let lastError = "Gemini request failed.";

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts
            }
          ],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.4,
            maxOutputTokens: 1200
          }
        })
      });

      const responseData = await response.json().catch(() => ({}));

      if (response.ok) {
        return responseData;
      }

      lastError =
        responseData?.error?.message ||
        `Gemini API error (${response.status})`;

      const retryable = [
        408, 429, 500, 502, 503, 504
      ].includes(response.status);

      if (!retryable) {
        const error = new Error(lastError);
        error.status = response.status;
        throw error;
      }

      if (attempt < 3) {
        const retryAfter = Number(
          response.headers.get("retry-after")
        );

        const delay =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 10000)
            : 1000 * (2 ** (attempt - 1));

        await sleep(delay);
      }

    } catch (error) {
      if (error.status) throw error;

      lastError =
        error.message || "Gemini network request failed.";

      if (attempt < 3) {
        await sleep(1000 * (2 ** (attempt - 1)));
      }
    }
  }

  const error = new Error(lastError);
  error.status = 503;
  throw error;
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
      error: "GEMINI_API_KEY is missing in Vercel Environment Variables."
    });
  }

  try {
    const {
      frames,
      duration
    } = req.body || {};

    if (!Array.isArray(frames) || frames.length < 2) {
      return res.status(400).json({
        error: "At least two video frames are required."
      });
    }

    const parts = [
      {
        text:
          `Analyze these frames from a ${Number(duration) || "unknown"} second video.\n\n` +
          `Generate accurate YouTube Shorts metadata based only on visible content.\n\n` +
          `Return valid JSON:\n` +
          `{\n` +
          `  "title": "Engaging title under 90 characters",\n` +
          `  "description": "1-3 natural sentences",\n` +
          `  "hashtags": ["#Shorts", "#relevantTag", "#relevantTag2"],\n` +
          `  "thumbnailHook": "2-5 words"\n` +
          `}\n\n` +
          `Do not invent facts. Use relevant hashtags. Avoid repetitive generic metadata.`
      }
    ];

    for (const frame of frames.slice(0, 16)) {
      if (!frame || !frame.data) continue;

      const rawData = String(frame.data);

      const match = rawData.match(
        /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.*)$/s
      );

      const imageData = match ? match[2] : rawData;
      const mimeType = match ? match[1] : "image/jpeg";

      parts.push({
        text: `Video frame at ${Number(frame.time) || 0} seconds`
      });

      parts.push({
        inline_data: {
          mime_type: mimeType,
          data: imageData
        }
      });
    }

    if (parts.length < 5) {
      return res.status(400).json({
        error: "Video frames contain insufficient image data."
      });
    }

    // Primary model
    const primaryModel =
      process.env.GEMINI_MODEL || "gemini-3.8-flash";

    // Set only a model ID verified in Google AI Studio.
    const fallbackModel =
      process.env.GEMINI_FALLBACK_MODEL || "";

    let result;
    let usedModel = primaryModel;

    try {
      result = await callGemini({
        apiKey,
        model: primaryModel,
        parts
      });

    } catch (primaryError) {
      const isTemporary = [
        408, 429, 500, 502, 503, 504
      ].includes(primaryError.status);

      if (
        !fallbackModel ||
        fallbackModel === primaryModel ||
        !isTemporary
      ) {
        throw primaryError;
      }

      try {
        result = await callGemini({
          apiKey,
          model: fallbackModel,
          parts
        });

        usedModel = fallbackModel;

      } catch (fallbackError) {
        console.error("Gemini primary and fallback failed:", {
          primary: primaryError.message,
          fallback: fallbackError.message
        });

        const error = new Error(
          "Gemini is temporarily busy on both models. " +
          "Please try again in a few minutes."
        );

        error.status = fallbackError.status || 503;
        throw error;
      }
    }

    const output =
      result?.candidates?.[0]?.content?.parts
        ?.map((part) => part.text || "")
        .join("")
        .trim();

    if (!output) {
      return res.status(502).json({
        error: "Gemini returned an empty response."
      });
    }

    let data;

    try {
      data = JSON.parse(output);
    } catch {
      return res.status(502).json({
        error: "Gemini returned invalid JSON."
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

            if (!clean) return "";

            return clean.startsWith("#")
              ? clean
              : `#${clean}`;
          })
          .filter((tag) => tag.length > 1)
      )
    ].slice(0, 5);

    if (!title || !description || !hashtags.length) {
      return res.status(502).json({
        error: "Gemini metadata was incomplete."
      });
    }

    return res.status(200).json({
      title: title.slice(0, 95),
      description: description.slice(0, 1800),
      hashtags,
      thumbnailHook: String(
        data.thumbnailHook || title
      ).trim().slice(0, 40),
      model: usedModel
    });

  } catch (error) {
    console.error("Generate metadata error:", error);

    const status = [
      400, 401, 403, 404, 408,
      429, 500, 502, 503, 504
    ].includes(error.status)
      ? (error.status >= 500 ? 503 : error.status)
      : 503;

    return res.status(status).json({
      error:
        error.message ||
        "Metadata generation failed. Please try again shortly."
    });
  }
}
