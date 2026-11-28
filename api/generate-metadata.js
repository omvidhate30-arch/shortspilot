
const GROQ_API_URL =
  "https://api.groq.com/openai/v1/chat/completions";

const GROQ_MODEL = "openai/gpt-oss-120b";

function extractJSON(content) {
  const cleaned = String(content || "")
    .replace(/```json/gi, "")
    .replace(/```/g, "")
    .trim();

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");

  if (start === -1 || end === -1) {
    throw new Error("Invalid JSON response from Groq.");
  }

  return JSON.parse(cleaned.slice(start, end + 1));
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({
      error: "Method not allowed",
    });
  }

  const apiKey = process.env.GROQ_API_KEY;

  if (!apiKey) {
    return res.status(500).json({
      error: "GROQ_API_KEY is missing.",
    });
  }

  try {
    const { duration, frames } = req.body || {};

    if (!Array.isArray(frames) || frames.length === 0) {
      return res.status(400).json({
        error: "Video frames are required.",
      });
    }

    // This model is text-only. Use the frame timestamps
    // as context; do not send image data to this model.
    const frameDetails = frames
      .slice(0, 16)
      .map((frame, index) => {
        if (typeof frame === "string") {
          return `Frame ${index + 1}: timestamp unavailable`;
        }

        return `Frame ${index + 1}: timestamp ${
          frame?.time ?? "unknown"
        } seconds`;
      })
      .join("\n");

    const prompt = `
You are an expert YouTube Shorts SEO and content specialist.

Create engaging YouTube Shorts metadata.

Video duration: ${Number(duration) || "Unknown"} seconds.

Available frame timestamps:
${frameDetails}

Generate:
1. A catchy and searchable YouTube Shorts title.
2. An engaging SEO-friendly description.
3. Relevant hashtags.
4. A short, powerful thumbnail hook.

Return ONLY valid JSON in this exact format:

{
  "title": "Your title here",
  "description": "Your description here",
  "hashtags": ["#Shorts", "#Trending"],
  "thumbnailHook": "Watch This!"
}

Rules:
- Make the title engaging and concise.
- Use natural, readable language.
- Include relevant search keywords.
- Do not invent video events or details.
- Keep the thumbnail hook short.
- Return hashtags as an array.
- Do not include Markdown or explanations.
`;

    const response = await fetch(GROQ_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [
          {
            role: "user",
            content: prompt,
          },
        ],
        temperature: 0.7,
        max_tokens: 1200,
      }),
    });

    const result = await response.json();

    if (!response.ok) {
      console.error("Groq API error:", result);

      return res.status(response.status).json({
        error:
          result?.error?.message ||
          "Groq API request failed.",
      });
    }

    const generatedText =
      result?.choices?.[0]?.message?.content;

    if (!generatedText) {
      throw new Error("Groq returned an empty response.");
    }

    const metadata = extractJSON(generatedText);

    return res.status(200).json({
      title: String(metadata.title || ""),
      description: String(metadata.description || ""),
      hashtags: Array.isArray(metadata.hashtags)
        ? metadata.hashtags.map(String)
        : [],
      thumbnailHook: String(
        metadata.thumbnailHook || ""
      ),
    });
  } catch (error) {
    console.error("Metadata generation error:", error);

    return res.status(500).json({
      error:
        error.message ||
        "Failed to generate metadata.",
    });
  }
}
