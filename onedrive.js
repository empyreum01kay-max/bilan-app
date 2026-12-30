// Anmeldung bei Microsoft und Zugriff auf OneDrive über Microsoft Graph.
class NeedLogin extends Error {}
class GraphError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

const Auth = {
  scopes: ['User.Read', 'Files.ReadWrite'],
  async init() {
    this.app = new msal.PublicClientApplication({
      auth: { clientId: CONFIG.clientId, authority: 'https://login.microsoftonline.com/' + CONFIG.tenantId, redirectUri: new URL('./', location.href).href.split(/[?#]/)[0] },
      cache: { cacheLocation: 'localStorage' }
    });
    await this.app.initialize();
    const r = await this.app.handleRedirectPromise();
    if (r && r.account) this.app.setActiveAccount(r.account);
    this.account = this.app.getActiveAccount() || this.app.getAllAccounts()[0] || null;
    return this.account;
  },
  login() {
    const hint = this.account && this.account.username;
    return this.app.loginRedirect({ scopes: this.scopes, ...(hint ? { loginHint: hint } : { prompt: 'select_account' }) });
  },
  logout() { return this.app.logoutRedirect({ account: this.account }); },
  async token(forceRefresh = false) {
    if (!this.account) throw new NeedLogin('Bitte anmelden');
    try {
      const r = await this.app.acquireTokenSilent({ scopes: this.scopes, account: this.account, forceRefresh, cacheLookupPolicy: forceRefresh ? msal.CacheLookupPolicy.RefreshToken : msal.CacheLookupPolicy.AccessTokenAndRefreshToken });
      return r.accessToken;
    } catch (e) {
      if (!navigator.onLine || /network|no_network|post_request_failed/.test(e.errorCode || '')) throw new GraphError(0, 'Keine Verbindung');
      throw new NeedLogin('Bitte neu anmelden');
    }
  }
};

const Drive = {
  base: 'https://graph.microsoft.com/v1.0',
  settings: '/me/drive/items/root:/Bilan-App/kacheln.json:',

  async call(path, { method = 'GET', body, headers = {}, type = 'application/json' } = {}) {
    let renewed = false;
    for (let attempt = 0; ; attempt++) {
      const token = await Auth.token(renewed);
      let r;
      try {
        r = await fetch(path.startsWith('https://graph.microsoft.com/') ? path : this.base + path, { method, body, cache: 'no-store', headers: { Authorization: 'Bearer ' + token, ...(body !== undefined ? { 'Content-Type': type } : {}), ...headers } });
      } catch { throw new GraphError(0, 'Keine Verbindung zu OneDrive'); }
      if (r.status === 401) { if (renewed) throw new NeedLogin('Bitte neu anmelden'); renewed = true; continue; }
      if ((r.status === 429 || r.status === 503) && attempt < 3) { await new Promise(ok => setTimeout(ok, Math.min(20, +r.headers.get('Retry-After') || 2 ** attempt) * 1000)); continue; }
      if (r.status === 204) return null;
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new GraphError(r.status, (data && data.error && data.error.message) || 'OneDrive-Fehler ' + r.status);
      return data;
    }
  },

  async children(id) {
    const out = [];
    let next = `/me/drive/items/${id}/children?$top=200&$select=id,name,size,webUrl,folder,file`;
    while (next) { const p = await this.call(next); out.push(...p.value); next = p['@odata.nextLink']; }
    return out;
  },

  // Legt einen Ordner an. Gibt es ihn schon, wird der vorhandene verwendet.
  async folder(parent, name) {
    try {
      return await this.call(`/me/drive/items/${parent}/children`, { method: 'POST', body: JSON.stringify({ name, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }) });
    } catch (e) {
      if (e.status !== 409) throw e;
      const it = await this.call(`/me/drive/items/${parent}:/${encodeURIComponent(name)}`);
      if (!it.folder) throw new GraphError(409, `„${name}“ ist eine Datei und kein Ordner`);
      return it;
    }
  },
  async path(path, seen = new Map()) {
    let id = 'root', at = '';
    for (const part of path.split('/')) {
      const parent = id; at += '/' + part;
      if (!seen.has(at)) seen.set(at, this.folder(parent, part).then(f => f.id));
      id = await seen.get(at);
    }
    return id;
  },

  // Upload-Sitzung mit "rename": Eine vorhandene Datei wird nie überschrieben.
  async upload(folderId, name, buffer, progress = () => {}) {
    const s = await this.call(`/me/drive/items/${folderId}:/${encodeURIComponent(name)}:/createUploadSession`, { method: 'POST', body: JSON.stringify({ item: { '@microsoft.graph.conflictBehavior': 'rename', name } }) });
    const size = buffer.byteLength, step = 16 * 327680;
    for (let from = 0; from < size; from += step) {
      const to = Math.min(from + step, size);
      let r;
      try { r = await fetch(s.uploadUrl, { method: 'PUT', headers: { 'Content-Range': `bytes ${from}-${to - 1}/${size}` }, body: buffer.slice(from, to) }); }
      catch { throw new GraphError(0, 'Verbindung beim Hochladen unterbrochen'); }
      if (!r.ok) throw new GraphError(r.status, 'Hochladen fehlgeschlagen (' + r.status + ')');
      progress(to / size);
      if (to === size) return r.json();
    }
  },
  remove(id) { return this.call('/me/drive/items/' + id, { method: 'DELETE' }); },

  async load() {
    let meta;
    try { meta = await this.call(this.settings.slice(0, -1)); } catch (e) { if (e.status === 404) return null; throw e; }
    let r;
    try { r = await fetch(meta['@microsoft.graph.downloadUrl'], { cache: 'no-store' }); } catch { throw new GraphError(0, 'Keine Verbindung zu OneDrive'); }
    if (!r.ok) throw new GraphError(r.status, 'Einstellungen nicht lesbar');
    let data;
    try { data = await r.json(); } catch { throw new GraphError(422, 'Die Datei Bilan-App/kacheln.json in OneDrive ist beschädigt'); }
    return { data, etag: meta.eTag };
  },
  save(data, etag) {
    return this.call(this.settings + '/content', { method: 'PUT', body: JSON.stringify(data, null, 1), headers: etag ? { 'If-Match': etag } : {} });
  }
};
