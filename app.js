const NAMES={'shield-check':'Sozialversicherung','landmark':'Bank','percent':'Mehrwertsteuer','users':'Personal','receipt-euro':'Rechnung','send':'Versand','scale':'Steuern','umbrella':'Versicherung','house':'Miete','car':'Fahrzeug','credit-card':'Kreditkarte','building-2':'Firma','file-text':'Dokument','folder':'Ordner','phone':'Telefon','zap':'Strom','fuel':'Tanken','plane':'Reise','coins':'Bargeld','piggy-bank':'Sparen','scroll-text':'Vertrag','briefcase':'Beratung','wrench':'Reparatur','laptop':'Informatik','truck':'Lieferung','package':'Material','calculator':'Buchhaltung'};
const UI={back:'chevron-left',down:'chevron-down',x:'x',plus:'plus',edit:'pencil',check:'check',scan:'scan-line',bin:'trash-2',up:'image-up',cal:'calendar-plus',right:'chevron-right'};

// Vorschläge für die Einrichtung: Name, Symbol, Menge (0 = ohne Menge)
const SUGGEST = [['CCSS','shield-check',12],['Kontoauszüge','landmark',12],['TVA-Erklärungen','percent',4],['Lohnabrechnungen','users',12],['Eingangsrechnungen','receipt-euro',0],['Ausgangsrechnungen','send',0],['Steuervorauszahlungen','scale',4],['Versicherungen','umbrella',0],['Miete','house',12],['Fahrzeuge','car',0],['Kreditkarte','credit-card',12]];
const VERSION = '10';
const app = document.getElementById('app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const svg = (n, c = '') => `<svg class="${c}" viewBox="0 0 24 24" aria-hidden="true">${Object.hasOwn(ICONS, n) ? ICONS[n] : ICONS.folder}</svg>`;
const u = n => svg(UI[n]);
const newId = () => crypto.randomUUID();
const clean = s => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^~+|\.+$/g, '').trim();
const soft = n => esc(n).replace(/_/g, '_<wbr>').replace(/([^_<>]{1,24})$/, '<span class="ext">$1</span>'); // lange Dateinamen sinnvoll umbrechen
const slug = s => clean(s).replace(/ /g, '_') || 'Dokument';
const crumb = p => 'OneDrive' + (p ? ' › ' + esc(p).replaceAll('/', ' › ') : '');

const store = { get(k) { try { return JSON.parse(localStorage.getItem('bilan.' + k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem('bilan.' + k, JSON.stringify(v)); } catch {} } };

// Zustand: C = Kacheln (liegt in OneDrive), F = Dateien je Kachel, V = was gerade zu sehen ist
let C = null, etag = null, F = {}, year = 0;
let V = { screen: 'start', tile: null, sheet: null, group: null, filter: 'alle', find: '', list: store.get('list') === true, d: {}, busy: '', error: '', login: false };
let P = { photo: null, quad: null, found: false, white: true, pages: [] }; // laufender Scan
let O = []; // Dokumente, die nur auf diesem iPhone liegen: { key, year, tile, folder, path, source, name, data, err }
const waiting = id => O.filter(o => o.tile === id);
const size = n => n > 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' MB' : Math.max(1, Math.round(n / 1000)) + ' KB';
let W = {}; // Webadresse des Ordners je Kachel
let toast = null, timer = 0;

// Was die Startseite gerade zeigt. In derselben Reihenfolge blättert man in der geöffneten Kachel weiter.
const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const shown = () => tiles().filter(t => (V.filter === 'alle' || (V.filter === 'offen') !== isDone(t)) && plain(t.name).includes(plain(V.find.trim())));
const around = () => { const l = shown().some(t => t.id === V.tile) ? shown() : tiles(), i = l.findIndex(t => t.id === V.tile); return { l, i, prev: l[i - 1], next: l[i + 1] }; };
// Hauptkacheln (C.groups) gelten für alle Jahre. Eine Kachel gehört über t.g dazu. V.group: null = Übersicht, '' = nicht zugeordnet.
const groups = () => (C && C.groups) || [];
const groupOf = id => groups().find(g => g.id === id);
const gid = t => groupOf(t.g) ? t.g : '';
const gpath = (g, y = year) => `${C.base}/${y}/${g.dir}`;
// Eine Kachel, deren Ordner selbst zur Hauptkachel geworden ist, geht in dieser auf.
const every = (y = year) => ((C && C.years[y]) || []).filter(t => gid(t) || !groups().some(g => gpath(g, y) === t.path));
const inGroup = id => every().filter(t => gid(t) === id);
const tiles = () => inGroup(V.group || '');
const looseId = (g, y = year) => `g${g.id}:${y}`; // lose Dateien je Jahr getrennt
const loose = g => files({ id: looseId(g) });
const atTop = () => V.screen === 'home' && !V.tile && V.group === null && groups().length > 0;
const cur = () => every().find(t => t.id === V.tile);
const files = t => Array.isArray(F[t.id]) ? F[t.id] : [];
const missing = t => F[t.id] === 'missing';
const isDone = t => !missing(t) && (t.need ? files(t).length >= t.need : !!t.closed);
const pic = t => t.img ? `<img class="pic" src="${esc(t.img)}" alt="">` : svg(t.icon, 'big');
const count = t => missing(t) ? '<small>Ordner fehlt</small>' : !F[t.id] ? '…' : t.need ? `${files(t).length}/${t.need}` : files(t).length ? `${files(t).length} <small>${files(t).length === 1 ? 'Datei' : 'Dateien'}</small>` : '';

// Ein Scan bleibt auf dem Gerät gesichert, bis er in OneDrive liegt (z. B. bei neuer Anmeldung oder Funkloch).
const stash = {
  db: null,
  async tx(mode, fn) {
    this.db ??= await new Promise((ok, no) => { const r = indexedDB.open('bilan', 1); r.onupgradeneeded = () => r.result.createObjectStore('scan'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    return new Promise((ok, no) => { const t = this.db.transaction('scan', mode), q = fn(t.objectStore('scan')); t.oncomplete = () => ok(q.result); t.onerror = t.onabort = () => no(t.error); });
  },
  async set(v, k = 'offen') { try { await this.tx('readwrite', s => s.put(v, k)); return true; } catch { return false; } },
  async get(k = 'offen') { try { return await this.tx('readonly', s => s.get(k)); } catch { return null; } },
  async clear(k = 'offen') { try { await this.tx('readwrite', s => s.delete(k)); } catch {} }
};

/* ---------- Ansichten ---------- */
const outbox = () => O.length && !V.login ? `<div class="warn local" role="status"><span>${V.busy === SENDING ? 'Wird nach OneDrive hochgeladen …' : `${O.length === 1 ? '1 Dokument liegt' : `${O.length} Dokumente liegen`} nur auf diesem iPhone.`}</span><button data-a="send">${V.busy === SENDING ? '' : 'Jetzt hochladen'}</button></div>` : '';
const SENDING = 'Wird hochgeladen …';
const warn = () => V.login ? `<div class="warn" role="alert"><span>${esc(V.why || 'Die Anmeldung ist abgelaufen.')}</span><button data-a="login">Anmelden</button><button data-a="other">Anderes Konto</button></div>` : V.error ? `<div class="warn" role="alert"><span>${esc(V.error)}</span><button data-a="refresh">Erneut</button></div>` : '';
const foot = () => `<p class="note">${esc(Auth.account && Auth.account.username)}<br><button data-a="refresh" style="text-decoration:underline;min-height:44px;padding:0 8px">Aktualisieren</button><button data-a="logout" style="text-decoration:underline;min-height:44px;padding:0 8px">Abmelden</button><br>Version ${VERSION}</p>`;
const screens = {
  start: () => `<div class="view center" id="v-start"><p class="sum" style="text-align:center">${V.error ? '' : 'Wird geladen …'}</p>${warn()}</div>`,
  config: () => `<div class="view center" id="v-config"><h1>Fast fertig</h1><p>In der Datei config.js fehlen noch die Anwendungs-ID und die Verzeichnis-ID aus der Microsoft-Registrierung.</p></div>`,
  login: () => `<div class="view center" id="v-login"><h1>Bilan-Dokumente</h1><p>Melde dich mit dem Microsoft-Konto an, in dessen OneDrive die Dokumente liegen. Wähle „Angemeldet bleiben“.</p>${V.error ? `<div class="warn" role="alert"><span>${esc(V.error)}</span></div>` : ''}<button class="btn" data-a="login">Mit Microsoft anmelden</button><button class="btn two" style="margin:0" data-a="other">Anderes Konto verwenden</button><p class="hint">Version ${VERSION}</p></div>`,
  setup: () => `<div class="view ${V.busy ? 'busy' : ''}" id="v-setup"><h1 style="font-size:30px;margin:10px 0 6px">Einrichten</h1>${warn()}
   <label class="f">Hauptordner in OneDrive</label><button class="row" data-a="pickbase">${svg('folder')}<span>${crumb(V.d.base)}</span>${u('right')}</button>
   <label class="f" for="sy">Erstes Jahr</label><input class="in" id="sy" data-k="year" inputmode="numeric" maxlength="4" value="${esc(V.d.year)}">
   <label class="f">Kacheln zum Start</label>${SUGGEST.map((s, i) => `<button class="sw" role="switch" aria-checked="${V.d.on[i]}" data-a="suggest" data-v="${i}">${svg(s[1])}<span style="flex:1">${s[0]}${s[2] ? ` <small style="color:var(--soft)">${s[2]}×</small>` : ''}</span><i></i></button>`).join('')}
   <p class="hint">Alles lässt sich später ändern. Für jede Kachel wird ein Ordner angelegt, vorhandene Ordner werden weiterverwendet.</p>
   <button class="btn" style="margin-top:16px" data-a="setup">${V.busy ? esc(V.busy) : 'Einrichten'}</button></div>`,
  roots() {
    const all = every(), ok = all.filter(isDone).length, rest = inGroup('');
    return `<div class="view" id="v-roots"><div class="top"><button class="year" data-a="years" aria-label="Jahr wählen, aktuell ${year}">${year}${u('down')}</button><button class="ib" data-a="newgroup" aria-label="Hauptkachel hinzufügen">${u('plus')}</button></div>
   <p class="sum">${ok} von ${all.length} Kacheln abgeschlossen</p>${warn()}${outbox()}
   ${groups().map(g => { const l = inGroup(g.id), n = l.filter(isDone).length, done = l.length > 0 && n === l.length, w = l.reduce((a, t) => a + waiting(t.id).length, 0), free = loose(g).length;
      return `<button class="root ${done ? 'done' : ''}" data-a="group" data-v="${esc(g.id)}">${pic(g)}<span><b>${esc(g.name)}</b><small>${l.length ? `${n} von ${l.length} fertig` : 'Noch keine Kacheln'}${free ? ` · ${free} ${free === 1 ? 'Datei' : 'Dateien'} einzusortieren` : ''}${w ? ` · ${w} nur auf iPhone` : ''}</small>${l.length ? `<i class="bar"><i style="width:${Math.round(n / l.length * 100)}%"></i></i>` : ''}</span>${u(done ? 'check' : 'right')}</button>`; }).join('')}
   <button class="post" data-a="envoi"><i>${svg('send')}</i><span><b>Unterlagen übermitteln</b><small>Hauptkachel als ZIP per E-Mail</small></span>${u('right')}</button>
   ${rest.length ? `<h3>Noch nicht zugeordnet</h3><button class="row" data-a="group" data-v="">${svg('folder')}<span>${rest.length} ${rest.length === 1 ? 'Kachel' : 'Kacheln'}<small>${esc(rest.map(t => t.name).join(', '))}</small></span>${u('right')}</button><button class="btn two" data-a="assign">Einer Hauptkachel zuordnen</button>` : ''}
   ${foot()}</div>`;
  },
  home() {
    const g = groupOf(V.group), sub = groups().length > 0, free = g ? loose(g) : [];
    const all = tiles(), ok = all.filter(isDone).length, list = shown();
    const mark = t => waiting(t.id).length ? `<em class="wait">${waiting(t.id).length} nur auf iPhone</em>` : '', say = t => `aria-label="${esc(t.name)}, ${isDone(t) ? 'abgeschlossen' : 'offen'}${t.need ? `, ${files(t).length} von ${t.need}` : ''}"`;
    return `<div class="view" id="v-home">${sub ? `<div class="top"><button class="ib" data-a="up1" aria-label="Zurück zu ${year}">${u('back')}</button><span>${year}</span>${g ? `<button class="ib" data-a="editgroup" aria-label="Hauptkachel bearbeiten">${u('edit')}</button>` : '<span style="width:44px"></span>'}</div><h1 class="gname">${g ? pic(g) : ''}<span>${g ? esc(g.name) : 'Noch nicht zugeordnet'}</span></h1>`
     : `<div class="top"><button class="year" data-a="years" aria-label="Jahr wählen, aktuell ${year}">${year}${u('down')}</button><button class="ib" data-a="new" aria-label="Kachel hinzufügen">${u('plus')}</button></div>`}
   <p class="sum">${all.length ? `${ok} von ${all.length} abgeschlossen` : 'Noch keine Kacheln'}</p>${sub && !g && all.length ? '<button class="btn two" style="margin:0 0 14px" data-a="assign">Einer Hauptkachel zuordnen</button>' : ''}${warn()}${outbox()}
   ${all.length < 2 ? '' : `<div class="tools"><label class="find">${svg('search')}<input id="find" type="search" value="${esc(V.find)}" placeholder="Kachel suchen" aria-label="Kachel suchen" autocomplete="off" enterkeyhint="search"></label><button class="ib" data-a="view" aria-label="${V.list ? 'Als Kacheln zeigen' : 'Als Liste zeigen'}">${svg(V.list ? 'layout-grid' : 'list')}</button><button class="ib" data-a="order" aria-label="Reihenfolge ändern" ${all.length > 1 ? '' : 'disabled'}>${svg('arrow-up-down')}</button></div>
   <div class="seg">${[['alle', 'Alle', all.length], ['offen', 'Offen', all.length - ok], ['fertig', 'Fertig', ok]].map(([k, n, m]) => `<button data-a="filter" data-v="${k}" aria-pressed="${V.filter === k}">${n} ${m}</button>`).join('')}</div>`}
   ${list.length || (!V.find.trim() && V.filter === 'alle') ? '' : `<p class="hint" style="margin:18px 2px">${V.find.trim() ? `Keine Kachel passt zu „${esc(V.find.trim())}“.` : V.filter === 'offen' ? 'Alles abgeschlossen.' : 'Noch keine Kachel abgeschlossen.'}</p>`}
   ${V.list ? `<div class="lines">${list.map(t => `<button class="line ${isDone(t) ? 'done' : ''}" data-a="open" data-v="${esc(t.id)}" ${say(t)}>${pic(t)}<span lang="de">${esc(t.name)}${mark(t)}</span><span class="num">${count(t) || (isDone(t) ? '' : '–')}</span>${u(isDone(t) ? 'check' : 'right')}</button>`).join('')}</div><button class="btn two" data-a="new">${u('plus')}Kachel hinzufügen</button>`
    : `<div class="grid">${list.map(t => `<button class="tile ${isDone(t) ? 'done' : ''}" data-a="open" data-v="${esc(t.id)}" ${say(t)}><span>${pic(t)}${isDone(t) ? u('check') : ''}</span><span><b lang="de">${esc(t.name)}</b><span class="num" style="display:block;margin-top:7px;min-height:21px">${count(t)}</span></span>${mark(t)}</button>`).join('')}
   ${V.find.trim() ? '' : `<button class="tile add" data-a="new">${u('plus')}<b>Kachel hinzufügen</b></button>`}</div>`}
   ${g ? `<button class="post" data-a="envoi" data-v="${esc(g.id)}"><i>${svg('send')}</i><span><b>Unterlagen übermitteln</b><small>${esc(g.name)} als ZIP per E-Mail</small></span>${u('right')}</button>` : ''}
   ${free.length ? `<h3>Direkt im Ordner (${free.length})</h3><p class="hint" style="margin-top:0">${all.length ? 'Diese Dateien liegen noch in keiner Kachel. Tippe auf den Stift, um sie einzusortieren oder umzubenennen.' : 'Lege zuerst Kacheln an, dann kannst du diese Dateien einsortieren.'}</p>${free.map(f => `<div class="row">${svg('file-text')}<a href="${/^https:/.test(f.url) ? esc(f.url) : '#'}" target="_blank" rel="noopener">${soft(f.name)}</a><button class="ib" data-a="file" data-v="${esc(f.id)}" aria-label="${esc(f.name)} bearbeiten">${u('edit')}</button></div>`).join('')}` : ''}
   ${foot()}</div>`;
  },
  detail() {
    const t = cur(), fs = files(t), { l, i, prev, next } = around();
    return `<div class="view" id="v-detail"><div class="top"><button class="ib" data-a="back" aria-label="Zurück zu ${year}">${u('back')}</button><span>${year}${groupOf(t.g) ? ' · ' + esc(groupOf(t.g).name) : ''}</span><button class="ib" data-a="edit" aria-label="Kachel bearbeiten">${u('edit')}</button></div>
   ${l.length > 1 ? `<nav class="turn" aria-label="Blättern"><button data-a="open" data-v="${esc(prev && prev.id)}" ${prev ? `aria-label="Vorherige Kachel: ${esc(prev.name)}"` : 'disabled aria-hidden="true"'}>${prev ? u('back') : ''}<span>${esc(prev && prev.name)}</span></button><em>${i + 1}/${l.length}</em><button data-a="open" data-v="${esc(next && next.id)}" ${next ? `aria-label="Nächste Kachel: ${esc(next.name)}"` : 'disabled aria-hidden="true"'}><span>${esc(next && next.name)}</span>${next ? u('right') : ''}</button></nav>` : ''}${V.login || V.error ? '<div style="height:10px"></div>' : ''}${warn()}
   <div class="head ${isDone(t) ? 'done' : ''}">${pic(t)}<h2>${esc(t.name)}</h2><span class="num">${t.need || missing(t) ? count(t) : isDone(t) ? svg('check', 'big') : ''}</span></div>
   ${t.need && t.need <= 36 ? `<div class="slots" aria-hidden="true">${Array.from({ length: t.need }, (_, i) => `<i class="${i < fs.length ? 'on' : ''}"></i>`).join('')}</div>` : ''}
   <div class="path">${svg('folder')}<span>${crumb(t.path)}${/^https:/.test(W[t.id] || '') ? `<br><a href="${esc(W[t.id])}" target="_blank" rel="noopener">Ordner in OneDrive öffnen</a>` : ''}</span></div>
   ${missing(t) ? `<p>Dieser Ordner wurde in OneDrive gelöscht. Lege ihn neu an oder wähle über den Stift einen anderen.</p><button class="btn" style="margin-top:14px" data-a="recreate">Ordner neu anlegen</button>` : `
   <button class="btn" data-a="pick" data-v="scan">${u('scan')}Dokument scannen</button>
   <p class="hint">Blatt flach auf einen dunklen Tisch legen. Alle vier Ecken müssen im Bild sein. Mehrere Seiten werden zu einem PDF.</p>
   <button class="btn two" data-a="pick" data-v="file">${u('up')}Foto oder Datei wählen</button>
   ${t.need ? '' : `<button class="sw" role="switch" aria-checked="${!!t.closed}" data-a="closed" style="border:0;margin-top:14px;font-weight:600">Kachel ist abgeschlossen<i></i></button>`}
   ${waiting(t.id).length ? `<h3>Nur auf diesem iPhone (${waiting(t.id).length})</h3>${waiting(t.id).map(o => `<div class="row">${svg('file-text')}<span>${esc(o.name)}<small class="bad">${esc(o.err || 'Noch nicht hochgeladen')}</small></span><button class="ib" data-a="asklocal" data-v="${esc(o.key)}" aria-label="${esc(o.name)} verwerfen">${u('bin')}</button></div>`).join('')}<button class="btn" style="margin-top:12px" data-a="send" data-v="${esc(t.id)}">${V.busy === SENDING ? SENDING : 'Jetzt nach OneDrive hochladen'}</button>` : ''}
   <h3>${!F[t.id] ? 'Wird geladen …' : fs.length ? `In OneDrive (${fs.length})` : 'Noch nichts in OneDrive'}</h3>
   ${fs.map(f => `<div class="row">${svg('file-text')}<a href="${/^https:/.test(f.url) ? esc(f.url) : '#'}" target="_blank" rel="noopener">${soft(f.name)}<small class="ok">${u('check')}In OneDrive${f.size ? ` · ${size(f.size)}` : ''}</small></a><button class="ib" data-a="file" data-v="${esc(f.id)}" aria-label="${esc(f.name)} bearbeiten">${u('edit')}</button></div>`).join('')}`}</div>`;
  }
};
const wrap = (title, body, back) => `<button class="shade" data-a="close" aria-label="Schließen" tabindex="-1"></button><section class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}"><div class="top">${back ? `<button class="ib" data-a="${back}" aria-label="Zurück">${u('back')}</button>` : ''}<h2 style="flex:1">${esc(title)}</h2><button class="ib" data-a="close" aria-label="Schließen">${u('x')}</button></div><div class="${V.busy ? 'busy' : ''}">${body}</div>${V.d.err ? `<p class="hint" role="alert" style="color:var(--red)">${esc(V.d.err)}</p>` : ''}${V.login ? '<button class="btn two" data-a="login">Neu anmelden</button>' : ''}</section>`;
const go = (label, a, more = '') => `<button class="btn" style="margin-top:18px" data-a="${a}" ${more}>${V.busy ? esc(V.busy) : label}</button>`;
const sheets = {
  years() {
    const ys = Object.keys(C.years).map(Number).sort((a, b) => b - a);
    return wrap('Jahr wählen', ys.map(y => `<button class="row ${y === year ? 'cur' : ''}" data-a="year" data-v="${y}"><span>${y}<small>${every(y).length} Kacheln</small></span>${y === year ? u('check') : ''}</button>`).join('') +
      [ys[0] + 1, ys[ys.length - 1] - 1].map(y => `<button class="btn two" data-a="addyear" data-v="${y}">${u('cal')}${y} anlegen</button>`).join('') + `<p class="hint">${V.busy ? esc(V.busy) : `Ein neues Jahr übernimmt die Kacheln von ${year} und legt neue Ordner an.`}</p>`);
  },
  edit() {
    const d = V.d;
    return wrap(d.id ? 'Kachel bearbeiten' : 'Neue Kachel', `
   <label class="f" for="name">Name</label><input class="in" id="name" data-k="name" maxlength="40" value="${esc(d.name)}" placeholder="z. B. Telefon" autocomplete="off">
   <label class="f">Symbol</label><div class="icons"><button data-a="pick" data-v="ownimg" aria-label="Eigenes Bild hochladen" ${d.img ? 'style="outline:3px solid var(--act)"' : ''}>${d.img ? `<img class="pic" src="${esc(d.img)}" alt="">` : u('up')}</button>
   ${Object.keys(NAMES).map(k => `<button data-a="icon" data-v="${k}" aria-label="${NAMES[k]}" aria-pressed="${!d.img && d.icon === k}">${svg(k)}</button>`).join('')}</div>
   <p class="hint">Das erste Feld lädt ein eigenes Bild hoch.</p>
   <button class="sw" role="switch" aria-checked="${!!d.hasNeed}" data-a="need">Menge vorgeben<i></i></button>
   ${d.hasNeed ? `<div class="step"><button class="ib" data-a="dec" aria-label="Weniger" style="font-size:24px;text-align:center">−</button><input class="in" id="need" data-k="need" inputmode="numeric" value="${esc(d.need)}" aria-label="Benötigte Menge"><button class="ib" data-a="inc" aria-label="Mehr">${u('plus')}</button><em>Dokumente nötig</em></div>` : `<p class="hint" style="margin-top:0">Ohne Menge schließt du die Kachel selbst ab.</p>`}
   ${groups().length ? `<label class="f">Hauptkachel</label><div class="chips">${[...groups(), { id: '', name: 'Keine' }].map(g => `<button data-a="ingroup" data-v="${esc(g.id)}" aria-pressed="${d.g === g.id}">${esc(g.name)}</button>`).join('')}</div>${d.id && d.g !== gid(cur()) ? '<p class="hint">Der Ordner wird beim Speichern mit allen Dateien verschoben.</p>' : ''}` : ''}
   <label class="f">OneDrive-Ordner</label><button class="row" data-a="folders">${svg('folder')}<span>${d.path ? crumb(d.path) : `Automatisch<small>${crumb(groupOf(d.g) ? gpath(groupOf(d.g)) : `${C.base}/${year}`)} › Name der Kachel</small>`}</span>${u('right')}</button>
   ${go(d.id ? 'Speichern' : 'Kachel anlegen', 'savetile')}${d.id ? `<button class="btn bad" data-a="askdel">${u('bin')}Kachel löschen</button>` : ''}`);
  },
  folders() {
    const f = V.d.pick, at = f.at.map(x => x.name).join('/');
    return wrap('Ordner wählen', `<p class="hint" style="margin:0 0 8px">${crumb(at)}</p>
   ${!f.list ? '<p class="hint">Wird geladen …</p>' : f.list.map(x => `<button class="row" data-a="into" data-v="${esc(x.id)}">${svg('folder')}<span>${esc(x.name)}</span>${u('right')}</button>`).join('') || '<p class="hint">Keine Unterordner.</p>'}
   <label class="f" for="nf">Neuer Ordner hier</label><div style="display:flex;gap:8px"><input class="in" id="nf" data-k="nf" value="${esc(V.d.nf)}" placeholder="Ordnername" autocomplete="off"><button class="btn two" style="width:auto;margin:0;min-height:48px" data-a="mkdir">Anlegen</button></div>
   ${go('Diesen Ordner verwenden', 'usefolder', f.at.length ? '' : 'disabled')}`, 'upfolder');
  },
  order: () => wrap('Reihenfolge', `<p class="hint" style="margin-top:0">Am Griff rechts ziehen oder die Pfeile tippen.</p><div id="order">${V.d.ids.map((id, i) => { const t = tiles().find(t => t.id === id); return `<div class="row" data-id="${esc(id)}">${pic(t)}<span>${esc(t.name)}</span><button class="ib" data-a="up" data-v="${esc(id)}" aria-label="${esc(t.name)} nach oben" ${i ? '' : 'disabled'}>${svg('chevron-up')}</button><button class="ib" data-a="dn" data-v="${esc(id)}" aria-label="${esc(t.name)} nach unten" ${i < V.d.ids.length - 1 ? '' : 'disabled'}>${u('down')}</button><i class="grip" aria-hidden="true">${svg('grip')}</i></div>`; }).join('')}</div>${go('Reihenfolge speichern', 'saveorder')}`),
  group() {
    const d = V.d;
    return wrap(d.id ? 'Hauptkachel bearbeiten' : 'Neue Hauptkachel', `<label class="f" for="name">Name</label><input class="in" id="name" data-k="name" maxlength="40" value="${esc(d.name)}" placeholder="z. B. Firma" autocomplete="off">
   <label class="f">Symbol</label><div class="icons"><button data-a="pick" data-v="ownimg" aria-label="Eigenes Bild hochladen" ${d.img ? 'style="outline:3px solid var(--act)"' : ''}>${d.img ? `<img class="pic" src="${esc(d.img)}" alt="">` : u('up')}</button>${Object.keys(NAMES).map(k => `<button data-a="icon" data-v="${k}" aria-label="${NAMES[k]}" aria-pressed="${!d.img && d.icon === k}">${svg(k)}</button>`).join('')}</div>
   <p class="hint">${d.id ? `Der Ordner in OneDrive heißt weiter „${esc(groupOf(d.id).dir)}“.` : 'In OneDrive wird dafür in jedem Jahr ein Ordner angelegt.'}</p>${go(d.id ? 'Speichern' : 'Hauptkachel anlegen', 'savegroup')}${d.id ? `<button class="btn bad" data-a="delgroup">${u('bin')}Hauptkachel löschen</button>` : ''}`);
  },
  assign: () => wrap('Kacheln zuordnen', `<label class="f" style="margin-top:4px">Hauptkachel</label><div class="chips">${groups().map(g => `<button data-a="ingroup" data-v="${esc(g.id)}" aria-pressed="${V.d.g === g.id}">${esc(g.name)}</button>`).join('')}</div>
   <label class="f">Diese Kacheln gehören dazu</label>${inGroup('').map(t => `<button class="row" role="checkbox" aria-checked="${V.d.on.includes(t.id)}" data-a="tick" data-v="${esc(t.id)}"><i class="box">${V.d.on.includes(t.id) ? u('check') : ''}</i><span>${esc(t.name)}<small>${files(t).length} ${files(t).length === 1 ? 'Datei' : 'Dateien'}</small></span></button>`).join('')}
   <button class="btn two" data-a="tickall">${V.d.on.length === inGroup('').length ? 'Keine auswählen' : 'Alle auswählen'}</button>${go(V.d.on.length ? `${V.d.on.length} ${V.d.on.length === 1 ? 'Kachel' : 'Kacheln'} verschieben` : 'Kacheln auswählen', 'doassign', V.d.on.length && V.d.g ? '' : 'disabled')}<p class="hint">Die Ordner in OneDrive ziehen mit allen Dateien um.</p>`),
  movefile: () => wrap('Datei einsortieren', `<p>„${esc(V.d.name)}“ verschieben nach:</p>${[...groups(), { id: '', name: 'Nicht zugeordnet' }].sort((a, b) => (b.id === V.group) - (a.id === V.group)).map(g => { const l = inGroup(g.id).filter(t => t.id !== V.tile && !missing(t)); return l.length ? `${groups().length ? `<h3>${esc(g.name)}</h3>` : ''}${l.map(t => `<button class="row" data-a="domovefile" data-v="${esc(t.id)}">${pic(t)}<span>${esc(t.name)}</span>${u('right')}</button>`).join('')}` : ''; }).join('')}${V.busy ? `<p class="hint">${esc(V.busy)}</p>` : ''}`),
  askdel: () => wrap('Kachel löschen?', `<p>„${esc(V.d.name)}“ verschwindet aus ${year}. Der Ordner und die Dateien in OneDrive bleiben erhalten.</p><button class="btn" style="background:var(--red);color:var(--bg);margin-top:18px" data-a="del">${V.busy ? esc(V.busy) : 'Kachel löschen'}</button><button class="btn two" data-a="close">Abbrechen</button>`),
  envoi: () => wrap(`Unterlagen ${year} übermitteln`, `<label class="f" style="margin-top:4px">Hauptkachel</label>${groups().map(g => `<button class="row ${V.d.g === g.id ? 'cur' : ''}" data-a="envoig" data-v="${esc(g.id)}" aria-pressed="${V.d.g === g.id}">${pic(g)}<span>${esc(g.name)}</span>${V.d.g === g.id ? u('check') : ''}</button>`).join('')}
   <label class="f" for="to">E-Mail-Adresse des Empfängers</label><input class="in" id="to" data-k="to" type="email" inputmode="email" autocapitalize="off" autocorrect="off" autocomplete="email" value="${esc(V.d.to)}" placeholder="name@beispiel.lu">
   <label class="f" for="sign">Unterschrift</label><textarea class="in" id="sign" data-k="sign" rows="2">${esc(V.d.sign)}</textarea>
   ${V.d.ask ? `<p class="hint">Für den Versand braucht die App einmalig deine Erlaubnis bei Microsoft. Danach geht es hier weiter.</p>${go('Mailversand erlauben', 'allowmail')}` : go('Weiter zur Vorschau', 'preview') + '<p class="hint">Es wird noch nichts gesendet.</p>'}`),
  envoi2: () => { const d = V.d, m = letter(d, '[Link]', new Date(Date.now() + HOURS * 36e5)); return wrap('Bitte prüfen', `<div class="mail"><p><small>An</small><b>${esc(d.to)}</b></p><p><small>Betreff</small><b>${esc(m.subject)}</b></p><div lang="fr">${m.html}</div></div>
   ${d.notes.map(n => `<p class="hint alert">${esc(n)}</p>`).join('')}<p class="hint">${d.list.length} ${d.list.length === 1 ? 'Datei' : 'Dateien'}, ${size(d.list.reduce((a, f) => a + f.size, 0))}. Wer den Link hat, kann die ZIP-Datei ${HOURS} Stunden lang herunterladen.</p>
   ${go(svg('send') + 'Jetzt senden', 'dispatch', 'data-tone="post"')}${V.busy ? '<p class="hint">Bitte die App offen lassen.</p>' : '<button class="btn two" data-a="envoiback">Ändern</button>'}`); },
  sent: () => wrap('Gesendet', `<div class="sent">${svg('send')}</div><p>Die E-Mail mit dem Download-Link ist unterwegs an <b style="overflow-wrap:anywhere">${esc(V.d.to)}</b>.</p><p class="hint">Der Link gilt bis ${V.d.until.toLocaleString('de-DE', { timeZone: 'Europe/Luxembourg', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} Uhr. Die ZIP-Datei liegt in OneDrive unter ${crumb(`${C.base}/Versand`)}. Löschst du sie, gilt auch der Link nicht mehr.</p><button class="btn" style="margin-top:18px" data-a="close">Fertig</button>`),
  file: () => wrap('Datei bearbeiten', `<label class="f" for="fname" style="margin-top:4px">Dateiname</label><div style="display:flex;align-items:center;gap:8px"><input class="in" id="fname" data-k="stem" value="${esc(V.d.stem)}" autocomplete="off" enterkeyhint="done"><b style="flex:none">${esc(V.d.ext)}</b></div>
   ${go('Umbenennen', 'rename')}<button class="btn two" data-a="sortfile">${svg('folder-input')}In eine andere Kachel verschieben</button><button class="btn bad" data-a="askfile">${u('bin')}Datei löschen</button>`),
  askfile: () => wrap('Datei löschen?', `<p>„${esc(V.d.name)}“ wird in OneDrive in den Papierkorb verschoben.</p><button class="btn" style="background:var(--red);color:var(--bg);margin-top:18px" data-a="rmfile">${V.busy ? esc(V.busy) : 'Datei löschen'}</button><button class="btn two" data-a="close">Abbrechen</button>`),
  askout: () => wrap('Abmelden?', `<p>Die Dokumente und Kacheln in OneDrive bleiben erhalten.${O.length || P.pages.length ? ' <b>Noch nicht hochgeladene Dokumente auf diesem iPhone gehen verloren.</b>' : ''}</p>${go('Abmelden', 'dologout')}`),
  crop: () => wrap(P.pages.length ? `Seite ${P.pages.length + 1}` : 'Blatt zuschneiden', `<div id="crop"></div>
   <p class="hint${P.found && !P.edge ? '' : ' alert'}">${!P.found ? 'Blattrand nicht sicher erkannt. Lege das Blatt flach auf einen dunklen Tisch, ohne andere Blätter darunter, und nimm es mit allen vier Ecken neu auf. Oder zieh die Ecken selbst.' : P.edge ? 'Das Blatt reicht bis an den Bildrand. Fehlt etwas, bitte mit etwas mehr Abstand neu aufnehmen.' : 'Blatt erkannt. Bei Bedarf die Ecken verschieben.'}</p>
   <button class="sw" role="switch" aria-checked="${P.white}" data-a="white" style="margin-top:4px">Papier weiß machen<i></i></button>
   <div style="display:flex;gap:10px;margin-top:6px"><button class="btn two" style="margin:0" data-a="turn">Drehen</button><button class="btn two" style="margin:0" data-a="${P.found ? 'pick' : 'takepage'}" data-v="scan">${P.found ? 'Neu aufnehmen' : 'So übernehmen'}</button></div>
   <button class="btn" style="margin-top:10px" data-a="${P.found ? 'takepage' : 'pick'}" data-v="scan">${V.busy ? esc(V.busy) : P.found ? 'Seite übernehmen' : 'Neu aufnehmen'}</button>`),
  pages: () => wrap(P.pages.length === 1 ? '1 Seite' : `${P.pages.length} Seiten`, `<div class="pages">${P.pages.map((p, i) => `<figure><img src="${p.url}" alt="Seite ${i + 1}"><button class="ib" data-a="rmpage" data-v="${i}" aria-label="Seite ${i + 1} entfernen">${u('bin')}</button><figcaption>${i + 1}</figcaption></figure>`).join('')}</div>
   <button class="btn two" data-a="pick" data-v="scan">${u('plus')}Weitere Seite</button><button class="btn" style="margin-top:10px" data-a="makepdf">Fertig</button>`),
  askscan: () => wrap('Scan verwerfen?', `<p>${P.pages.length === 1 ? 'Die aufgenommene Seite geht' : 'Die aufgenommenen Seiten gehen'} verloren.</p><button class="btn" style="background:var(--red);color:var(--bg);margin-top:18px" data-a="dropscan">Verwerfen</button><button class="btn two" data-a="topages">Weiter scannen</button>`),
  asklocal: () => wrap('Dokument verwerfen?', `<p>„${esc(V.d.name)}“ liegt nur auf diesem iPhone und nicht in OneDrive. Es geht endgültig verloren.</p><button class="btn" style="background:var(--red);color:var(--bg);margin-top:18px" data-a="droplocal">Endgültig verwerfen</button><button class="btn two" data-a="close">Behalten</button>`),
  put: () => wrap(V.d.items.length > 1 ? `${V.d.items.length} Dokumente ablegen` : 'Dokument ablegen', `${V.d.items.map((it, i) => `<label class="f" for="n${i}">Dateiname${V.d.items.length > 1 ? ' ' + (i + 1) : ''}</label><input class="in" id="n${i}" data-n="${i}" value="${esc(it.name)}" autocomplete="off">`).join('')}
   <div class="path">${svg('folder')}<span>${crumb(cur().path)}</span></div>${go('In OneDrive ablegen', 'upload')}<p class="hint">Bis dahin liegt das Dokument nur auf diesem iPhone.</p>`)
};
const HOURS = 24; // Gültigkeit des Download-Links
// Die Mail an den Empfänger, auf Französisch.
function letter(d, url, until) {
  const g = groupOf(d.g), n = c => `${c} document${c > 1 ? 's' : ''}`, zone = { timeZone: 'Europe/Luxembourg' }, when = `${until.toLocaleDateString('fr-FR', { ...zone, day: 'numeric', month: 'long', year: 'numeric' })} à\u00a0${until.toLocaleTimeString('fr-FR', { ...zone, hour: '2-digit', minute: '2-digit' })}`;
  const p = s => `<p>${s}</p>`, de = /^[aeiouyàâéèêîôû]/i.test(g.name) ? 'd’' : 'de ', pdf = d.list.every(f => /\.pdf$/i.test(f.path)) ? ' PDF' : '';
  const link = /^https:/.test(url) ? `<a href="${esc(url)}">Télécharger les documents (ZIP)</a>` : esc(url);
  return { subject: `Documents ${g.name} ${year}`, html: p('Bonjour,') + p(`Veuillez trouver ci-dessous le lien pour télécharger les documents ${de}${esc(g.name)} relatifs au bilan de l’exercice ${year}.`) + p(link)
    + p(`Le fichier ZIP contient les documents${pdf}, classés par dossier\u00a0:`) + `<ul>${d.parts.map(([name, c]) => `<li>${esc(name)}\u00a0: ${n(c).replace(' ', '\u00a0')}</li>`).join('')}</ul>`
    + p(`<b>Attention\u00a0: le lien est valable ${HOURS}\u00a0heures, jusqu’au ${when}.</b>`) + p('N’hésitez pas à me contacter s’il manque un document.') + p(`Cordialement,${d.sign.trim() ? '<br>' + esc(d.sign.trim()).replace(/&#10;|\n/g, '<br>') : ''}`) };
}
// Alles, was in der Hauptkachel liegt: ihr Ordner samt Unterordnern, dazu Kacheln, deren Ordner woanders liegt.
// Verglichen wird über die Kennung der Ordner, damit auch von Hand umbenannte oder verschobene Ordner dabei sind.
async function gather(g) {
  const list = [], ids = new Set(), seen = new Map(), names = {}, gone = [], rest = 'Autres documents', home = g.folders && g.folders[year];
  const add = l => { for (const f of l) if (!ids.has(f.id)) { ids.add(f.id); list.push(f); } };
  if (home) add(await Drive.walk(home, '', seen).catch(e => { if (e.status !== 404) throw e; return []; }));
  for (const t of inGroup(g.id)) {
    let at = seen.get(t.folder);
    if (at === undefined) { at = t.path.split('/').pop() + '/'; while (names[at]) at = at.slice(0, -1) + '_/'; try { add(await Drive.walk(t.folder, at, seen)); } catch (e) { if (e.status !== 404) throw e; gone.push(t.name); continue; } }
    names[at] = t.name;
  }
  const c = new Map(), key = f => { const i = f.path.indexOf('/'); return i < 0 ? rest : names[f.path.slice(0, i + 1)] || f.path.slice(0, i); };
  list.sort((a, b) => a.path.localeCompare(b.path, 'fr', { numeric: true }));
  for (const f of list) c.set(key(f), (c.get(key(f)) || 0) + 1);
  return { list, gone, parts: [...c].sort((a, b) => (a[0] === rest) - (b[0] === rest) || a[0].localeCompare(b[0], 'fr')) };
}
const tops = {};
function draw() {
  let screen = V.screen;
  if (V.group && !groupOf(V.group)) V.group = null;
  if (atTop()) screen = 'roots';
  if (screen === 'home' && V.tile) { if (cur()) screen = 'detail'; else { V.tile = null; V.sheet = null; } }
  const old = app.querySelector('.view'), y = old ? old.scrollTop : 0, os = app.querySelector('.sheet'), sy = os ? os.scrollTop : 0, key = screen + V.tile + (screen === 'roots' ? '' : V.group), was = app.dataset.key, ws = app.dataset.sheet;
  const act = document.activeElement, fid = act && app.contains(act) && act.id, sel = fid && act.selectionStart;
  app.innerHTML = screens[screen]() + (V.sheet ? sheets[V.sheet]() : '') + (toast && !V.sheet ? `<div class="toast" role="status"><span>${esc(toast.text)}</span>${toast.undo ? '<button data-a="undo">Rückgängig</button>' : ''}</div>` : '');
  const v = app.querySelector('.view'), s = app.querySelector('.sheet');
  if (was) tops[was] = y;
  if (was === key) v.scrollTop = y; else if (!V.tile) v.scrollTop = tops[key] || 0; // zurück an dieselbe Stelle
  if (V.sheet) v.inert = true;
  if (s && ws === V.sheet) { s.style.animation = 'none'; s.scrollTop = sy; }
  if (V.sheet === 'crop') mountCrop();
  if (V.sheet === 'order') mountOrder();
  app.dataset.key = key; app.dataset.sheet = V.sheet || '';
  const f = fid && document.getElementById(fid);
  if (f && f.type !== 'file') { f.focus({ preventScroll: true }); try { f.setSelectionRange(sel, sel); } catch {} }
}
function say(text, undo) { clearTimeout(timer); toast = { text, undo }; timer = setTimeout(() => { toast = null; app.querySelector('.toast')?.remove(); }, 5000); }

/* ---------- Daten ---------- */
const remember = () => { store.set('cache', { user: Auth.account && Auth.account.homeAccountId, C, F, year }); };
function fail(e) {
  if (e instanceof NeedLogin) { V.login = true; V.why = e.message; return e.message; }
  if (!(e instanceof GraphError)) console.error(e);
  return e.status === 0 ? e.message + '. Prüfe das Internet und versuche es erneut.' : e.status === 403 ? 'OneDrive verweigert den Zugriff. Prüfe die Freigabe der App bei Microsoft.' : e.status === 507 ? 'OneDrive ist voll.' : e instanceof GraphError ? e.message : 'Unerwarteter Fehler: ' + e.message;
}
async function each(list, n, fn) { const q = [...list]; let err; await Promise.all(Array.from({ length: n }, async () => { while (q.length && !err) { try { await fn(q.shift()); } catch (e) { err = e; } } })); if (err) throw err; }
async function loadFiles(t) {
  try { F[t.id] = (await Drive.children(t.folder)).filter(x => !x.folder && x.name !== 'kacheln.json').map(x => ({ id: x.id, name: x.name, url: x.webUrl, size: x.size })).sort((a, b) => b.name.localeCompare(a.name, 'de', { numeric: true })); }
  catch (e) { if (e.status !== 404) throw e; F[t.id] = 'missing'; }
}
// Änderungen an Kacheln immer auf den neuesten Stand aus OneDrive anwenden, damit zwei Geräte sich nicht überschreiben.
let queue = Promise.resolve();
function change(fn) {
  const run = async () => {
    for (let i = 0; ; i++) {
      const now = await Drive.load();
      if (!now) throw new GraphError(404, 'Die Datei Bilan/kacheln.json fehlt in OneDrive');
      const next = structuredClone(now.data);
      fn(next);
      try { const r = await Drive.save(next, now.etag); C = next; etag = r.eTag; remember(); return; }
      catch (e) { if (e.status !== 412 || i > 2) throw e; }
    }
  };
  return queue = queue.catch(() => {}).then(run);
}
let loading = null;
function refresh() {
  return loading ??= (async () => {
    try {
      let r = await Drive.load();
      // Datei in OneDrive gelöscht: aus dem Stand auf diesem iPhone wiederherstellen.
      if (!r && C && C.years && Object.keys(C.years).length) { await Drive.create(C); r = await Drive.load(); }
      V.login = false; V.error = '';
      if (!r) { if (V.screen !== 'setup') { V.screen = 'setup'; V.tile = V.sheet = null; V.d = { base: 'Bilan', year: String(new Date().getFullYear()), on: SUGGEST.map(() => true) }; } return; }
      C = r.data; etag = r.etag; V.screen = 'home';
      if (!C.years[year]) { const ys = Object.keys(C.years).map(Number).sort((a, b) => b - a); year = ys.includes(new Date().getFullYear()) ? new Date().getFullYear() : ys[0]; }
      if (!V.sheet) draw();
      await each(every(), 5, loadFiles);
      await each(groups().filter(g => g.folders && g.folders[year]), 3, loadLoose);
      remember();
    } catch (e) { const m = fail(e); if (!V.login) V.error = m; if (V.login && !C) { V.screen = 'login'; V.login = false; V.error = m; } }
    finally { loading = null; if (!V.busy && !['edit', 'crop', 'order'].includes(V.sheet)) draw(); }
  })();
}
// Führt eine Aktion mit Statusanzeige aus. Bei einem Fehler bleibt das Fenster offen.
async function work(label, fn) {
  if (V.busy) return;
  V.busy = label; V.d.err = ''; draw();
  try { await fn(); } catch (e) { const m = fail(e); if (V.sheet) V.d.err = m; else if (!V.login) V.error = m; }
  V.busy = ''; draw();
}
const shut = () => { V.sheet = null; V.d = {}; };
const auto = (name, y = year, g = '') => `${groupOf(g) ? gpath(groupOf(g), y) : `${C.base}/${y}`}/${slug(name)}`;
// Wo die gerade gezeigten Dateien liegen: in der offenen Kachel oder lose in der Hauptkachel.
const place = () => { const t = V.tile && cur(), g = groupOf(V.group); return t ? { list: files(t), load: () => loadFiles(t) } : { list: g ? loose(g) : [], load: () => g ? loadLoose(g) : null }; };
const loadLoose = g => loadFiles({ id: looseId(g), folder: g.folders[year] });
// Ordner einer Hauptkachel im Jahr. Fehlt er noch, wird er angelegt.
async function groupFolder(g, y = year) {
  const id = await Drive.path(gpath(g, y));
  if (!g.folders || g.folders[y] !== id) await change(c => { const x = c.groups.find(x => x.id === g.id); if (x) x.folders = { ...x.folders, [y]: id }; });
  return id;
}
// Ordnet eine Kachel zu und verschiebt ihren Ordner. Nur Ordner aus dem Jahresordner ziehen um, andere bleiben, wo sie sind.
async function moveTile(id, to) {
  const t = every().find(t => t.id === id), y = year, g = groupOf(to), home = `${C.base}/${y}/`, here = g ? gpath(g) : home.slice(0, -1);
  let path = t.path;
  if (path.startsWith(home) && path.slice(0, path.lastIndexOf('/')) !== here) {
    const parent = g ? await groupFolder(g) : await Drive.path(here);
    try { const x = await Drive.move(t.folder, parent); path = `${here}/${x.name}`; }
    catch (e) { if (e.status === 409) throw new GraphError(409, `In „${g ? g.name : y}“ gibt es schon einen Ordner mit dem Namen „${path.split('/').pop()}“`); throw e; }
  }
  await change(c => { for (const x of c.years[y]) { if (x.path === t.path) x.path = path; if (x.id === id) x.g = to; } });
  delete W[id]; await loadFiles(every().find(t => t.id === id)).catch(() => {});
}
// Ordner einer Kachel für ein anderes Jahr: gleiche Lage, nur das Jahr getauscht.
const yearPath = (t, from, to) => { const p = t.path.split('/'); return p.includes(String(from)) ? p.map(x => x === String(from) ? String(to) : x).join('/') : auto(t.name, to, t.g); };

function nextNames(t, sources) {
  const stem = n => n.replace(/\.[^.]*$/, '').toLowerCase(), used = new Set([...files(t), ...waiting(t.id)].map(f => stem(f.name)));
  let i = 1;
  return sources.map(src => { let b; do b = `${slug(t.name)}_${year}_${String(i++).padStart(2, '0')}`; while (used.has(b.toLowerCase())); const e = /\.[a-z0-9]{1,5}$/i.exec(src); return b + (e ? e[0].toLowerCase() : '.pdf'); });
}
async function openPicker(at, back) {
  V.d.pick = { at, back, list: null }; V.sheet = 'folders'; V.d.err = ''; draw();
  const p = V.d.pick;
  try { const l = (await Drive.children(at.length ? at[at.length - 1].id : 'root')).filter(x => x.folder).map(x => ({ id: x.id, name: x.name })).sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true })); if (V.d.pick !== p) return; p.list = l; }
  catch (e) { if (V.d.pick !== p) return; p.list = []; V.d.err = fail(e); }
  draw();
}
const keep = () => O.length ? stash.set({ items: O }) : stash.clear().then(() => true);
const UNSAFE = 'Das Dokument konnte nicht auf dem iPhone gesichert werden. Bitte jetzt hochladen und die App nicht schließen.';
// Neue Dokumente zuerst sichern, dann den Namen abfragen.
async function offer(items, note = '') {
  const t = cur();
  nextNames(t, items.map(x => x.source)).forEach((n, k) => Object.assign(items[k], { key: newId(), year, tile: t.id, folder: t.folder, path: t.path, name: n, err: '' }));
  O.push(...items); const safe = await keep();
  V.error = ''; V.sheet = 'put'; V.d = { items, err: safe ? note : UNSAFE };
  return safe;
}
const extOf = src => (/\.[^.]+$/.exec(src) || ['.pdf'])[0].toLowerCase();
// Lädt Dokumente hoch. Jedes wird erst vom iPhone entfernt, wenn OneDrive es bestätigt hat.
async function send(list) {
  list.forEach(o => { o.go = true; }); // ab jetzt darf die App es selbst erneut versuchen
  const touched = new Map(), total = list.length, t = cur(), was = t && isDone(t);
  let sent = 0, first = null;
  for (const o of [...list]) {
    const owner = Object.values(C.years).flat().find(x => x.id === o.tile), folder = (owner && owner.folder) || o.folder, ext = extOf(o.source);
    let name = clean(o.name) || clean(o.path.split('/').pop());
    if (!name.toLowerCase().endsWith(ext)) name += ext;
    try {
      // Nach einem Abbruch kann das Dokument schon angekommen sein. Dann nicht doppelt ablegen.
      const there = o.tried && (await Drive.children(folder)).some(x => x.name === name && x.size === o.data.byteLength);
      if (!there) {
        o.tried = true; await keep();
        const f = await Drive.upload(folder, name, o.data, p => { for (const b of app.querySelectorAll('[data-a=upload],[data-a=send].btn')) b.textContent = `${total > 1 ? `Dokument ${sent + 1} von ${total}` : 'Hochladen'}: ${Math.round(p * 100)} %`; });
        if (!f || !f.id) throw new GraphError(500, 'OneDrive hat das Hochladen nicht bestätigt');
      }
      O = O.filter(x => x !== o); sent++; if (owner) touched.set(owner.id, owner);
      if (V.d.items) V.d.items = V.d.items.filter(x => x !== o);
      await keep();
    } catch (e) { o.err = fail(e); await keep(); first ??= e; if (e.status === 0 || e instanceof NeedLogin) break; }
  }
  for (const x of touched.values()) await loadFiles(x).catch(() => {});
  remember();
  if (first) throw first;
  shut();
  say(t && !was && isDone(t) ? `In OneDrive. ${t.name} ist vollständig` : t && t.need ? `In OneDrive abgelegt, ${files(t).length}/${t.need}` : 'In OneDrive abgelegt');
}

/* ---------- Scan ---------- */
function mountCrop() {
  const box = document.getElementById('crop'), c = P.photo, NS = 'http://www.w3.org/2000/svg';
  box.append(c); if (!P.found || P.edge) c.style.maxHeight = '40dvh';
  const g = document.createElementNS(NS, 'svg'); g.setAttribute('viewBox', `0 0 ${c.width} ${c.height}`);
  const scale = c.width / (c.getBoundingClientRect().width || 340), poly = document.createElementNS(NS, 'polygon');
  poly.setAttribute('stroke-width', 3 * scale); g.append(poly);
  const dots = P.quad.map((_, i) => { const d = document.createElementNS(NS, 'circle'); d.setAttribute('r', 13 * scale); d.setAttribute('stroke-width', 3 * scale); d.dataset.i = i; g.append(d); return d; });
  const lens = Scan.canvas(220, 220); lens.className = 'lens'; lens.hidden = true;
  const place = () => { poly.setAttribute('points', P.quad.map(p => p.join()).join(' ')); dots.forEach((d, i) => { d.setAttribute('cx', P.quad[i][0]); d.setAttribute('cy', P.quad[i][1]); }); };
  let on = -1, off = [0, 0];
  const at = e => { const b = c.getBoundingClientRect(); return [(e.clientX - b.left) * c.width / b.width, (e.clientY - b.top) * c.height / b.height]; };
  const zoom = () => { const [X, Y] = P.quad[on], r = 45 * scale, x = lens.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 220, 220); x.drawImage(c, X - r, Y - r, 2 * r, 2 * r, 0, 0, 220, 220); x.strokeStyle = '#2f7cf6'; x.lineWidth = 3; x.beginPath(); x.moveTo(110, 80); x.lineTo(110, 140); x.moveTo(80, 110); x.lineTo(140, 110); x.stroke(); lens.classList.toggle('right', X < c.width / 2); };
  g.addEventListener('pointerdown', e => { const p = at(e); let b = 48 * scale; on = -1; P.quad.forEach((q, i) => { const d = Math.hypot(q[0] - p[0], q[1] - p[1]); if (d < b) { b = d; on = i; } }); if (on < 0) return; e.preventDefault(); off = [P.quad[on][0] - p[0], P.quad[on][1] - p[1]]; g.setPointerCapture(e.pointerId); lens.hidden = false; zoom(); });
  g.addEventListener('pointermove', e => { if (on < 0) return; const p = at(e), q = [...P.quad]; q[on] = [Math.min(c.width, Math.max(0, p[0] + off[0])), Math.min(c.height, Math.max(0, p[1] + off[1]))]; if (Scan.convex(q)) { P.quad = q; place(); zoom(); } });
  for (const t of ['pointerup', 'pointercancel']) g.addEventListener(t, () => { on = -1; lens.hidden = true; });
  box.append(g, lens); place();
}
function findSheet() {
  const c = P.photo, q = Scan.detect(c), W = c.width, H = c.height;
  P.found = !!q; P.quad = q || [[0, 0], [W, 0], [W, H], [0, H]]; // ohne Fund nichts abschneiden
  P.edge = !!q && q.some(([X, Y]) => X < W * .004 || Y < H * .004 || X > W * .996 || Y > H * .996);
}
async function photoTaken(file) {
  try { P.photo = await Scan.photo(file); findSheet(); V.d = {}; V.error = ''; V.sheet = 'crop'; }
  catch { const m = 'Das Foto konnte nicht gelesen werden. Bitte nochmals aufnehmen.'; if (V.sheet) V.d.err = m; else V.error = m; }
  draw();
}
const keepPages = () => P.pages.length ? stash.set({ year, tile: V.tile, pages: P.pages.map(({ jpg, w, h }) => ({ jpg, w, h })) }, 'seiten') : stash.clear('seiten');
const pageOf = p => ({ ...p, url: URL.createObjectURL(new Blob([p.jpg], { type: 'image/jpeg' })) });
const dropPages = () => { P.pages.forEach(p => URL.revokeObjectURL(p.url)); P.pages = []; P.photo = null; return stash.clear('seiten'); };

/* ---------- Blättern und Ordnen ---------- */
function mountOrder() {
  const box = document.getElementById('order');
  let row = null, from = 0;
  box.addEventListener('pointerdown', e => { const g = e.target.closest('.grip'); if (!g || V.busy) return; e.preventDefault(); row = g.closest('.row'); from = e.clientY; row.classList.add('drag'); box.setPointerCapture(e.pointerId); });
  box.addEventListener('pointermove', e => {
    if (!row) return;
    const sheet = box.closest('.sheet'), b = sheet.getBoundingClientRect(), was = sheet.scrollTop;
    if (e.clientY > b.bottom - 50) sheet.scrollTop += 10; else if (e.clientY < b.top + 50) sheet.scrollTop -= 10;
    from -= sheet.scrollTop - was;
    for (const [n, dir] of [[row.previousElementSibling, -1], [row.nextElementSibling, 1]]) if (n && (e.clientY - from) * dir > n.offsetHeight / 2) { dir < 0 ? n.before(row) : n.after(row); from += dir * n.offsetHeight; box.setPointerCapture(e.pointerId); break; }
    row.style.transform = `translateY(${e.clientY - from}px)`;
  });
  for (const k of ['pointerup', 'pointercancel']) box.addEventListener(k, () => { if (!row) return; row = null; V.d.ids = [...box.children].map(x => x.dataset.id); draw(); });
}
const shift = (id, by) => { const l = V.d.ids, i = l.indexOf(id), j = i + by; if (j >= 0 && j < l.length) [l[i], l[j]] = [l[j], l[i]]; };
let swipe = null;
app.addEventListener('touchstart', e => { const t = e.touches[0]; swipe = e.touches.length === 1 && V.tile && !V.sheet && !V.busy && t.clientX > 24 && t.clientX < innerWidth - 24 ? [t.clientX, t.clientY, Date.now()] : null; }, { passive: true });
app.addEventListener('touchend', e => {
  if (!swipe) return;
  const t = e.changedTouches[0], dx = t.clientX - swipe[0], dy = t.clientY - swipe[1], fast = Date.now() - swipe[2] < 700; swipe = null;
  if (!fast || Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 2) return;
  const to = dx < 0 ? around().next : around().prev;
  if (to) { A.open(to.id); draw(); }
}, { passive: true });

/* ---------- Aktionen ---------- */
const A = {
  // Die Eingabefelder liegen fest in index.html. So geht kein Foto verloren, wenn die Ansicht zwischendurch neu gezeichnet wird.
  pick(v) { const i = document.getElementById(v); i.value = ''; i.click(); },
  white() { P.white = !P.white; }, turn() { P.photo = Scan.rotate(P.photo); findSheet(); },
  takepage: () => work('Wird bearbeitet …', async () => {
    await new Promise(ok => setTimeout(ok, 30));
    let c = Scan.warp(P.photo, P.quad); if (P.white) c = Scan.whiten(c);
    P.pages.push(pageOf({ jpg: await Scan.jpeg(c), w: c.width, h: c.height })); P.photo.width = c.width = 0; P.photo = null; await keepPages(); V.sheet = 'pages';
  }),
  rmpage(v) { URL.revokeObjectURL(P.pages.splice(+v, 1)[0].url); keepPages(); if (!P.pages.length) shut(); },
  topages() { V.sheet = 'pages'; }, dropscan() { dropPages(); shut(); },
  makepdf: async () => { if (P.making) return; P.making = true; try { if (await offer([{ source: 'Scan.pdf', data: Scan.pdf(P.pages) }])) await dropPages(); else P.pages = []; } finally { P.making = false; } draw(); },
  login: () => Auth.login().catch(e => { V.error = 'Anmeldung nicht möglich: ' + (e.errorCode || e.message); draw(); }),
  other: () => Auth.login(true).catch(e => { V.error = 'Anmeldung nicht möglich: ' + (e.errorCode || e.message); draw(); }),
  logout() { V.sheet = 'askout'; }, async dologout() { localStorage.removeItem('bilan.cache'); await stash.clear(); await stash.clear('seiten'); await Auth.logout(); },
  refresh() { V.error = ''; return refresh(); },
  years() { V.sheet = 'years'; }, filter(v) { V.filter = v; },
  view() { V.list = !V.list; store.set('list', V.list); },
  order() { V.sheet = 'order'; V.d = { ids: tiles().map(t => t.id) }; }, up(v) { shift(v, -1); }, dn(v) { shift(v, 1); },
  saveorder: () => { const ids = V.d.ids, y = year; return work('Wird gespeichert …', async () => { await change(c => { const at = t => { const i = ids.indexOf(t.id); return i < 0 ? 999 : i; }; c.years[y].sort((a, b) => at(a) - at(b)); }); shut(); say('Reihenfolge gespeichert'); }); },
  open(v) { V.tile = v; const t = cur(); if (!W[t.id]) Drive.call(`/me/drive/items/${t.folder}?$select=id,webUrl`).then(x => { W[t.id] = x.webUrl; if (V.tile === t.id && !V.busy && !V.sheet) draw(); }, () => {}); loadFiles(t).then(() => { remember(); if (!V.busy && !V.sheet) draw(); }, e => { V.error = fail(e); draw(); }); },
  back() { V.tile = null; V.error = ''; },
  group(v) { V.group = v; V.find = ''; V.filter = 'alle'; V.error = ''; const g = groupOf(v); if (g && g.folders && g.folders[year]) loadLoose(g).then(() => { if (!V.busy && !V.sheet) draw(); }, () => {}); },
  up1() { V.group = null; V.find = ''; V.filter = 'alle'; V.error = ''; },
  newgroup() { V.sheet = 'group'; V.d = { name: '', icon: 'building-2', img: '' }; },
  editgroup() { const g = groupOf(V.group); V.sheet = 'group'; V.d = { id: g.id, name: g.name, icon: g.icon, img: g.img }; },
  savegroup: () => {
    const d = V.d, name = d.name.trim();
    if (!name) { document.getElementById('name').focus(); return; }
    return work('Wird gespeichert …', async () => {
      const v = { name, icon: d.icon, img: d.img || '' };
      if (d.id) await change(c => { const g = c.groups.find(g => g.id === d.id); if (g) Object.assign(g, v); });
      else {
        const dir = clean(name) || 'Hauptkachel';
        if (groups().some(g => g.dir.toLowerCase() === dir.toLowerCase())) throw new GraphError(409, `„${name}“ gibt es schon`);
        const id = newId(), y = year, folder = await Drive.path(`${C.base}/${y}/${dir}`);
        await change(c => { (c.groups ??= []).push({ id, ...v, dir, folders: { [y]: folder } }); }); await loadLoose(groupOf(id)).catch(() => {});
      }
      remember(); shut(); say(d.id ? 'Gespeichert' : 'Hauptkachel angelegt');
    });
  },
  delgroup: () => work('Wird gelöscht …', async () => {
    const id = V.d.id, g = groupOf(id);
    if (Object.keys(C.years).some(y => every(y).some(t => t.g === id))) throw new GraphError(409, 'In dieser Hauptkachel sind noch Kacheln, vielleicht in einem anderen Jahr. Verschiebe oder lösche sie zuerst');
    await change(c => { c.groups = c.groups.filter(x => x.id !== id); });
    V.group = null; shut(); say(`${g.name} gelöscht, der Ordner bleibt`, () => change(c => { if (!c.groups.some(x => x.id === id)) c.groups.push(g); }));
  }),
  ingroup(v) { V.d.g = v; if (V.sheet === 'edit' && !V.d.id) V.d.path = V.d.folder = ''; },
  assign() { V.sheet = 'assign'; V.d = { g: '', on: [] }; }, tick(v) { const l = V.d.on; V.d.on = l.includes(v) ? l.filter(x => x !== v) : [...l, v]; },
  tickall() { const l = inGroup('').map(t => t.id); V.d.on = V.d.on.length === l.length ? [] : l; },
  doassign: () => work('Wird verschoben …', async () => {
    const { g, on } = V.d, n = on.length;
    for (const id of on) { await moveTile(id, g); V.d.on = V.d.on.filter(x => x !== id); }
    remember(); shut(); if (!inGroup('').length) V.group = null; say(`${n} ${n === 1 ? 'Kachel' : 'Kacheln'} nach ${groupOf(g).name} verschoben`);
  }),
  sortfile() { V.sheet = 'movefile'; },
  domovefile(v) {
    const t = every().find(t => t.id === v), { file, name } = V.d, at = place();
    return work('Wird verschoben …', async () => {
      try { await Drive.move(file, t.folder); } catch (e) { if (e.status === 409) throw new GraphError(409, `In „${t.name}“ gibt es schon eine Datei mit dem Namen „${name}“`); throw e; }
      await loadFiles(t); await at.load();
      remember(); shut(); say(`Nach ${t.name} verschoben`);
    });
  },
  close() { if (V.busy) return; if (V.sheet === 'crop') { P.photo = null; if (P.pages.length) { V.sheet = 'pages'; return; } } if (V.sheet === 'pages') { V.sheet = 'askscan'; return; } if (V.sheet === 'askscan') { V.sheet = 'pages'; return; } if (V.sheet === 'put') { V.d.items.forEach(o => { o.name = clean(o.name) || o.source; }); keep(); } if (V.sheet === 'folders' && V.d.pick.back === 'setup') { V.sheet = null; return; } shut(); },
  year(v) { year = +v; V.group = null; shut(); remember(); (loading || Promise.resolve()).then(refresh); },
  addyear: v => work(`${v} wird angelegt …`, async () => {
    const from = year, to = +v, seen = new Map(), made = [];
    if (!C.years[to]) {
      await each(every().map((t, i) => [t, i]), 4, async ([t, i]) => { const path = yearPath(t, from, to); made[i] = { ...t, id: newId(), closed: false, path, folder: await Drive.path(path, seen) }; });
      const dirs = {}; for (const g of groups()) dirs[g.id] = await Drive.path(gpath(g, to), seen);
      await change(c => { c.years[to] ??= made; for (const g of c.groups || []) if (dirs[g.id]) g.folders = { ...g.folders, [to]: dirs[g.id] }; });
    }
    year = to; V.filter = 'alle'; shut(); say(`${to} ist angelegt`); await each(every(), 5, loadFiles); remember();
  }),
  suggest(v) { V.d.on[v] = !V.d.on[v]; },
  pickbase: () => openPicker([], 'setup'),
  setup: () => {
    const y = +V.d.year, base = V.d.base;
    if (!(y >= 2000 && y <= 2100)) { document.getElementById('sy').focus(); return; }
    V.error = '';
    return work('Ordner werden angelegt …', async () => {
      const seen = new Map(), pick = SUGGEST.filter((_, i) => V.d.on[i]), made = [];
      await Drive.path(`${base}/${y}`, seen);
      await each(pick.map((s, i) => [s, i]), 4, async ([s, i]) => { const path = `${base}/${y}/${slug(s[0])}`; made[i] = { id: newId(), name: s[0], icon: s[1], img: '', need: s[2], closed: false, path, folder: await Drive.path(path, seen) }; });
      if (!await Drive.load()) await Drive.save({ version: 1, base, years: { [y]: made } });
      year = y; V.d = {}; await refresh();
    });
  },
  new() { V.sheet = 'edit'; V.d = { name: '', icon: 'folder', img: '', hasNeed: false, need: 12, path: '', folder: '', g: V.group || '' }; },
  edit() { const t = cur(); V.sheet = 'edit'; V.d = { id: t.id, name: t.name, icon: t.icon, img: t.img, hasNeed: !!t.need, need: t.need || 12, path: t.path, folder: t.folder, g: gid(t) }; },
  icon(v) { V.d.icon = v; V.d.img = ''; }, need() { V.d.hasNeed = !V.d.hasNeed; },
  inc() { V.d.need = Math.min(999, (parseInt(V.d.need) || 0) + 1); }, dec() { V.d.need = Math.max(1, (parseInt(V.d.need) || 2) - 1); },
  folders: () => work('…', async () => {
    const at = []; let id = 'root';
    for (const name of (groupOf(V.d.g) ? gpath(groupOf(V.d.g)) : `${C.base}/${year}`).split('/')) { id = (await Drive.folder(id, name)).id; at.push({ id, name }); }
    openPicker(at, 'edit');
  }),
  into(v) { const p = V.d.pick; return openPicker([...p.at, p.list.find(x => x.id === v)], p.back); },
  upfolder() { const p = V.d.pick; if (p.at.length) return openPicker(p.at.slice(0, -1), p.back); V.sheet = p.back === 'setup' ? null : p.back; },
  mkdir: () => { const n = clean(V.d.nf || ''); if (!n) { document.getElementById('nf').focus(); return; } return work('Ordner wird angelegt …', async () => { const p = V.d.pick, f = await Drive.folder(p.at.length ? p.at[p.at.length - 1].id : 'root', n); V.d.nf = ''; openPicker([...p.at, { id: f.id, name: f.name }], p.back); }); },
  usefolder() { const p = V.d.pick, path = p.at.map(x => x.name).join('/'); if (p.back === 'setup') { V.d.base = path; V.sheet = null; } else { V.d.path = path; V.d.folder = p.at[p.at.length - 1].id; V.sheet = 'edit'; } },
  savetile: () => {
    const d = V.d, name = d.name.trim();
    if (!name) { document.getElementById('name').focus(); return; }
    return work('Wird gespeichert …', async () => {
      const path = d.path || auto(name, year, d.g), y = year, id = d.id || newId();
      if (!d.id && groupOf(d.g)) await groupFolder(groupOf(d.g));
      const v = { name, icon: d.icon, img: d.img, need: d.hasNeed ? Math.min(999, Math.max(1, parseInt(d.need) || 1)) : 0, path, folder: d.folder || await Drive.path(path) };
      await change(c => { const l = c.years[y], t = l.find(t => t.id === id); if (t) Object.assign(t, v); else l.push({ id, closed: false, g: d.g, ...v }); });
      if (d.id && d.g !== gid(every().find(t => t.id === id))) { await moveTile(id, d.g); V.group = d.g; }
      delete W[id]; await loadFiles(every().find(t => t.id === id)).catch(() => {});
      remember(); if (!d.id) V.filter = 'alle'; shut(); say(d.id ? 'Gespeichert' : 'Kachel angelegt');
    });
  },
  askdel() { V.sheet = 'askdel'; },
  del: () => work('Wird gelöscht …', async () => {
    const id = V.d.id, y = year, i = C.years[y].findIndex(t => t.id === id), t = C.years[y][i];
    await change(c => { c.years[y] = c.years[y].filter(x => x.id !== id); });
    V.tile = null; shut(); say(`${t.name} gelöscht`, () => change(c => { if (!c.years[y].some(x => x.id === id)) c.years[y].splice(i, 0, t); }));
  }),
  undo: () => { const f = toast && toast.undo; toast = null; return f && work('…', f); },
  closed: () => { const id = V.tile, y = year, to = !cur().closed; return work('…', () => change(c => { const t = c.years[y].find(t => t.id === id); if (t) t.closed = to; })); },
  recreate: () => { const t = cur(), y = year; return work('…', async () => { const folder = await Drive.path(t.path); await change(c => { const x = c.years[y].find(x => x.id === t.id); if (x) x.folder = folder; }); await loadFiles(cur()); }); },
  envoi(v) { const s = store.get('mail') || {}; V.sheet = 'envoi'; V.d = { g: v || (groups().length === 1 ? groups()[0].id : ''), to: s.to || '', sign: s.sign ?? C.sign ?? ((Auth.account && Auth.account.name) || ''), ask: false }; },
  envoig(v) { V.d.g = v; V.d.err = ''; },
  envoiback() { V.sheet = 'envoi'; V.d.err = ''; },
  preview() {
    const d = V.d, g = groupOf(d.g); d.to = d.to.trim();
    if (!g) { d.err = 'Bitte eine Hauptkachel wählen.'; return; }
    if (!/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>.]{2,}$/.test(d.to)) { d.err = 'Bitte eine gültige E-Mail-Adresse eingeben.'; return; }
    return work('Wird vorbereitet …', async () => {
      store.set('mail', { to: d.to, sign: d.sign });
      try { await Auth.token(false, true); } catch (e) { if (!(e instanceof NeedLogin)) throw e; d.ask = true; return; }
      const r = await gather(g);
      if (!r.list.length) throw new GraphError(404, `In „${g.name}“ liegen für ${year} noch keine Dateien`);
      const mine = inGroup(g.id), only = mine.reduce((a, t) => a + waiting(t.id).length, 0), open = mine.filter(t => !isDone(t)).length;
      Object.assign(d, r, { notes: [r.gone.length ? `Ordner fehlt in OneDrive: ${r.gone.join(', ')}.` : '', only ? `${only === 1 ? '1 Dokument liegt' : only + ' Dokumente liegen'} nur auf diesem iPhone und fehlen in der ZIP-Datei.` : '', open ? `${open} von ${mine.length} Kacheln ${open === 1 ? 'ist' : 'sind'} noch offen.` : ''].filter(Boolean) });
      V.sheet = 'envoi2';
    });
  },
  allowmail: () => { store.set('envoi', { at: Date.now(), g: V.d.g, to: V.d.to, sign: V.d.sign, year }); return work('Microsoft wird geöffnet …', () => Auth.allowMail()); },
  dispatch: () => work('ZIP wird erstellt …', async () => {
    const d = V.d, g = groupOf(d.g), step = t => { V.busy = t; draw(); }, name = `Documents ${clean(g.name)} ${year}`;
    let lock = null, zip = null;
    try { lock = await navigator.wakeLock.request('screen'); } catch {}
    try {
      const blob = await Zip.build(d.list.map(f => ({ path: `${name}/${f.path}`, read: () => Drive.bytes(f.id) })), (i, n) => step(`Datei ${i} von ${n} …`));
      step('ZIP wird hochgeladen …');
      zip = await Drive.upload(await Drive.path(`${C.base}/Versand`), name + '.zip', blob, x => step(`ZIP wird hochgeladen … ${Math.round(x * 100)} %`));
      step('E-Mail wird gesendet …');
      const link = await Drive.share(zip.id, HOURS), m = letter(d, link.url, link.until);
      try { await Drive.send({ subject: m.subject, body: { contentType: 'HTML', content: m.html }, toRecipients: [{ emailAddress: { address: d.to } }] }); }
      catch (e) {
        // Ohne Antwort ist offen, ob die Mail weg ist. Dann bleibt die ZIP-Datei liegen, damit der Link gilt.
        if (e.status === 0) { zip = null; throw new GraphError(1, 'Die Verbindung brach beim Senden ab. Sieh in Outlook unter „Gesendete Elemente“ nach, bevor du es noch einmal versuchst.'); }
        throw e instanceof GraphError ? new GraphError(1, `Die E-Mail wurde nicht gesendet. [${e.status}: ${e.message}]`) : e;
      }
      V.sheet = 'sent'; V.d = { to: d.to, until: link.until };
    } catch (e) { if (zip) await Drive.remove(zip.id).catch(() => {}); throw e; }
    finally { try { await lock.release(); } catch {} }
  }),
  file(v) { const f = place().list.find(f => f.id === v); if (!f) return; const ext = (/\.[^.\s]{1,8}$/.exec(f.name) || [''])[0]; V.sheet = 'file'; V.d = { file: v, name: f.name, ext, stem: f.name.slice(0, f.name.length - ext.length) }; },
  askfile() { V.sheet = 'askfile'; },
  rename() {
    const d = V.d, at = place(), stem = clean(d.stem), name = stem + d.ext;
    if (!stem) { document.getElementById('fname').focus(); return; }
    if (name === d.name) { shut(); draw(); return; }
    return work('Wird umbenannt …', async () => {
      try { await Drive.rename(d.file, name); } catch (e) { if (e.status === 409) throw new GraphError(409, `„${name}“ gibt es hier schon`); throw e; }
      await at.load(); remember(); shut(); say('Datei umbenannt');
    });
  },
  rmfile: () => { const at = place(), id = V.d.file; return work('Wird gelöscht …', async () => { await Drive.remove(id).catch(e => { if (e.status !== 404) throw e; }); await at.load(); remember(); shut(); say('In den OneDrive-Papierkorb verschoben'); }); },
  upload: () => { const l = V.d.items; return work(SENDING, () => send(l)); },
  send(v) { const l = v ? waiting(v) : O; V.error = ''; return work(SENDING, () => send(l)); },
  asklocal(v) { const o = O.find(o => o.key === v); if (!o) return; V.sheet = 'asklocal'; V.d = { key: v, name: o.name }; },
  async droplocal() { O = O.filter(o => o.key !== V.d.key); await keep(); shut(); draw(); }
};
app.addEventListener('click', async e => {
  const b = e.target.closest('[data-a]');
  if (!b || b.disabled || (V.busy && !['login', 'other'].includes(b.dataset.a))) return;
  const r = A[b.dataset.a](b.dataset.v);
  if (r instanceof Promise) await r; else if (!['setup', 'savetile', 'savegroup', 'mkdir', 'rename'].includes(b.dataset.a)) draw();
});
app.addEventListener('input', e => { const i = e.target; if (i.id === 'find') { V.find = i.value; return draw(); } if (i.dataset.k) V.d[i.dataset.k] = i.value; if (i.dataset.n) V.d.items[+i.dataset.n].name = i.value; });
document.getElementById('inputs').addEventListener('change', async e => {
  const i = e.target;
  if (i.type !== 'file' || !i.files.length) return;
  const list = [...i.files];
  if (!cur() && i.id !== 'ownimg') return;
  if (i.id === 'scan') return photoTaken(list[0]);
  if (i.id === 'ownimg') {
    try {
      const url = URL.createObjectURL(list[0]), im = new Image(); im.src = url; await im.decode();
      const c = document.createElement('canvas'), s = Math.min(im.width, im.height), x = c.getContext('2d'); c.width = c.height = 160;
      x.fillStyle = '#fff'; x.fillRect(0, 0, 160, 160); x.drawImage(im, (im.width - s) / 2, (im.height - s) / 2, s, s, 0, 0, 160, 160); URL.revokeObjectURL(url);
      V.d.img = c.toDataURL('image/jpeg', .85); V.d.err = '';
    } catch { V.d.err = 'Dieses Bild kann nicht gelesen werden. Bitte JPG oder PNG wählen.'; }
    return draw();
  }
  const items = [];
  for (const f of list) { try { const data = await f.arrayBuffer(); if (data.byteLength) items.push({ source: f.name, data }); } catch {} }
  if (!items.length) { V.error = 'Die Datei konnte nicht gelesen werden.'; return draw(); }
  await offer(items, items.length < list.length ? 'Eine Datei war leer und wurde ausgelassen.' : ''); draw();
});
addEventListener('keydown', e => { if (e.key === 'Escape' && V.sheet) { A.close(); draw(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden && C && !V.sheet && !V.busy && V.screen !== 'setup') refresh().then(resend); });
const resend = () => { const l = O.filter(o => o.go); if (l.length && C && !V.login && !V.error && !V.sheet && !V.busy) return work(SENDING, () => send(l)); };

(async () => {
  if (self !== window.top) return; // nicht in fremden Seiten eingebettet laufen
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  if (!CONFIG.clientId || !CONFIG.tenantId) { V.screen = 'config'; return draw(); }
  draw();
  try { await Auth.init(); } catch (e) { V.screen = 'login'; V.error = 'Anmeldung fehlgeschlagen: ' + (e.errorCode || e.message); return draw(); }
  if (!Auth.account) { V.screen = 'login'; V.error = Auth.problem; return draw(); }
  const c = store.get('cache');
  if (c && c.C && c.user === Auth.account.homeAccountId) { C = c.C; F = c.F || {}; year = c.year; V.screen = 'home'; draw(); }
  const s = await stash.get();
  if (s && s.items) O = s.items.map(o => ({ key: newId(), year: s.year, tile: s.tile, folder: '', path: '', err: '', tried: true, ...o }));
  await refresh();
  const g = await stash.get('seiten');
  if (g && g.pages && g.pages.length && C && (C.years[g.year] || []).some(t => t.id === g.tile)) { year = g.year; V.tile = g.tile; V.group = gid(cur()); P.pages = g.pages.map(pageOf); V.sheet = 'pages'; V.d = {}; draw(); }
  else await resend();
  // Zurück von der Erlaubnis für den Mailversand: dort weitermachen.
  const w = store.get('envoi'); localStorage.removeItem('bilan.envoi');
  if (w && Date.now() - w.at < 15 * 60000 && C && C.years[w.year] && groupOf(w.g) && !V.sheet && !V.login) {
    year = w.year; V.sheet = 'envoi'; V.d = { g: w.g, to: w.to, sign: w.sign, ask: !!Auth.mailProblem, err: Auth.mailProblem ? `Microsoft hat den Mailversand nicht erlaubt. [${Auth.mailProblem}]` : '' }; draw();
  }
})();
