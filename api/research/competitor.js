
const BASE_URL = "https://api.scrapecreators.com";

function getVideos(data) {
  if (Array.isArray(data)) return data;

  const candidates = [
    data?.videos,
    data?.shorts,
    data?.items,
    data?.data?.videos,
    data?.data?.shorts,
    data?.data?.items,
    data?.data
  ];

  return candidates.find(Array.isArray) || [];
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  const apiKey = process.env.SCRAPECREATORS_API_KEY;

  if (!apiKey) {
    return res.status(500).json({
      error: "SCRAPECREATORS_API_KEY is missing in Vercel Environment Variables."
    });
  }

  try {
    const { platform, handle } = req.body || {};

    if (platform !== "youtube") {
      return res.status(400).json({
        error: "Currently only YouTube competitor research is enabled."
      });
    }

    if (
      typeof handle !== "string" ||
      handle.trim().length < 2 ||
      handle.length > 150
    ) {
      return res.status(400).json({
        error: "Enter a valid YouTube channel handle or channel ID."
      });
    }

    const params = new URLSearchParams({
      handle: handle.trim().replace(/^@/, "")
    });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);

    let response;

    try {
      response = await fetch(
        `${BASE_URL}/v1/youtube/channel/shorts?${params.toString()}`,
        {
          method: "GET",
          headers: {
            "x-api-key": apiKey,
            "Accept": "application/json"
          },
          signal: controller.signal
        }
      );
    } finally {
      clearTimeout(timeout);
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error(
        "ScrapeCreators API error:",
        response.status
      );

      return res.status(
        response.status === 429 ? 429 : 502
      ).json({
        error:
          response.status === 401 || response.status === 403
            ? "ScrapeCreators API key is invalid or does not have access."
            : response.status === 429
              ? "ScrapeCreators rate limit reached. Please try again later."
              : "ScrapeCreators research request failed."
      });
    }

    const videos = getVideos(data);

    return res.status(200).json({
      success: true,
      platform: "youtube",
      competitor: handle.trim(),
      total: videos.length,
      videos,
      notice: videos.length
        ? "Public YouTube Shorts research completed."
        : "No videos were returned for this channel.",
      fetchedAt: new Date().toISOString()
    });

  } catch (error) {
    console.error("Competitor research error:", error);

    return res.status(502).json({
      error: error.name === "AbortError"
        ? "ScrapeCreators request timed out. Please try again."
        : "Unable to complete competitor research."
    });
  }
}
