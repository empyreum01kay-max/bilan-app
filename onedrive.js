// Anmeldung bei Microsoft und Zugriff auf OneDrive über Microsoft Graph.
class NeedLogin extends Error {}
class GraphError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

// iOS kann bei Apps vom Home-Bildschirm den sessionStorage verlieren, während die Microsoft-Seite offen ist.
// MSAL findet dann seine Anfrage nicht wieder und verwirft die Antwort ohne Fehler. Deshalb wird die laufende
// Anfrage kurz im localStorage gesichert und bei der Rückkehr wiederhergestellt.
const Pending = {
  key: 'bilan.login', maxAge: 15 * 60000,
  save() {
    const data = {};
    for (const k of Object.keys(sessionStorage)) if (k.startsWith('msal.')) data[k] = sessionStorage.getItem(k);
    try { localStorage.setItem(this.key, JSON.stringify({ at: Date.now(), data })); } catch {}
  },
  take() {
    let p = null;
    try { p = JSON.parse(localStorage.getItem(this.key)); localStorage.removeItem(this.key); } catch {}
    return p && Date.now() - p.at < this.maxAge ? p : null;
  }
};

const Auth = {
  scopes: ['User.Read', 'Files.ReadWrite'],
  mail: ['Mail.Send'], // wird erst beim ersten Versand verlangt
  directMail: null,
  mailProblem: '',
  claims: '', // zusätzliche Forderung von Microsoft, z. B. nach geänderten Sicherheitsangaben
  direct: null, // Token aus der letzten Anmeldung, falls der Zwischenspeicher von MSAL nicht lesbar ist
  problem: '',
  async init() {
    const answered = /[#&](code|error)=/.test(location.hash), pending = Pending.take();
    const lost = answered && !Object.keys(sessionStorage).some(k => k.endsWith('interaction.status'));
    if (lost && pending) for (const [k, v] of Object.entries(pending.data)) sessionStorage.setItem(k, v);
    this.app = new msal.PublicClientApplication({
      auth: { clientId: CONFIG.clientId, authority: 'https://login.microsoftonline.com/' + CONFIG.tenantId, redirectUri: new URL('./', location.href).href.split(/[?#]/)[0], onRedirectNavigate: () => { Pending.save(); } },
      cache: { cacheLocation: 'localStorage' }
    });
    await this.app.initialize();
    let r = null;
    try { r = await this.app.handleRedirectPromise(); }
    catch (e) {
      // Nur die Erlaubnis für den Mailversand wurde abgelehnt: Die App bleibt angemeldet.
      if (!localStorage.getItem('bilan.envoi') || !this.app.getAllAccounts().length) throw e;
      this.mailProblem = `${e.errorCode || ''} ${e.errorMessage || e.message || ''}`.trim().slice(0, 200);
    }
    if (r && r.account) { this.app.setActiveAccount(r.account); this.direct = { token: r.accessToken, until: +r.expiresOn - 60000 }; if ((r.scopes || []).some(s => /(^|\/)mail\.send$/i.test(s))) this.directMail = this.direct; }
    this.account = (r && r.account) || this.app.getActiveAccount() || this.app.getAllAccounts()[0] || null;
    if (this.account) { try { localStorage.setItem('bilan.user', this.account.username); } catch {} }
    else if (answered) this.problem = 'Microsoft hat geantwortet, aber die Anmeldung konnte nicht übernommen werden (Code A1).';
    else if (pending) this.problem = 'Die Anmeldung wurde unterbrochen, bevor Microsoft geantwortet hat (Code A2). Bitte versuche es noch einmal und bleibe dabei möglichst in dieser App.';
    return this.account;
  },
  // other = true: Kontoauswahl von Microsoft zeigen, statt das letzte Konto wieder zu nehmen.
  login(other = false) {
    const claims = this.claims ? { claims: this.claims } : {};
    if (other) { this.forget(); return this.app.loginRedirect({ scopes: this.scopes, prompt: 'select_account' }); }
    let hint = this.account && this.account.username;
    try { hint ||= localStorage.getItem('bilan.user'); } catch {}
    return this.app.loginRedirect({ scopes: this.scopes, ...claims, ...(hint ? { loginHint: hint } : {}) });
  },
  allowMail() { return this.app.loginRedirect({ scopes: [...this.scopes, ...this.mail], ...(this.account ? { loginHint: this.account.username } : {}) }); },
  forget() { this.direct = this.directMail = null; this.claims = ''; try { for (const k of ['user', 'mail', 'envoi', 'login']) localStorage.removeItem('bilan.' + k); } catch {} this.app.setActiveAccount(null); },
  logout() { this.forget(); return this.app.logoutRedirect({ account: this.account }); },
  async token(forceRefresh = false, mail = false) {
    if (!this.account) throw new NeedLogin('Bitte anmelden');
    const direct = mail ? this.directMail : this.direct;
    if (!forceRefresh && direct && Date.now() < direct.until) return direct.token;
    try {
      const r = await this.app.acquireTokenSilent({ scopes: mail ? this.mail : this.scopes, account: this.account, forceRefresh, cacheLookupPolicy: forceRefresh ? msal.CacheLookupPolicy.RefreshToken : msal.CacheLookupPolicy.AccessTokenAndRefreshToken });
      return r.accessToken;
    } catch (e) {
      if (!navigator.onLine || /network|no_network|post_request_failed/.test(e.errorCode || '')) throw new GraphError(0, 'Keine Verbindung');
      throw new NeedLogin(`Bitte neu anmelden (${e.errorCode || e.name || 'unbekannt'})`);
    }
  }
};

const Drive = {
  base: 'https://graph.microsoft.com/v1.0',
  settings: '/me/drive/items/root:/Bilan/kacheln.json:',
  former: '/me/drive/items/root:/Bilan-App/kacheln.json:', // Ort bis Version 4

  async call(path, { method = 'GET', body, headers = {}, type = 'application/json', mail = false } = {}) {
    let renewed = false;
    for (let attempt = 0; ; attempt++) {
      const token = await Auth.token(renewed, mail);
      let r;
      try {
        r = await fetch(path.startsWith('https://graph.microsoft.com/') ? path : this.base + path, { method, body, cache: 'no-store', headers: { Authorization: 'Bearer ' + token, ...(body !== undefined ? { 'Content-Type': type } : {}), ...headers } });
      } catch { throw new GraphError(0, 'Keine Verbindung zu OneDrive'); }
      if (r.status === 401) { if (renewed) throw await this.refused(r, token); renewed = true; continue; }
      if ((r.status === 429 || r.status === 503) && attempt < 3) { await new Promise(ok => setTimeout(ok, Math.min(20, +r.headers.get('Retry-After') || 2 ** attempt) * 1000)); continue; }
      if (r.status === 204) return null;
      const data = await r.json().catch(() => null);
      if (!r.ok) throw new GraphError(r.status, { 404: 'Die Datei oder der Ordner ist in OneDrive nicht mehr da', 423: 'Die Datei ist gerade in Benutzung. Schließe sie und versuche es erneut' }[r.status] || (data && data.error && data.error.message) || 'OneDrive-Fehler ' + r.status);
      return data;
    }
  },

  // Zwei Ablehnungen hintereinander: herausfinden, ob das Konto oder nur OneDrive das Problem ist.
  async refused(r, token) {
    const head = r.headers.get('WWW-Authenticate') || '', claims = /claims="([^"]+)"/.exec(head), body = await r.json().catch(() => null), err = (body && body.error) || {};
    if (claims) { try { Auth.claims = atob(claims[1]); } catch {} }
    let me = 0;
    try { me = (await fetch(this.base + '/me?$select=id', { cache: 'no-store', headers: { Authorization: 'Bearer ' + token } })).status; } catch {}
    const who = (Auth.account && Auth.account.username) || 'unbekannt', id = (err.innerError && err.innerError['request-id']) || '';
    let facts = 'Token nicht lesbar';
    try { const c = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))); facts = `Token für ${c.aud}, Rechte ${c.scp}, Alter ${Math.round(Date.now() / 1000 - c.iat)} s`; } catch {}
    const detail = `[401 ${err.code || 'ohne Code'}${err.message ? ': ' + String(err.message).slice(0, 160) : ''}; Profil ${me}; ${facts}${claims ? '; Zusatzprüfung verlangt' : ''}${id ? '; ' + id : ''}]`;
    const text = claims ? 'Microsoft verlangt eine erneute Bestätigung. Bitte melde dich noch einmal an.' : me === 200 ? 'Die Anmeldung ist gültig, aber OneDrive lehnt dieses Konto ab. Vermutlich hat es kein OneDrive. Bitte mit dem Konto anmelden, in dessen OneDrive die Dokumente liegen.' : 'Microsoft hat die Anmeldung abgelehnt.';
    return new NeedLogin(`${text} Angemeldet als ${who}. ${detail}`);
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
    const size = buffer.byteLength ?? buffer.size, step = 16 * 327680;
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
  // Verschiebt Datei oder Ordner. Die Kennung bleibt gleich, bei Namensgleichheit meldet OneDrive 409.
  move(id, parent) { return this.call('/me/drive/items/' + id, { method: 'PATCH', body: JSON.stringify({ parentReference: { id: parent } }) }); },
  rename(id, name) { return this.call('/me/drive/items/' + id, { method: 'PATCH', body: JSON.stringify({ name }) }); },
  remove(id) { return this.call('/me/drive/items/' + id, { method: 'DELETE' }); },

  // Alle Dateien eines Ordners samt Unterordnern. seen merkt sich, welcher Ordner unter welchem Pfad besucht wurde.
  async walk(id, path = '', seen = new Map()) {
    const out = []; seen.set(id, path);
    for (const x of await this.children(id)) {
      if (x.folder) out.push(...await this.walk(x.id, path + x.name + '/', seen)); else if (x.name !== 'kacheln.json') out.push({ id: x.id, path: path + x.name, size: x.size || 0 });
    }
    return out;
  },
  async bytes(id) {
    for (let i = 0; ; i++) {
      const meta = await this.call('/me/drive/items/' + id);
      try { const r = await fetch(meta['@microsoft.graph.downloadUrl'], { cache: 'no-store' }); if (r.ok) return await r.arrayBuffer(); if (i) throw new GraphError(r.status, `„${meta.name}“ konnte nicht gelesen werden (${r.status})`); }
      catch (e) { if (e instanceof GraphError) throw e; if (i) throw new GraphError(0, 'Verbindung beim Herunterladen unterbrochen'); }
    }
  },
  // Link nur zum Lesen, ohne Microsoft-Konto, mit Ablaufzeit. Bestätigt OneDrive die Ablaufzeit nicht, gilt das als Fehler.
  async share(id, hours) {
    const until = new Date(Date.now() + hours * 36e5).toISOString().replace(/\.\d+Z$/, 'Z'), at = `/me/drive/items/${id}`;
    let p, end;
    try {
      p = await this.call(at + '/createLink', { method: 'POST', body: JSON.stringify({ type: 'view', scope: 'anonymous', expirationDateTime: until }) });
      end = p.expirationDateTime || (await this.call(`${at}/permissions/${p.id}`)).expirationDateTime;
    } catch (e) {
      if (!(e instanceof GraphError) || !e.status) throw e;
      throw new GraphError(1, `Dein Microsoft 365 erlaubt diesen Download-Link für Empfänger außerhalb nicht. Es wurde nichts gesendet. [${e.status}: ${e.message}]`);
    }
    if (p.link.scope !== 'anonymous') throw new GraphError(1, 'Dein Microsoft 365 erlaubt nur Links für das eigene Unternehmen. Es wurde nichts gesendet.');
    if (!end || Math.abs(new Date(end) - new Date(until)) > 36e5) throw new GraphError(1, `OneDrive hat den Ablauf nach ${hours} Stunden nicht übernommen. Es wurde nichts gesendet. [${end || 'ohne Ablauf'}]`);
    return { url: p.link.webUrl, until: new Date(end) };
  },
  send(message) { return this.call('/me/sendMail', { method: 'POST', body: JSON.stringify({ message }), mail: true }); },

  async read(at) {
    let meta;
    try { meta = await this.call(at.slice(0, -1)); } catch (e) { if (e.status === 404) return null; throw e; }
    let r;
    try { r = await fetch(meta['@microsoft.graph.downloadUrl'], { cache: 'no-store' }); } catch { throw new GraphError(0, 'Keine Verbindung zu OneDrive'); }
    if (!r.ok) throw new GraphError(r.status, 'Einstellungen nicht lesbar');
    let data;
    try { data = await r.json(); } catch { throw new GraphError(422, 'Die Datei kacheln.json in OneDrive ist beschädigt'); }
    return { data, etag: meta.eTag };
  },
  // Fehlt die Datei am neuen Ort, wird sie einmalig vom alten Ort kopiert. Die alte Datei bleibt unverändert.
  async load() {
    const now = await this.read(this.settings);
    if (now) return now;
    const old = await this.read(this.former);
    if (!old) return null;
    await this.create(old.data);
    return this.read(this.settings);
  },
  // Legt die Datei nur an, wenn es sie noch nicht gibt.
  async create(data) {
    try { await this.call(this.settings + '/content?@microsoft.graph.conflictBehavior=fail', { method: 'PUT', body: JSON.stringify(data, null, 1) }); }
    catch (e) { if (e.status !== 409) throw e; }
  },
  save(data, etag) {
    return this.call(this.settings + '/content', { method: 'PUT', body: JSON.stringify(data, null, 1), headers: etag ? { 'If-Match': etag } : {} });
  }
};
