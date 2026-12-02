
const DEFAULT_ORIGIN = 'https://www.shortspilot.in';

const ALLOWED_ORIGINS = new Set([
  'https://www.shortspilot.in',
  'https://shortspilot.in'
]);

function resolveOrigin(state) {
  try {
    const decoded = JSON.parse(
      Buffer.from(String(state || ''), 'base64').toString('utf8')
    );

    const candidate = String(decoded?.origin || '')
      .trim()
      .replace(/\/$/, '');

    if (ALLOWED_ORIGINS.has(candidate)) return candidate;

    const local = new URL(candidate);

    if (
      local.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(local.hostname)
    ) {
      return local.origin;
    }
  } catch {}

  return DEFAULT_ORIGIN;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).send('Method not allowed');
  }

  const { code, state, error } = req.query || {};
  const origin = resolveOrigin(state);

  const clientId = String(
    process.env.GOOGLE_CLIENT_ID ||
    process.env.VITE_GOOGLE_CLIENT_ID ||
    ''
  ).trim();

  const clientSecret = String(
    process.env.GOOGLE_CLIENT_SECRET || ''
  ).trim();

  const redirectUri = `${origin}/api/youtube/callback`;

  const redirectError = (reason) =>
    res.redirect(`${origin}/?error=${encodeURIComponent(reason)}`);

  if (error) return redirectError(String(error));
  if (!code) return redirectError('no_code_received');

  if (!clientId || !clientSecret) {
    return redirectError('google_oauth_server_environment_missing');
  }

  try {
    const tokenRes = await fetch(
      'https://oauth2.googleapis.com/token',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: new URLSearchParams({
          code: String(code),
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code'
        })
      }
    );

    const tokenData = await tokenRes.json().catch(() => ({}));

    if (!tokenRes.ok || !tokenData.access_token) {
      return redirectError(
        tokenData.error || 'token_exchange_failed'
      );
    }

    const fragment = new URLSearchParams({
      access_token: tokenData.access_token,
      ...(tokenData.refresh_token
        ? { refresh_token: tokenData.refresh_token }
        : {})
    });

    res.setHeader('Cache-Control', 'no-store');

    return res.redirect(`${origin}/#${fragment.toString()}`);
  } catch {
    return redirectError('callback_exception');
  }
}
