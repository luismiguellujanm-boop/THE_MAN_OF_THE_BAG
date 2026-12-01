// ===== MUNDO TMB · motor de bloques (WebGL2, sin librerías) =====
// Mundo infinito por chunks de 16×16×96, terreno con ruido simplex, mallas con oclusión ambiental.
(function () {
  const CS = 16, CH = 96, WL = 28;                       // tamaño de chunk, altura, nivel del líquido tóxico
  const FX = 40, FZ = -36, FH = 36;                      // fábrica Radiación Feliz
  const LX = -34, LZ = 26;                               // lago tóxico cerca del inicio

  // ---------- bloques ----------
  // c: [arriba, lados, abajo]; glow: brilla; liquid: líquido; grass: lado con franja verde
  const BL = [];
  const def = (id, n, c, o = {}) => (BL[id] = Object.assign({ id, n, c: c.length === 1 ? [c[0], c[0], c[0]] : c, solid: !o.liquid }, o));
  def(1, "Pasto", ["#6FCF4A", "#9A6B3F", "#9A6B3F"], { grass: true });
  def(2, "Tierra", ["#9A6B3F"]);
  def(3, "Piedra", ["#9AA3AD"]);
  def(4, "Arena", ["#E8D49A"]);
  def(5, "Tronco", ["#C9A06A", "#7a5530", "#C9A06A"]);
  def(6, "Hojas", ["#3FA34D"]);
  def(7, "Bloque tóxico", ["#9DFF3C"], { glow: true });
  def(8, "Metal", ["#B7C0C9"]);
  def(9, "Barril", ["#2a2a2a", "#FFD23F", "#2a2a2a"]);
  def(10, "Bolsa", ["#D9B47A"]);
  def(11, "Tablones", ["#B98A52"]);
  def(12, "Roca dura", ["#4a4a52"]);
  def(13, "Líquido tóxico", ["#57e03a"], { liquid: true, glow: true });
  def(14, "Nube", ["#ffffff", "#eef3f8", "#dfe6ee"]);
  def(15, "Ladrillo", ["#b5523b"]);
  def(16, "Lana roja", ["#e23b4f"]);
  def(17, "Lana azul", ["#2a6fd6"]);
  def(18, "Lana amarilla", ["#ffd400"]);
  def(19, "Lana blanca", ["#f2f2f2"]);
  def(20, "Lana negra", ["#2b2b33"]);
  def(21, "Lana rosada", ["#ff9ec9"]);
  def(22, "Lana celeste", ["#96B9CF"]);
  def(23, "Vidrio verde", ["#c8ffb0"], { glow: true });
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
  for (const b of BL) if (b) b.rgb = b.c.map(hex);
  const isSolid = (id) => id > 0 && BL[id].solid;

  // ---------- ruido simplex 2D con semilla ----------
  function makeNoise(seed) {
    const perm = Array.from({ length: 256 }, (_, i) => i);
    let s = (seed >>> 0) || 1;
    const r = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (let i = 255; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [perm[i], perm[j]] = [perm[j], perm[i]]; }
    const p = new Uint8Array(512); for (let i = 0; i < 512; i++) p[i] = perm[i & 255];
    const G = [[1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0], [0, 1], [0, -1]];
    const F2 = 0.5 * (Math.sqrt(3) - 1), G2 = (3 - Math.sqrt(3)) / 6;
    return (xin, yin) => {
      const sk = (xin + yin) * F2, i = Math.floor(xin + sk), j = Math.floor(yin + sk), t = (i + j) * G2;
      const x0 = xin - (i - t), y0 = yin - (j - t), i1 = x0 > y0 ? 1 : 0, j1 = x0 > y0 ? 0 : 1;
      const x1 = x0 - i1 + G2, y1 = y0 - j1 + G2, x2 = x0 - 1 + 2 * G2, y2 = y0 - 1 + 2 * G2, ii = i & 255, jj = j & 255;
      let n = 0, tt;
      tt = 0.5 - x0 * x0 - y0 * y0; if (tt > 0) { const g = G[p[ii + p[jj]] & 7]; tt *= tt; n += tt * tt * (g[0] * x0 + g[1] * y0); }
      tt = 0.5 - x1 * x1 - y1 * y1; if (tt > 0) { const g = G[p[ii + i1 + p[jj + j1]] & 7]; tt *= tt; n += tt * tt * (g[0] * x1 + g[1] * y1); }
      tt = 0.5 - x2 * x2 - y2 * y2; if (tt > 0) { const g = G[p[ii + 1 + p[jj + 1]] & 7]; tt *= tt; n += tt * tt * (g[0] * x2 + g[1] * y2); }
      return 70 * n;
    };
  }
  const fbm = (N, x, z, o) => { let a = 1, f = 1, s = 0, t = 0; for (let i = 0; i < o; i++) { s += N(x * f, z * f) * a; t += a; a *= 0.5; f *= 2; } return s / t; };
  const hash = (x, z, seed) => { let h = (Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 1442695041)) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };

  // ---------- mundo ----------
  function World(seed, cambios) {
    this.seed = seed; this.N1 = makeNoise(seed); this.N2 = makeNoise(seed + 77); this.N3 = makeNoise(seed + 991);
    this.chunks = new Map(); this.cambios = cambios || {};
  }
  World.prototype.altura = function (x, z) {
    let h = 31 + fbm(this.N1, x * 0.007, z * 0.007, 4) * 9 + this.N2(x * 0.035, z * 0.035) * 2.5;
    const m = Math.max(0, fbm(this.N3, x * 0.0035, z * 0.0035, 3) * 1.5 - 0.25);
    h += Math.pow(m, 1.6) * 48;
    // terreno plano alrededor de la fábrica
    const df = Math.max(Math.abs(x - FX) - 12, Math.abs(z - FZ) - 10, 0), wf = Math.max(0, 1 - df / 12);
    h = h * (1 - wf) + FH * wf;
    // hondonada del lago tóxico
    const dl = Math.hypot(x - LX, z - LZ), wl = Math.max(0, 1 - dl / 16);
    h -= wl * wl * 12;
    // zona de inicio suave
    const ds = Math.hypot(x, z), ws = Math.max(0, 1 - ds / 14);
    h = h * (1 - ws) + 33 * ws;
    return Math.max(2, Math.min(CH - 12, Math.floor(h)));
  };
  World.prototype.generar = function (cx, cz) {
    const d = new Uint8Array(CS * CS * CH), x0 = cx * CS, z0 = cz * CS;
    const idx = (x, y, z) => (y * CS + z) * CS + x;
    const H = new Int16Array(CS * CS);
    for (let z = 0; z < CS; z++) for (let x = 0; x < CS; x++) {
      const wx = x0 + x, wz = z0 + z, h = this.altura(wx, wz); H[z * CS + x] = h;
      const arena = h <= WL + 1;
      for (let y = 0; y < CH; y++) {
        let id = 0;
        if (y === 0) id = 12;
        else if (y < h - 3) id = 3;
        else if (y < h) id = arena ? 4 : 2;
        else if (y === h) id = arena ? 4 : h > 66 ? 3 : 1;
        else if (y <= WL) id = 13;
        if (id) d[idx(x, y, z)] = id;
      }
      // nubes
      if (fbm(this.N2, wx * 0.02 + 300, wz * 0.02, 2) > 0.38) { d[idx(x, 86, z)] = 14; if (fbm(this.N1, wx * 0.05, wz * 0.05 + 50, 1) > 0.1) d[idx(x, 87, z)] = 14; }
    }
    const put = (wx, y, wz, id, soloAire) => {
      const x = wx - x0, z = wz - z0;
      if (x < 0 || z < 0 || x >= CS || z >= CS || y < 1 || y >= CH) return;
      if (soloAire && d[idx(x, y, z)] && d[idx(x, y, z)] !== 13) return;
      d[idx(x, y, z)] = id;
    };
    // árboles (se generan también desde las columnas vecinas para que crucen el borde)
    for (let wz = z0 - 3; wz < z0 + CS + 3; wz++) for (let wx = x0 - 3; wx < x0 + CS + 3; wx++) {
      if (hash(wx, wz, this.seed) > 0.013) continue;
      const lx = wx - x0, lz = wz - z0;
      const h = lx >= 0 && lz >= 0 && lx < CS && lz < CS ? H[lz * CS + lx] : this.altura(wx, wz);
      if (h <= WL + 1 || h > 60) continue;
      if (Math.abs(wx - FX) < 16 && Math.abs(wz - FZ) < 14) continue;
      if (Math.hypot(wx, wz) < 5) continue;
      const th = 4 + Math.floor(hash(wz, wx, this.seed) * 3);
      for (let y = h + 1; y <= h + th; y++) put(wx, y, wz, 5);
      for (let dy = -2; dy <= 1; dy++) {
        const r = dy >= 0 ? 1 : 2;
        for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
          if (Math.abs(dx) === r && Math.abs(dz) === r && (dy === 1 || hash(wx + dx, wz + dz + dy, this.seed) < 0.5)) continue;
          put(wx + dx, h + th + dy, wz + dz, 6, true);
        }
      }
      put(wx, h + th + 2, wz, 6, true);
    }
    // fábrica Radiación Feliz
    if (x0 - 2 < FX + 14 && x0 + CS + 2 > FX - 14 && z0 - 2 < FZ + 12 && z0 + CS + 2 > FZ - 12) this.fabrica(put);
    // cambios guardados del jugador
    const ch = this.cambios[cx + "," + cz];
    if (ch) for (const k in ch) d[+k] = ch[k];
    return d;
  };
  World.prototype.fabrica = function (put) {
    const x0 = FX - 9, x1 = FX + 9, z0 = FZ - 7, z1 = FZ + 7, top = FH + 10;
    for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
      put(x, FH, z, 8);
      for (let y = FH + 1; y < top; y++) {
        const borde = x === x0 || x === x1 || z === z0 || z === z1;
        put(x, y, z, borde ? ((y === FH + 5 || y === FH + 6) && (x + z) % 3 === 0 ? 23 : 8) : 0);
      }
      put(x, top, z, 8);
    }
    for (let x = FX - 1; x <= FX + 1; x++) for (let y = FH + 1; y <= FH + 3; y++) put(x, y, z1, 0);
    for (let x = FX - 2; x <= FX + 2; x++) put(x, FH + 4, z1, 10);
    for (let y = FH + 1; y <= FH + 4; y++) { put(FX - 2, y, z1, 10); put(FX + 2, y, z1, 10); }
    for (const [cx, cz] of [[FX - 5, FZ - 3], [FX + 4, FZ - 3]]) {
      for (let y = top + 1; y <= top + 14; y++) for (let dx = 0; dx < 2; dx++) for (let dz = 0; dz < 2; dz++) put(cx + dx, y, cz + dz, y % 4 === 0 ? 18 : 8);
      for (let dx = 0; dx < 2; dx++) for (let dz = 0; dz < 2; dz++) put(cx + dx, top + 15, cz + dz, 7);
    }
    for (const [bx, bz] of [[FX + 11, FZ + 8], [FX + 12, FZ + 8], [FX + 11, FZ + 9], [FX - 11, FZ + 5], [FX - 12, FZ + 6], [FX + 11, FZ + 8]]) {
      put(bx, FH + 1, bz, 9);
    }
    put(FX + 11, FH + 2, FZ + 8, 9);
    for (let x = FX - 6; x <= FX + 6; x += 4) for (let z = FZ - 4; z <= FZ + 4; z += 4) put(x, FH + 1, z, 9);
    put(FX, FH + 1, FZ, 7); put(FX, FH + 2, FZ, 7);
  };

  World.prototype.chunk = (cx, cz) => null;
  World.prototype.get = function (x, y, z) {
    if (y < 0) return 12; if (y >= CH) return 0;
    const cx = Math.floor(x / CS), cz = Math.floor(z / CS), c = this.chunks.get(cx + "," + cz);
    if (!c || !c.data) return -1;
    return c.data[(y * CS + (z - cz * CS)) * CS + (x - cx * CS)];
  };
  World.prototype.set = function (x, y, z, id) {
    if (y < 1 || y >= CH) return false;
    const cx = Math.floor(x / CS), cz = Math.floor(z / CS), k = cx + "," + cz, c = this.chunks.get(k);
    if (!c || !c.data) return false;
    const lx = x - cx * CS, lz = z - cz * CS, i = (y * CS + lz) * CS + lx;
    c.data[i] = id; c.dirty = true;
    (this.cambios[k] = this.cambios[k] || {})[i] = id;
    // vecinos en el borde
    if (lx === 0) this.marcar(cx - 1, cz); if (lx === CS - 1) this.marcar(cx + 1, cz);
    if (lz === 0) this.marcar(cx, cz - 1); if (lz === CS - 1) this.marcar(cx, cz + 1);
    return true;
  };
  World.prototype.marcar = function (cx, cz) { const c = this.chunks.get(cx + "," + cz); if (c) c.dirty = true; };
  World.prototype.alturaSuelo = function (x, z) {
    for (let y = CH - 1; y > 0; y--) { const id = this.get(x, y, z); if (id > 0 && id !== 14 && BL[id].solid) return y; }
    return this.altura(x, z);
  };

  // ---------- caras de los cubos ----------
  const FACES = [
    { n: [1, 0, 0], v: [[1, 0, 0], [1, 0, 1], [1, 1, 1], [1, 1, 0]], s: 0.8, k: 1 },
    { n: [-1, 0, 0], v: [[0, 0, 1], [0, 0, 0], [0, 1, 0], [0, 1, 1]], s: 0.8, k: 1 },
    { n: [0, 0, 1], v: [[1, 0, 1], [0, 0, 1], [0, 1, 1], [1, 1, 1]], s: 0.66, k: 1 },
    { n: [0, 0, -1], v: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], s: 0.66, k: 1 },
    { n: [0, 1, 0], v: [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]], s: 1.0, k: 0 },
    { n: [0, -1, 0], v: [[0, 0, 1], [1, 0, 1], [1, 0, 0], [0, 0, 0]], s: 0.5, k: 2 },
  ];
  const UV = [[0, 0], [1, 0], [1, 1], [0, 1]];

  // Constructor de mallas reutilizable (16 bytes por vértice)
  function Builder(maxQuads) {
    this.buf = new ArrayBuffer(maxQuads * 4 * 16); this.i16 = new Int16Array(this.buf); this.f32 = null;
    this.u8 = new Uint8Array(this.buf); this.n = 0; this.max = maxQuads;
  }
  Builder.prototype.reset = function () { this.n = 0; };
  Builder.prototype.quad = function (x, y, z, f, rgb, flag, light) {
    if (this.n >= this.max) return;
    const F = FACES[f];
    for (let k = 0; k < 4; k++) {
      const vi = this.n * 4 + k, o = vi * 16, c = F.v[k];
      this.i16[o / 2] = x + c[0]; this.i16[o / 2 + 1] = y + c[1]; this.i16[o / 2 + 2] = z + c[2];
      this.u8[o + 8] = rgb[0]; this.u8[o + 9] = rgb[1]; this.u8[o + 10] = rgb[2]; this.u8[o + 11] = flag;
      this.u8[o + 12] = UV[k][0] * 255; this.u8[o + 13] = UV[k][1] * 255; this.u8[o + 14] = Math.round(light[k] * 255); this.u8[o + 15] = 0;
    }
    this.n++;
  };

  const opaco = new Builder(40000), liquido = new Builder(12000);
  function mallaChunk(world, c) {
    opaco.reset(); liquido.reset();
    const d = c.data, x0 = c.cx * CS, z0 = c.cz * CS;
    const getL = (x, y, z) => {
      if (y < 0) return 12; if (y >= CH) return 0;
      if (x >= 0 && z >= 0 && x < CS && z < CS) return d[(y * CS + z) * CS + x];
      const v = world.get(x0 + x, y, z0 + z); return v < 0 ? 0 : v;
    };
    const op = (id) => id > 0 && BL[id].solid;
    const light = [0, 0, 0, 0];
    for (let y = 0; y < CH; y++) for (let z = 0; z < CS; z++) for (let x = 0; x < CS; x++) {
      const id = d[(y * CS + z) * CS + x]; if (!id) continue;
      const B = BL[id];
      for (let f = 0; f < 6; f++) {
        const F = FACES[f], nx = x + F.n[0], ny = y + F.n[1], nz = z + F.n[2], nb = getL(nx, ny, nz);
        if (B.liquid) { if (nb !== 0) continue; }
        else if (nb && (BL[nb].solid)) continue;
        // oclusión ambiental por vértice
        for (let k = 0; k < 4; k++) {
          const c = F.v[k];
          let ao = 3;
          if (!B.liquid && !B.glow) {
            const ax = [0, 1, 2].filter((a) => F.n[a] === 0);
            const s1 = [0, 0, 0], s2 = [0, 0, 0];
            s1[ax[0]] = c[ax[0]] ? 1 : -1; s2[ax[1]] = c[ax[1]] ? 1 : -1;
            const a = op(getL(nx + s1[0], ny + s1[1], nz + s1[2])), b = op(getL(nx + s2[0], ny + s2[1], nz + s2[2]));
            const cc = op(getL(nx + s1[0] + s2[0], ny + s1[1] + s2[1], nz + s1[2] + s2[2]));
            ao = a && b ? 0 : 3 - (a + b + cc);
          }
          light[k] = F.s * (0.55 + 0.15 * ao);
        }
        const rgb = B.rgb[F.k];
        const flag = B.liquid ? 192 : B.glow ? 64 : B.grass && F.k === 1 ? 128 : 0;
        (B.liquid ? liquido : opaco).quad(x, y, z, f, rgb, flag, light);
      }
    }
    return [opaco, liquido];
  }

  // ---------- modelo voxel (TMB) ----------
  // vox: Map "x,y,z" -> [r,g,b]; devuelve un Builder en coordenadas de voxel
  function mallaModelo(vox, filtro) {
    const b = new Builder(20000);
    const has = (x, y, z) => vox.has(x + "," + y + "," + z);
    for (const [k, rgb] of vox) {
      const [x, y, z] = k.split(",").map(Number);
      if (filtro && !filtro(x, y, z)) continue;
      for (let f = 0; f < 6; f++) {
        const F = FACES[f]; if (has(x + F.n[0], y + F.n[1], z + F.n[2])) continue;
        const l = F.s * 0.95; b.quad(x, y, z, f, rgb, 0, [l, l, l, l]);
      }
    }
    return b;
  }

  window.MundoMotor = { CS, CH, WL, BL, FX, FZ, FH, LX, LZ, World, mallaChunk, mallaModelo, isSolid, hex, Builder, FACES };
})();
