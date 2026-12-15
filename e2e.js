/* Chiffrement de bout en bout des données nominatives (AES-256-GCM).
 *
 * - Une clé secrète de 32 octets par session/tournoi, générée côté client.
 * - La clé ne voyage QUE dans le fragment d'URL (#k=...), jamais envoyée au serveur
 *   ni écrite en base. Le QR code encode l'URL complète, fragment inclus.
 * - En base, seuls des jetons "enc1.<iv>.<chiffré>" sont écrits.
 * - localStorage ne sert qu'au confort de rechargement (le fragment reste la source).
 */
(function () {
  const PLACEHOLDER = '\u{1F512}';
  const TOKEN_RE = /enc1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  // 1. base64url
  const toB64u = (bytes) => {
    let s = '';
    new Uint8Array(bytes).forEach((b) => { s += String.fromCharCode(b); });
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const fromB64u = (str) => {
    const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };

  let cryptoKey = null;
  let keyString = null;
  const cache = new Map(); // jeton -> texte clair (ou placeholder)

  // 2. génération de la clé (32 octets aléatoires)
  const generateKeyString = () => toB64u(crypto.getRandomValues(new Uint8Array(32)));

  // 3. import de la clé (non extractible)
  const setCryptoKey = async (k) => {
    const raw = fromB64u(k);
    if (raw.length !== 32) throw new Error('Clé invalide');
    cryptoKey = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    keyString = k;
    // les échecs précédents (pas de clé / mauvaise clé) doivent être retentés
    for (const [t, v] of cache) if (v === PLACEHOLDER) cache.delete(t);
  };

  // 4. chiffrement : IV aléatoire de 12 octets par appel
  const encText = async (text) => {
    if (!cryptoKey) throw new Error('Clé de chiffrement absente : ouvrez le lien/QR complet.');
    if (text === PLACEHOLDER) throw new Error('Données non déchiffrées : écriture refusée.');
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, enc.encode(String(text)));
    const token = `enc1.${toB64u(iv)}.${toB64u(ct)}`;
    cache.set(token, String(text));
    return token;
  };

  // 5 + 6. déchiffrement avec cache ; placeholder en cas d'échec
  const decToken = async (token) => {
    if (cache.has(token)) return cache.get(token);
    let plain = PLACEHOLDER;
    try {
      if (cryptoKey) {
        const [, iv, ct] = token.split('.');
        const buf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64u(iv) }, cryptoKey, fromB64u(ct));
        plain = dec.decode(buf);
      }
    } catch (e) { /* mauvaise clé ou jeton altéré */ }
    cache.set(token, plain);
    return plain;
  };

  // 7. scan récursif, déchiffrement en lot, substitution
  const collectTokens = (node, set) => {
    if (typeof node === 'string') {
      const m = node.match(TOKEN_RE);
      if (m) m.forEach((t) => set.add(t));
    } else if (Array.isArray(node)) node.forEach((n) => collectTokens(n, set));
    else if (node && typeof node === 'object') Object.values(node).forEach((n) => collectTokens(n, set));
  };
  const substitute = (node) => {
    if (typeof node === 'string') return node.replace(TOKEN_RE, (t) => (cache.has(t) ? cache.get(t) : PLACEHOLDER));
    if (Array.isArray(node)) return node.map(substitute);
    if (node && typeof node === 'object') {
      const o = {};
      for (const k of Object.keys(node)) o[k] = substitute(node[k]);
      return o;
    }
    return node;
  };
  const decryptDeep = async (data) => {
    const tokens = new Set();
    collectTokens(data, tokens);
    await Promise.all([...tokens].filter((t) => !cache.has(t)).map(decToken));
    return substitute(data);
  };

  // Chiffre une valeur texte d'un objet (copie) ; ignore les valeurs vides
  const encField = async (obj, field) => {
    if (!obj || typeof obj[field] !== 'string' || !obj[field]) return obj;
    return { ...obj, [field]: await encText(obj[field]) };
  };
  const encPlayers = (list) => Promise.all((list || []).map((p) => encField(p, 'name')));

  // 8. lecture de la clé : fragment (#k=...) puis, à défaut, localStorage
  const storageName = (scopeId) => `e2eKey_${scopeId}`;
  const initKeyFromUrl = async (scopeId) => {
    const frag = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const k = frag.get('k');
    try {
      if (k) {
        await setCryptoKey(k);
        try { localStorage.setItem(storageName(scopeId), k); } catch (e) {}
        return true;
      }
      const stored = localStorage.getItem(storageName(scopeId));
      if (stored) { await setCryptoKey(stored); return true; }
    } catch (e) { console.warn('Clé de chiffrement invalide', e); }
    return false;
  };
  const createKey = async (scopeId) => {
    const k = generateKeyString();
    await setCryptoKey(k);
    try { localStorage.setItem(storageName(scopeId), k); } catch (e) {}
    return k;
  };
  // Ajoute le fragment #k=<clé> à une URL (objet URL ou chaîne)
  const withKey = (url) => {
    const u = new URL(url, window.location.href);
    if (keyString) u.hash = `k=${keyString}`;
    return u.toString();
  };

  window.E2E = {
    PLACEHOLDER, toB64u, fromB64u, generateKeyString, setCryptoKey, encText, decToken,
    decryptDeep, encField, encPlayers, initKeyFromUrl, createKey, withKey,
    hasKey: () => !!cryptoKey,
    getKeyString: () => keyString,
  };
})();
