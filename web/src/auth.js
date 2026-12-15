let accessToken = null;
let idToken = null;
let cachedConfig = null;

const VERIFIER_KEY = 'omni_pkce_verifier';
const STATE_KEY = 'omni_pkce_state';

function base64url(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function challenge(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64url(digest);
}

export async function loadConfig() {
  if (cachedConfig) return cachedConfig;
  const res = await fetch('/api/config');
  if (!res.ok) throw new Error(`config unavailable: ${res.status}`);
  cachedConfig = await res.json();
  return cachedConfig;
}

export function getToken() {
  return accessToken;
}

export function getClaims() {
  if (!accessToken) return null;
  try {
    const part = accessToken.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(part));
  } catch {
    return null;
  }
}

export async function signIn() {
  const config = await loadConfig();
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  sessionStorage.setItem(STATE_KEY, state);
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: `${location.origin}/`,
    response_type: 'code',
    scope: 'openid profile email',
    code_challenge: await challenge(verifier),
    code_challenge_method: 'S256',
    state,
  });
  location.assign(`${config.authorizationUrl}?${params}`);
}

export async function handleRedirect() {
  const url = new URL(location.href);
  const code = url.searchParams.get('code');
  const oauthError = url.searchParams.get('error');
  if (oauthError) {
    history.replaceState({}, '', '/');
    throw new Error(url.searchParams.get('error_description') || oauthError);
  }
  if (!code) return null;

  const expectedState = sessionStorage.getItem(STATE_KEY);
  const verifier = sessionStorage.getItem(VERIFIER_KEY);
  sessionStorage.removeItem(STATE_KEY);
  sessionStorage.removeItem(VERIFIER_KEY);
  if (!verifier || !expectedState || url.searchParams.get('state') !== expectedState) {
    history.replaceState({}, '', '/');
    throw new Error('invalid sign-in state');
  }

  const config = await loadConfig();
  const res = await fetch(config.tokenUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: config.clientId,
      code,
      redirect_uri: `${location.origin}/`,
      code_verifier: verifier,
    }),
  });
  const json = await res.json().catch(() => null);
  history.replaceState({}, '', '/');
  if (!res.ok || !json?.access_token) {
    throw new Error(json?.error_description || json?.error || 'token exchange failed');
  }
  accessToken = json.access_token;
  idToken = typeof json.id_token === 'string' ? json.id_token : null;
  return accessToken;
}

export async function signOut() {
  let target = '/';
  try {
    const config = await loadConfig();
    const params = new URLSearchParams({
      client_id: config.clientId,
      post_logout_redirect_uri: `${location.origin}/`,
    });
    if (idToken) params.set('id_token_hint', idToken);
    target = `${config.issuer}/protocol/openid-connect/logout?${params}`;
  } catch {
    target = '/';
  }
  accessToken = null;
  idToken = null;
  location.assign(target);
}
