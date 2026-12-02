
export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({
      error: 'Method not allowed'
    });
  }

  const body = typeof req.body === 'string'
    ? (() => {
        try {
          return JSON.parse(req.body);
        } catch {
          return {};
        }
      })()
    : (req.body || {});

  const refreshToken = String(
    body.refresh_token || ''
  ).trim();

  const clientId = String(
    process.env.GOOGLE_CLIENT_ID ||
    process.env.VITE_GOOGLE_CLIENT_ID ||
    ''
  ).trim();

  const clientSecret = String(
    process.env.GOOGLE_CLIENT_SECRET || ''
  ).trim();

  if (!refreshToken) {
    return res.status(400).json({
      error: 'Missing refresh_token'
    });
  }

  if (!clientId || !clientSecret) {
    return res.status(500).json({
      error: 'Google OAuth server environment is not configured.'
    });
  }

  try {
    const response = await fetch(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          refresh_token: refreshToken,
          grant_type: 'refresh_token'
        })
      }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return res.status(response.status).json({
        error:
          data.error_description ||
          data.error ||
          'Google token refresh failed.'
      });
    }

    res.setHeader('Cache-Control', 'no-store');

    return res.status(200).json({
      access_token: data.access_token,
      refresh_token: data.refresh_token || refreshToken,
      expires_in: data.expires_in,
      token_type: data.token_type
    });
  } catch {
    return res.status(503).json({
      error: 'Could not reach Google token service.'
    });
  }
}
