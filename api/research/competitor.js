const FEED_URL =
  "https://www.youtube.com/feeds/videos.xml";

function getTag(xml, tag) {
  const match = xml.match(
    new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i")
  );

  return match ? match[1].trim() : "";
}

function decodeXml(value = "") {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({
      error: "Method not allowed"
    });
  }

  try {
    const { handle, channelId } = req.body || {};
    const input = String(channelId || handle || "").trim();

    const match = input.match(/UC[a-zA-Z0-9_-]{22}/);

    if (!match) {
      return res.status(400).json({
        error: "Please enter a valid YouTube channel ID or channel URL containing its UC channel ID."
      });
    }

    const id = match[0];

    const response = await fetch(
      `${FEED_URL}?channel_id=${encodeURIComponent(id)}`,
      {
        headers: {
          Accept: "application/atom+xml, application/xml"
        },
        signal: AbortSignal.timeout(15000)
      }
    );

    if (!response.ok) {
      return res.status(502).json({
        error: "Unable to retrieve the public YouTube feed."
      });
    }

    const xml = await response.text();

    const entries = xml.match(
      /<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi
    ) || [];

    const videos = entries.map(entry => {
      const title = decodeXml(getTag(entry, "title"));

      const videoId = decodeXml(
        getTag(entry, "yt:videoId")
      );

      const published = decodeXml(
        getTag(entry, "published")
      );

      const author = decodeXml(
        getTag(entry, "name")
      );

      return {
        id: videoId,
        title,
        author,
        published,
        url: videoId
          ? `https://www.youtube.com/watch?v=${videoId}`
          : "",
        source: "YouTube RSS"
      };
    }).filter(video => video.id);

    return res.status(200).json({
      success: true,
      platform: "youtube",
      channelId: id,
      total: videos.length,
      videos,
      notice: "Public YouTube uploads retrieved. View and engagement counts are not provided by RSS.",
      fetchedAt: new Date().toISOString()
    });

  } catch (error) {
    console.error("YouTube RSS error:", error);

    return res.status(502).json({
      error: "YouTube feed request failed. Please try again."
    });
  }
}
