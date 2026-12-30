// Dokument-Scan aus einem Kamerafoto: Blattränder finden, entzerren, Papier aufhellen, PDF schreiben.
// Läuft vollständig auf dem Gerät, ohne fremde Bibliothek.
const Scan = {
  canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; },

  async photo(file, max = 4032) {
    const url = URL.createObjectURL(file);
    try {
      const im = new Image(); im.src = url; await im.decode();
      const k = Math.min(1, max / Math.max(im.naturalWidth, im.naturalHeight));
      const c = this.canvas(Math.round(im.naturalWidth * k), Math.round(im.naturalHeight * k));
      c.getContext('2d', { willReadFrequently: true }).drawImage(im, 0, 0, c.width, c.height);
      return c;
    } finally { URL.revokeObjectURL(url); }
  },
  rotate(c) {
    const o = this.canvas(c.height, c.width), x = o.getContext('2d', { willReadFrequently: true });
    x.translate(o.width, 0); x.rotate(Math.PI / 2); x.drawImage(c, 0, 0); return o;
  },

  // Sucht das größte Viereck, dessen vier Seiten auf deutlichen Kanten liegen (Hough-Geraden).
  // Ergebnis: Ecken oben links, oben rechts, unten rechts, unten links in Bildpixeln.
  detect(c) {
    const k = 360 / Math.max(c.width, c.height), W = Math.round(c.width * k), H = Math.round(c.height * k);
    const s = this.canvas(W, H), x = s.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, W, H);
    const px = x.getImageData(0, 0, W, H).data, n = W * H;
    const mag = new Float32Array(n), dir = new Float32Array(n);
    const blur = a => { const t = new Float32Array(n), o = new Float32Array(n), K = [1, 4, 6, 4, 1];
      for (let y = 0; y < H; y++) for (let i = 0; i < W; i++) { let v = 0; for (let d = -2; d < 3; d++) v += K[d + 2] * a[y * W + Math.min(W - 1, Math.max(0, i + d))]; t[y * W + i] = v / 16; }
      for (let y = 0; y < H; y++) for (let i = 0; i < W; i++) { let v = 0; for (let d = -2; d < 3; d++) v += K[d + 2] * t[Math.min(H - 1, Math.max(0, y + d)) * W + i]; o[y * W + i] = v / 16; }
      return o; };
    for (let ch = 0; ch < 3; ch++) {
      let g = new Float32Array(n); for (let i = 0; i < n; i++) g[i] = px[i * 4 + ch]; g = blur(blur(g));
      for (let y = 1; y < H - 1; y++) for (let i = 1; i < W - 1; i++) {
        const p = y * W + i, gx = g[p + 1 - W] + 2 * g[p + 1] + g[p + 1 + W] - g[p - 1 - W] - 2 * g[p - 1] - g[p - 1 + W], gy = g[p + W - 1] + 2 * g[p + W] + g[p + W + 1] - g[p - W - 1] - 2 * g[p - W] - g[p - W + 1], m = Math.hypot(gx, gy);
        if (m > mag[p]) { mag[p] = m; dir[p] = Math.atan2(gy, gx); }
      }
    }
    // Nur Kantenmitten behalten
    const edge = new Uint8Array(n), vals = [];
    for (let y = 1; y < H - 1; y++) for (let i = 1; i < W - 1; i++) {
      const p = y * W + i, m = mag[p]; if (m < 4) continue;
      const dx = Math.round(Math.cos(dir[p])), dy = Math.round(Math.sin(dir[p]));
      if (m >= mag[p + dy * W + dx] && m >= mag[p - dy * W - dx]) { edge[p] = 1; vals.push(m); }
    }
    vals.sort((a, b) => a - b);
    const cut = Math.max(5, (vals[Math.floor(vals.length * .5)] || 0) * .3);
    const T = 180, R = Math.ceil(Math.hypot(W, H)), acc = new Float32Array(T * (2 * R + 1)), cos = [], sin = [];
    for (let t = 0; t < T; t++) { cos[t] = Math.cos(t * Math.PI / T); sin[t] = Math.sin(t * Math.PI / T); }
    for (let y = 1; y < H - 1; y++) for (let i = 1; i < W - 1; i++) {
      const p = y * W + i; if (!edge[p] || mag[p] < cut) { edge[p] = 0; continue; }
      const t0 = Math.round(((dir[p] + Math.PI) % Math.PI) * T / Math.PI);
      for (let d = -4; d <= 4; d++) { const t = (t0 + d + T) % T; acc[t * (2 * R + 1) + Math.round(i * cos[t] + y * sin[t]) + R]++; }
    }
    const pick = ok => { const out = [], a = acc.slice(), S = 2 * R + 1, min = Math.min(W, H) * .12;
      while (out.length < 44) {
        let b = min, bi = -1;
        for (let t = 0; t < T; t++) if (ok(t)) for (let r = 0; r < S; r++) if (a[t * S + r] > b) { b = a[t * S + r]; bi = t * S + r; }
        if (bi < 0) break;
        const t = Math.floor(bi / S), r = bi % S - R; out.push([t, r]);
        for (let d = -7; d <= 7; d++) { let u = t + d, q = r; if (u < 0) { u += T; q = -r; } else if (u >= T) { u -= T; q = -r; } for (let e = -5; e <= 5; e++) { const z = q + e + R; if (z >= 0 && z < S) a[u * S + z] = 0; } }
      }
      // Die stärksten Geraden, dazu die äußersten: Tabellenlinien dürfen den Blattrand nicht verdrängen.
      const pos = ([t, r]) => ok(90) ? (r - W / 2 * cos[t]) / sin[t] : (r - H / 2 * sin[t]) / cos[t], far = [...out].sort((a, b) => pos(a) - pos(b));
      return [...new Set([...out.slice(0, 14), ...far.slice(0, 5), ...far.slice(-5)])]; };
    const upright = pick(t => t < 45 || t >= 135), level = pick(t => t >= 45 && t < 135);
    const cross = (a, b) => { const d = cos[a[0]] * sin[b[0]] - sin[a[0]] * cos[b[0]]; return Math.abs(d) < .2 ? null : [(a[1] * sin[b[0]] - sin[a[0]] * b[1]) / d, (cos[a[0]] * b[1] - a[1] * cos[b[0]]) / d]; };
    let power = 0;
    const support = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.max(8, Math.round(L / 2)), nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L; let hit = 0, all = 0; power = 0;
      for (let j = 1; j < m; j++) { const X = a[0] + (b[0] - a[0]) * j / m, Y = a[1] + (b[1] - a[1]) * j / m; if (X < 1 || Y < 1 || X > W - 2 || Y > H - 2) continue; all++;
        for (let d = -2; d <= 2; d++) { const p = Math.round(Y + ny * d) * W + Math.round(X + nx * d); if (edge[p] && Math.abs(Math.cos(dir[p]) * nx + Math.sin(dir[p]) * ny) > .85) { hit++; power += Math.min(1, mag[p] / 60); break; } } }
      power /= all || 1; return all < m * .5 ? 0 : hit / all; };
    // Hinter einer echten Blattecke geht die Kante nicht weiter, eine Tisch- oder Tabellenlinie schon.
    const beyond = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]), l = Math.max(8, L * .12), q = [b[0] + (b[0] - a[0]) / L * l, b[1] + (b[1] - a[1]) / L * l], s = [b[0] + (b[0] - a[0]) / L * 4, b[1] + (b[1] - a[1]) / L * 4]; const v = support(s, q); return v > .75 ? v : 0; };
    let best = null, top = 0;
    for (let i = 0; i < upright.length; i++) for (let j = i + 1; j < upright.length; j++) for (let a = 0; a < level.length; a++) for (let b = a + 1; b < level.length; b++) {
      const q = [cross(upright[i], level[a]), cross(upright[j], level[a]), cross(upright[j], level[b]), cross(upright[i], level[b])];
      if (q.some(p => !p || p[0] < -W * .06 || p[1] < -H * .06 || p[0] > W * 1.06 || p[1] > H * 1.06)) continue;
      const o = this.order(q), area = this.area(o) / n; if (area < .12 || !this.convex(o)) continue;
      const sides = []; let force = 0; for (let z = 0; z < 4; z++) { const v = support(o[z], o[(z + 1) % 4]); if (v < .5) break; sides.push(v); force += power / 4; }
      if (sides.length < 4) continue;
      const low = Math.min(...sides), len = z => Math.hypot(o[z][0] - o[(z + 1) % 4][0], o[z][1] - o[(z + 1) % 4][1]), u = len(0) + len(2), v = len(1) + len(3), ratio = Math.max(u, v) / Math.min(u, v);
      let score = Math.pow(sides.reduce((a, b) => a + b) / 4 * .6 + low * .4, 2) * Math.pow(area, .4) * (1 + .2 * Math.exp(-Math.pow((ratio - 1.414) / .1, 2)));
      if (score * (.35 + force) <= top) continue;
      let on = 0; for (let z = 0; z < 4; z++) on += beyond(o[z], o[(z + 1) % 4]) + beyond(o[(z + 1) % 4], o[z]);
      score *= (.35 + force) * (1 - .5 * on / 8);
      if (score > top) { top = score; best = o; }
    }
    if (!best || top < .46) return null; // unsicher: lieber nichts vorschlagen als falsch abschneiden
    return best.map(p => [Math.min(c.width, Math.max(0, (p[0] + .5) / k)), Math.min(c.height, Math.max(0, (p[1] + .5) / k))]);
  },
  order(q) {
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    const r = [...q].sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
    let i = 0; r.forEach((p, j) => { if (p[0] + p[1] < r[i][0] + r[i][1]) i = j; });
    return [...r.slice(i), ...r.slice(0, i)];
  },
  area: q => Math.abs(q.reduce((s, p, i) => { const r = q[(i + 1) % 4]; return s + p[0] * r[1] - r[0] * p[1]; }, 0)) / 2,
  convex(q) { let s = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4], z = Math.sign((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0])); if (!z || (s && z !== s)) return false; s = z; } return true; },

  // Entzerrt das Viereck zu einem Rechteck.
  warp(c, q, max = 3508) {
    const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let w = Math.max(len(q[0], q[1]), len(q[3], q[2])), h = Math.max(len(q[0], q[3]), len(q[1], q[2]));
    const ratio = Math.max(w, h) / Math.min(w, h); // knapp an A4? Dann genau A4.
    if (ratio > 1.3 && ratio < 1.53) { if (h > w) w = h / Math.SQRT2; else h = w / Math.SQRT2; }
    const k = Math.min(1, max / Math.max(w, h)); w = Math.max(16, Math.round(w * k)); h = Math.max(16, Math.round(h * k));
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q, dx1 = x1 - x2, dx2 = x3 - x2, sx = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, sy = y0 - y1 + y2 - y3, D = dx1 * dy2 - dx2 * dy1;
    const g = (sx * dy2 - dx2 * sy) / D, e = (dx1 * sy - sx * dy1) / D, a = x1 - x0 + g * x1, b = x3 - x0 + e * x3, d = y1 - y0 + g * y1, f = y3 - y0 + e * y3;
    const S = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data, SW = c.width, SH = c.height;
    const o = this.canvas(w, h), ox = o.getContext('2d', { willReadFrequently: true }), im = ox.createImageData(w, h), O = im.data;
    for (let y = 0, p = 0; y < h; y++) { const v = (y + .5) / h; for (let x = 0; x < w; x++, p += 4) {
      const u = (x + .5) / w, z = g * u + e * v + 1, X = Math.min(SW - 1.001, Math.max(0, (a * u + b * v + x0) / z - .5)), Y = Math.min(SH - 1.001, Math.max(0, (d * u + f * v + y0) / z - .5));
      const xi = X | 0, yi = Y | 0, fx = X - xi, fy = Y - yi, i = (yi * SW + xi) * 4, r = i + SW * 4;
      for (let ch = 0; ch < 3; ch++) O[p + ch] = (S[i + ch] * (1 - fx) + S[i + 4 + ch] * fx) * (1 - fy) + (S[r + ch] * (1 - fx) + S[r + 4 + ch] * fx) * fy;
      O[p + 3] = 255;
    } }
    ox.putImageData(im, 0, 0); return o;
  },

  // Gleicht Schatten aus und macht das Papier weiß. Farben (Stempel, Logos) bleiben erhalten.
  whiten(c) {
    const o = [0, 0, 0], w = c.width, h = c.height, x = c.getContext('2d', { willReadFrequently: true }), im = x.getImageData(0, 0, w, h), P = im.data, B = Math.max(24, Math.round(Math.max(w, h) / 36)), gw = Math.ceil(w / B), gh = Math.ceil(h / B);
    const grid = [0, 1, 2].map(ch => { const g = new Float32Array(gw * gh), hist = new Uint32Array(256);
      for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) { hist.fill(0); let n = 0;
        for (let y = gy * B; y < Math.min(h, gy * B + B); y += 2) for (let i = gx * B; i < Math.min(w, gx * B + B); i += 2) { hist[P[(y * w + i) * 4 + ch]]++; n++; }
        let v = 255, s = 0; while (v > 0 && (s += hist[v]) < n * .15) v--; g[gy * gw + gx] = v; }
      return g; });
    // Dunkle Felder (Bilder, Balken) aus der hellen Umgebung ableiten, dann glätten
    const near = (g, R, f) => { const o = new Float32Array(g.length); for (let y = 0; y < gh; y++) for (let i = 0; i < gw; i++) { const l = []; for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { const X = i + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < gw && Y < gh) l.push(g[Y * gw + X]); } o[y * gw + i] = f(l); } return o; };
    const bg = grid.map(g => near(near(g, 2, l => l.sort((a, b) => a - b)[Math.floor(l.length * .8)]), 1, l => l.reduce((a, b) => a + b) / l.length));
    // Dunkelster Ton je Feld: blasse Schrift wird stärker angehoben als kräftige.
    const ink = near(Float32Array.from(grid[1], (_, z) => { const gx = z % gw, gy = z / gw | 0, l = []; for (let y = gy * B; y < Math.min(h, gy * B + B); y += 2) for (let i = gx * B; i < Math.min(w, gx * B + B); i += 2) l.push(P[(y * w + i) * 4 + 1]); l.sort((a, b) => a - b); return Math.min(.45, Math.max(.14, l[Math.floor(l.length * .02)] / Math.max(40, bg[1][z]) - .08)); }), 1, l => l.reduce((a, b) => a + b) / l.length);
    for (let y = 0, p = 0; y < h; y++) { const Y = Math.min(gh - 1.001, Math.max(0, (y + .5) / B - .5)), yi = Y | 0, fy = Y - yi, y2 = Math.min(gh - 1, yi + 1);
      for (let i = 0; i < w; i++, p += 4) { const X = Math.min(gw - 1.001, Math.max(0, (i + .5) / B - .5)), xi = X | 0, fx = X - xi, x2 = Math.min(gw - 1, xi + 1);
        const d = (ink[yi * gw + xi] * (1 - fx) + ink[yi * gw + x2] * fx) * (1 - fy) + (ink[y2 * gw + xi] * (1 - fx) + ink[y2 * gw + x2] * fx) * fy;
        for (let ch = 0; ch < 3; ch++) { const g = bg[ch], b = (g[yi * gw + xi] * (1 - fx) + g[yi * gw + x2] * fx) * (1 - fy) + (g[y2 * gw + xi] * (1 - fx) + g[y2 * gw + x2] * fx) * fy; o[ch] = P[p + ch] / Math.max(40, b); }
        // Papierrauschen wird weiß, graue Töne werden neutral, Farbe (Stempel, Unterschrift) bleibt.
        const m = (o[0] + o[1] + o[2]) / 3, hue = Math.max(o[0], o[1], o[2]) - Math.min(o[0], o[1], o[2]), keep = Math.min(1, Math.max(0, (hue - .07) / .08));
        for (let ch = 0; ch < 3; ch++) { const v = Math.min(1, Math.max(0, (m + (o[ch] - m) * keep - d) / (.91 - d))); P[p + ch] = 255 * Math.pow(v, 1.4); }
      } }
    // Dunkle Streifen vom Untergrund am Seitenrand entfernen
    const strip = (start, step, max) => { for (let j = 0, p = start; j < max && P[p] + P[p + 1] + P[p + 2] < 600; j++, p += step) P[p] = P[p + 1] = P[p + 2] = 255; }, mw = Math.round(w * .015), mh = Math.round(h * .012);
    for (let y = 0; y < h; y++) { strip(y * w * 4, 4, mw); strip((y * w + w - 1) * 4, -4, mw); }
    for (let i = 0; i < w; i++) { strip(i * 4, w * 4, mh); strip(((h - 1) * w + i) * 4, -w * 4, mh); }
    x.putImageData(im, 0, 0); return c;
  },
  jpeg(c, q = .82) { return new Promise((ok, no) => c.toBlob(b => b ? b.arrayBuffer().then(ok, no) : no(new Error('Bild zu groß')), 'image/jpeg', q)); },

  // Seiten: [{ jpg: ArrayBuffer, w, h }]. Hochformat wird A4 breit, Querformat A4 quer.
  pdf(pages) {
    const enc = new TextEncoder(), parts = [], at = []; let size = 0;
    const put = d => { const b = typeof d === 'string' ? enc.encode(d) : new Uint8Array(d); parts.push(b); size += b.length; };
    const obj = (i, ...d) => { at[i] = size; put(`${i} 0 obj\n`); d.forEach(put); put('\nendobj\n'); };
    put('%PDF-1.4\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
    obj(1, '<</Type/Catalog/Pages 2 0 R>>');
    obj(2, `<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`);
    pages.forEach((p, i) => {
      const n = 3 + i * 3, W = p.w > p.h ? 841.89 : 595.28, H = +(W * p.h / p.w).toFixed(2), s = `q ${W} 0 0 ${H} 0 0 cm /I Do Q`;
      obj(n, `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</XObject<</I ${n + 1} 0 R>>>>/Contents ${n + 2} 0 R>>`);
      obj(n + 1, `<</Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${p.jpg.byteLength}>>\nstream\n`, p.jpg, '\nendstream');
      obj(n + 2, `<</Length ${s.length}>>\nstream\n${s}\nendstream`);
    });
    const x = size, n = 3 + pages.length * 3;
    put(`xref\n0 ${n}\n0000000000 65535 f \n` + Array.from({ length: n - 1 }, (_, i) => String(at[i + 1]).padStart(10, '0') + ' 00000 n \n').join('') + `trailer\n<</Size ${n}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF\n`);
    const out = new Uint8Array(size); let o = 0; for (const b of parts) { out.set(b, o); o += b.length; } return out.buffer;
  }
};
