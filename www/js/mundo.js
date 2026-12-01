// ===== TMB CRAFT · juego de bloques (V1: modo creativo) =====
// PC: WASD moverse · mouse mirar · clic izq. romper · clic der. poner · Espacio saltar (2 veces = volar)
//     Shift bajar al volar · 1-9 / rueda elegir bloque · E inventario · V cámara · Esc pausa
// Celular: joystick a la izquierda · arrastrar a la derecha para mirar · botones Saltar/Romper/Poner/Volar
(function () {
  const M = MundoMotor, CS = M.CS, CH = M.CH, BL = M.BL;
  const VS = 1.8 / 46;                              // tamaño de un voxel del modelo de TMB
  const Mundo = {};
  let gl, cv, prog, lineProg, idxBuf, layer, hud = {}, W, rec, run = false, raf = 0, last = 0;
  let P, cam = { yaw: Math.PI, pitch: -0.2, modo: 0 }, keys = {}, touch = false;
  let t = 0.35, dia = 1, target = null, sel = 0, hot = [1, 2, 3, 11, 5, 6, 7, 10, 9], dist = 5, onExit = null;
  let dirtySave = false, saveT = 0, avisos = {}, tmbParts = null, picoFP = null, golpe = 0, phase = 0, holdBreak = 0, holdPlace = 0;
  const MOVIL = matchMedia("(pointer: coarse)").matches;
  const CAL = { baja: { r: 3, dpr: 1 }, media: { r: 4, dpr: 1.25 }, alta: { r: 6, dpr: 2 } };
  let calidad = Store.get("mundo_calidad", "auto"), RADIO = MOVIL ? 4 : 6, fpsAcc = 0, fpsN = 0, fpsT = 0, autoBajas = 0;
  function aplicarCalidad() {
    if (calidad !== "auto") RADIO = CAL[calidad].r; else RADIO = Math.min(RADIO, MOVIL ? 4 : 6);
    if (cv) resize();
  }
  function medirFps(dt) {
    if (calidad !== "auto" || pausa) return;
    fpsAcc += dt; fpsN++; fpsT += dt;
    if (fpsT < 4) return;
    const prom = fpsAcc / fpsN; fpsAcc = fpsN = fpsT = 0;
    if (prom > 1 / 38 && RADIO > 3) { RADIO--; autoBajas++; resize(); toast("Calidad ajustada para que vaya más fluido ⚙️"); }
  }

  // ---------- matemáticas ----------
  const m4 = {
    persp(f, a, n, fa) { const t = 1 / Math.tan(f / 2), o = new Float32Array(16); o[0] = t / a; o[5] = t; o[10] = (fa + n) / (n - fa); o[11] = -1; o[14] = 2 * fa * n / (n - fa); return o; },
    look(e, c, u) {
      let zx = e[0] - c[0], zy = e[1] - c[1], zz = e[2] - c[2], l = Math.hypot(zx, zy, zz); zx /= l; zy /= l; zz /= l;
      let xx = u[1] * zz - u[2] * zy, xy = u[2] * zx - u[0] * zz, xz = u[0] * zy - u[1] * zx; l = Math.hypot(xx, xy, xz); xx /= l; xy /= l; xz /= l;
      const yx = zy * xz - zz * xy, yy = zz * xx - zx * xz, yz = zx * xy - zy * xx;
      return new Float32Array([xx, yx, zx, 0, xy, yy, zy, 0, xz, yz, zz, 0, -(xx * e[0] + xy * e[1] + xz * e[2]), -(yx * e[0] + yy * e[1] + yz * e[2]), -(zx * e[0] + zy * e[1] + zz * e[2]), 1]);
    },
    mul(a, b) { const o = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + j] * b[i * 4 + k]; o[i * 4 + j] = s; } return o; },
    id() { const o = new Float32Array(16); o[0] = o[5] = o[10] = o[15] = 1; return o; },
    tr(x, y, z) { const o = m4.id(); o[12] = x; o[13] = y; o[14] = z; return o; },
    sc(s) { const o = m4.id(); o[0] = o[5] = o[10] = s; return o; },
    ry(a) { const o = m4.id(), c = Math.cos(a), s = Math.sin(a); o[0] = c; o[2] = -s; o[8] = s; o[10] = c; return o; },
    rx(a) { const o = m4.id(), c = Math.cos(a), s = Math.sin(a); o[5] = c; o[6] = s; o[9] = -s; o[10] = c; return o; },
  };

  // ---------- shaders ----------
  const VSH = `#version 300 es
  layout(location=0) in vec3 a_pos; layout(location=1) in vec4 a_col; layout(location=2) in vec4 a_ext;
  uniform mat4 u_vp, u_model; uniform vec3 u_cam;
  out vec3 v_col; out vec2 v_uv; out float v_light, v_flag, v_d; out vec3 v_w;
  void main(){ vec4 w=u_model*vec4(a_pos,1.0); v_w=w.xyz; gl_Position=u_vp*w; v_col=a_col.rgb; v_flag=a_col.a; v_uv=a_ext.xy; v_light=a_ext.z; v_d=length(w.xyz-u_cam); }`;
  const FSH = `#version 300 es
  precision mediump float;
  in vec3 v_col; in vec2 v_uv; in float v_light, v_flag, v_d; in vec3 v_w;
  uniform vec3 u_sky; uniform float u_day, u_fog, u_time, u_bloque;
  out vec4 o;
  float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719)))*43758.5453); }
  void main(){
    vec3 c=v_col; int f=int(v_flag*255.0+0.5);
    if(f==128 && v_uv.y>0.8) c=vec3(0.435,0.81,0.29);
    if(u_bloque>0.5){
      vec2 px=floor(v_uv*8.0);
      c*=0.92+0.12*h(vec3(px, floor(v_w.x+0.002)*7.0+floor(v_w.y+0.002)*3.0+floor(v_w.z+0.002)*13.0));
    }
    float e=min(min(v_uv.x,1.0-v_uv.x),min(v_uv.y,1.0-v_uv.y)); if(e<0.035 && u_bloque>0.5) c*=0.84;
    vec3 lit = (f==64||f==192) ? c*(0.92+0.1*sin(u_time*3.0+v_w.x*0.3)) : c*v_light*u_day;
    float fog=clamp((v_d-u_fog*0.55)/(u_fog*0.45),0.0,1.0);
    o=vec4(mix(lit,u_sky,fog), f==192?0.78:1.0);
  }`;
  const LVS = `#version 300 es
  layout(location=0) in vec3 a_pos; uniform mat4 u_vp, u_model; void main(){ gl_Position=u_vp*u_model*vec4(a_pos,1.0); }`;
  const LFS = `#version 300 es
  precision mediump float; uniform vec4 u_c; out vec4 o; void main(){ o=u_c; }`;
  function compile(vs, fs) {
    const p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {}; for (const n of ["u_vp", "u_model", "u_cam", "u_sky", "u_day", "u_fog", "u_time", "u_bloque", "u_c"]) u[n] = gl.getUniformLocation(p, n);
    return { p, u };
  }
  function upload(b) {
    if (!b.n) return null;
    const vao = gl.createVertexArray(), vbo = gl.createBuffer();
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Uint8Array(b.buf, 0, b.n * 64), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.SHORT, false, 16, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.UNSIGNED_BYTE, true, 16, 8);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 4, gl.UNSIGNED_BYTE, true, 16, 12);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf); gl.bindVertexArray(null);
    return { vao, vbo, n: b.n };
  }
  const borrar = (m) => { if (m) { gl.deleteBuffer(m.vbo); gl.deleteVertexArray(m.vao); } };

  // ---------- TMB en voxels (fiel al dibujo del creador) ----------
  const SKIN = { clasica: "#CAAF84", chicle: "#ff9ec9", noche: "#8a90b8", dorada: "#ffd23f" };
  function modeloTMB(eq) {
    const v = new Map(), H = M.hex;
    // box en coordenadas del dibujo (x ancho, y fondo con frente en +y, z alto) → juego (x, z, y)
    const box = (x0, x1, y0, y1, z0, z1, c) => { const rgb = H(c); for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) v.set(`${x},${z},${y}`, rgb); };
    const px = (x, y, z, c) => v.set(`${x},${z},${y}`, H(c)); const rm = (x, y, z) => v.delete(`${x},${z},${y}`);
    const BAG = SKIN[eq.bolsa] || SKIN.clasica, K = "#111111";
    box(-4, -1, -2, 3, 0, 1, "#16182A"); box(1, 4, -2, 3, 0, 1, "#16182A");
    box(-4, -1, -2, 1, 2, 13, "#2B3044"); box(1, 4, -2, 1, 2, 13, "#2B3044"); box(0, 0, -2, 1, 11, 13, "#2B3044");
    box(-4, 4, -2, 2, 14, 26, "#96B9CF"); box(-2, -2, 3, 3, 19, 25, K); box(2, 2, 3, 3, 19, 25, K);
    box(-5, 5, -3, 3, 27, 28, "#4C6D8C");
    for (const [a, b] of [[-7, -5], [5, 7]]) {
      box(a, b, -1, 1, 21, 26, "#7290B4"); box(a, b, -1, 1, 20, 20, "#4C6D8C");
      box(a, b, -1, 1, 13, 19, "#1F355C"); box(a, b, -1, 1, 11, 12, "#D9B98A");
    }
    box(-8, 7, -6, 5, 30, 45, BAG);
    for (let x = -8; x < 8; x++) if (x % 2 === 0) { rm(x, 5, 30); rm(x, -6, 30); }
    for (let y = -6; y < 6; y++) if (y % 2 === 0) { rm(-8, y, 30); rm(7, y, 30); }
    const F = 6;
    for (let x = -6; x < -1; x++) { px(x, F, 39, K); px(x, F, 37, K); }
    for (let x = 1; x < 6; x++) { px(x, F, 39, K); px(x, F, 37, K); }
    for (const x of [-5, -4, 2, 3, 4]) px(x, F, 38, K);
    for (let x = -6; x < -2; x++) px(x, F, 42, K);
    for (const [x, z] of [[1, 33], [2, 33], [3, 33], [4, 34], [5, 35]]) px(x, F, z, K);
    // accesorios del vestidor de la suite
    if (eq.cabeza === "gorra") { box(-8, 7, -6, 5, 46, 47, "#e23b4f"); box(-6, 5, 6, 9, 46, 46, "#e23b4f"); }
    if (eq.cabeza === "casco") { box(-9, 8, -7, 6, 46, 48, "#ffd400"); box(-1, 0, -7, 6, 49, 49, "#111111"); }
    if (eq.cabeza === "corona") { box(-6, 5, -4, 3, 46, 46, "#ffd23f"); for (let x = -6; x <= 5; x += 3) box(x, x + 1, -4, 3, 47, 49, "#ffd23f"); px(0, 4, 47, "#7dff3a"); }
    if (eq.cabeza === "audifonos") { box(-9, 8, -1, 0, 46, 46, "#222222"); box(-10, -9, -2, 1, 34, 41, "#7b5cff"); box(8, 9, -2, 1, 34, 41, "#7b5cff"); }
    // pico tóxico en la mano derecha (mango al costado del brazo y cabeza verde arriba)
    box(-8, -8, 0, 0, 11, 12, "#5a3a1c");
    for (let u = 8; u <= 27; u++) for (const x of [-9, -10]) for (const f of [0, 1]) px(x, f, u, u < 13 ? "#5a3a1c" : "#8B5A2B");
    for (let x = -17; x <= -6; x++) for (const f of [0, 1]) for (const u of [28, 29, 30]) {
      if (u === 30 && (x >= -8 || x === -17)) continue;
      if (u === 28 && x === -17) continue;
      px(x, f, u, x <= -16 || x >= -7 ? "#3fae1a" : (x === -9 || x === -10 ? "#ffffff" : "#7dff3a"));
    }
    if (eq.espalda === "capa") box(-5, 5, -4, -4, 6, 27, "#e23b4f");
    if (eq.espalda === "mochila") box(-3, 3, -6, -3, 15, 24, "#2a6fd6");
    if (eq.espalda === "tanque") { box(-3, 3, -6, -3, 14, 26, "#4e9f4a"); box(-2, 2, -7, -7, 18, 22, "#7dff3a"); }
    return v;
  }
  function construirTMB() {
    if (tmbParts) for (const p of tmbParts) borrar(p.m);
    const v = modeloTMB(Prog.eq());
    const part = (f, piv) => ({ m: upload(M.mallaModelo(v, f)), piv });
    const esPico = (x, y, z) => z >= 0 && z <= 1 && y >= 8 && y <= 30 && x <= -6 && x >= -17 && (x <= -8 || y >= 28);
    const zona = (x, y, z) => esPico(x, y, z) ? "brazoI" : (y >= 11 && y <= 26 && Math.abs(x) >= 5 && z > -4) ? (x < 0 ? "brazoI" : "brazoD")
      : (y < 14 && z > -4 && x !== 0) ? (x < 0 ? "piernaI" : "piernaD") : "cuerpo";
    tmbParts = [["cuerpo"], ["piernaI", 14], ["piernaD", 14], ["brazoI", 26], ["brazoD", 26]].map(([k, py]) =>
      ({ k, m: upload(M.mallaModelo(v, (x, y, z) => zona(x, y, z) === k)), piv: py ? [0, py, 0] : null }));
    if (picoFP) borrar(picoFP); picoFP = upload(M.mallaModelo(v, esPico));
  }

  // ---------- jugador ----------
  const AW = 0.3, AH = 1.8;
  function choca(x, y, z) {
    for (let bx = Math.floor(x - AW); bx <= Math.floor(x + AW); bx++)
      for (let by = Math.floor(y); by <= Math.floor(y + AH - 0.01); by++)
        for (let bz = Math.floor(z - AW); bz <= Math.floor(z + AW); bz++) {
          const id = W.get(bx, by, bz); if (id === -1 || M.isSolid(id)) return true;
        }
    return false;
  }
  function mover(dt) {
    const liq = (dy) => W.get(Math.floor(P.x), Math.floor(P.y + dy), Math.floor(P.z)) === 13;
    P.agua = !P.vuela && (liq(0.2) || liq(1.0));
    const sp = P.vuela ? 10 : P.agua ? 2.6 : 4.4;
    let mx = 0, mz = 0;
    if (keys.KeyW || keys.ArrowUp) mz += 1; if (keys.KeyS || keys.ArrowDown) mz -= 1;
    if (keys.KeyA || keys.ArrowLeft) mx -= 1; if (keys.KeyD || keys.ArrowRight) mx += 1;
    if (joy.on) { mx += joy.x; mz += -joy.y; }
    const l = Math.hypot(mx, mz); if (l > 1) { mx /= l; mz /= l; }
    const sy = Math.sin(cam.yaw), cy = Math.cos(cam.yaw);
    const fx = sy, fz = cy, rx = -cy, rz = sy;
    const vx = (fx * mz + rx * mx) * sp, vz = (fz * mz + rz * mx) * sp;
    P.moving = Math.min(1, Math.hypot(mx, mz));
    if (P.vuela) {
      let vy = 0; if (keys.Space || btn.subir) vy += 8; if (keys.ShiftLeft || keys.ShiftRight || btn.bajar) vy -= 8;
      P.vy = vy;
    } else if (P.agua) {
      // nadar: se hunde despacio y Saltar lo hace subir
      P.vy -= 7 * dt; if (P.vy < -2.5) P.vy = -2.5;
      if (keys.Space || btn.saltar) { P.vy = Math.min(P.vy + 30 * dt, 3.6); P.suelo = false; }
      // salir a la orilla: si choca con un bloque estando en la superficie, da un impulso
      if ((keys.Space || btn.saltar) && !liq(1.0)) P.vy = Math.max(P.vy, 6);
    } else {
      P.vy -= 26 * dt; if (P.vy < -40) P.vy = -40;
      if ((keys.Space || btn.saltar) && P.suelo) { P.vy = 8.4; P.suelo = false; }
    }
    const pasos = Math.max(1, Math.ceil(Math.max(Math.abs(vx), Math.abs(vz), Math.abs(P.vy)) * dt / 0.1));
    const h = dt / pasos; let bloqueado = false;
    for (let i = 0; i < pasos; i++) {
      if (!choca(P.x + vx * h, P.y, P.z)) P.x += vx * h; else bloqueado = true;
      if (!choca(P.x, P.y, P.z + vz * h)) P.z += vz * h; else bloqueado = true;
      const ny = P.y + P.vy * h;
      if (!choca(P.x, ny, P.z)) { P.y = ny; P.suelo = false; }
      else { if (P.vy < 0) { P.suelo = true; if (P.vuela) { P.vuela = false; avisoVuelo(); } } P.vy = 0; }
    }
    if (P.y < -10) { P.y = W.alturaSuelo(Math.floor(P.x), Math.floor(P.z)) + 2; P.vy = 0; }
    // salto automático en el celular al chocar con un escalón de 1 bloque
    if (touch && bloqueado && P.suelo && P.moving > 0.3 && !P.vuela) {
      const ax = Math.floor(P.x + fx * mz * 0.6 + rx * mx * 0.6), az = Math.floor(P.z + fz * mz * 0.6 + rz * mx * 0.6);
      if (!M.isSolid(W.get(ax, Math.floor(P.y) + 1, az)) && !M.isSolid(W.get(ax, Math.floor(P.y) + 2, az))) { P.vy = 8.4; P.suelo = false; }
    }
    phase += dt * (P.vuela ? 2 : 10) * P.moving;
  }
  let lastSpace = 0;
  function toggleVuelo() { P.vuela = !P.vuela; P.vy = 0; avisoVuelo(); Sfx.fx(P.vuela ? "salto2" : "salto"); }
  function avisoVuelo() { if (hud.vuelo) hud.vuelo.classList.toggle("on", P.vuela); actualizarBotones(); }

  // ---------- cámara y rayo de selección ----------
  function dir() { const cp = Math.cos(cam.pitch); return [Math.sin(cam.yaw) * cp, Math.sin(cam.pitch), Math.cos(cam.yaw) * cp]; }
  function camara() {
    const d = dir();
    if (cam.modo === 1) { const h = [P.x, P.y + 1.55, P.z]; return { e: h, c: [h[0] + d[0], h[1] + d[1], h[2] + d[2]] }; }
    // cámara detrás y un poco a la derecha del hombro, para que TMB no tape la mira
    let head = [P.x - Math.cos(cam.yaw) * 0.55, P.y + 1.75, P.z + Math.sin(cam.yaw) * 0.55];
    if (M.isSolid(W.get(Math.floor(head[0]), Math.floor(head[1]), Math.floor(head[2])))) head = [P.x, P.y + 1.55, P.z];
    let dd = 0;
    while (dd < dist) {
      dd += 0.1; const x = head[0] - d[0] * dd, y = head[1] - d[1] * dd + 0.4 * dd / dist, z = head[2] - d[2] * dd;
      const b = W.get(Math.floor(x), Math.floor(y), Math.floor(z)); if (b !== 14 && M.isSolid(b)) { dd -= 0.25; break; }
    }
    dd = Math.max(1.0, dd);
    const e = [head[0] - d[0] * dd, head[1] - d[1] * dd + 0.4 * dd / dist, head[2] - d[2] * dd];
    return { e, c: [e[0] + d[0], e[1] + d[1], e[2] + d[2]] };
  }
  function rayo(o, d, maxD) {
    let x = Math.floor(o[0]), y = Math.floor(o[1]), z = Math.floor(o[2]);
    const sx = Math.sign(d[0]), sy = Math.sign(d[1]), sz = Math.sign(d[2]);
    const tdx = Math.abs(1 / d[0]), tdy = Math.abs(1 / d[1]), tdz = Math.abs(1 / d[2]);
    let tx = (sx > 0 ? x + 1 - o[0] : o[0] - x) * tdx, ty = (sy > 0 ? y + 1 - o[1] : o[1] - y) * tdy, tz = (sz > 0 ? z + 1 - o[2] : o[2] - z) * tdz;
    let n = [0, 0, 0], tt = 0;
    while (tt <= maxD) {
      const id = W.get(x, y, z);
      if (id > 0 && id !== 13) return { x, y, z, n, id, t: tt };
      if (tx < ty && tx < tz) { x += sx; tt = tx; tx += tdx; n = [-sx, 0, 0]; }
      else if (ty < tz) { y += sy; tt = ty; ty += tdy; n = [0, -sy, 0]; }
      else { z += sz; tt = tz; tz += tdz; n = [0, 0, -sz]; }
    }
    return null;
  }
  function romper() {
    if (golpe <= 0.05) golpe = 0.3;
    if (!target || target.id === 12) return;
    golpe = 0.3; W.set(target.x, target.y, target.z, 0); dirtySave = true; Sfx.fx("puf"); Prog.stat("bloquesRotos"); if (tuto) tuto.rotos++;
    particulas(target.x + 0.5, target.y + 0.5, target.z + 0.5, BL[target.id].c[1]);
  }
  function poner() {
    if (!target) return;
    const x = target.x + target.n[0], y = target.y + target.n[1], z = target.z + target.n[2], cur = W.get(x, y, z);
    if (cur !== 0 && cur !== 13) return;
    if (x + 1 > P.x - AW && x < P.x + AW && y + 1 > P.y && y < P.y + AH && z + 1 > P.z - AW && z < P.z + AW) return;
    if (W.set(x, y, z, hot[sel])) { dirtySave = true; Sfx.fx("pop"); Prog.stat("bloquesPuestos"); if (tuto) tuto.puestos++; }
  }
  let parts = [];
  function particulas(x, y, z, c) { const rgb = M.hex(c); for (let i = 0; i < 10; i++) parts.push({ x, y, z, vx: (Math.random() - 0.5) * 4, vy: Math.random() * 4, vz: (Math.random() - 0.5) * 4, t: 0, rgb }); }

  // ---------- chunks ----------
  function streaming() {
    const pcx = Math.floor(P.x / CS), pcz = Math.floor(P.z / CS);
    let gen = 0, msh = 0;
    // primero los chunks editados
    for (const c of W.chunks.values()) if (c.data && c.dirty && c.mesh !== undefined && msh < 3) { mallar(c); msh++; }
    const lista = [];
    for (let dz = -RADIO - 1; dz <= RADIO + 1; dz++) for (let dx = -RADIO - 1; dx <= RADIO + 1; dx++) lista.push([dx * dx + dz * dz, pcx + dx, pcz + dz, Math.max(Math.abs(dx), Math.abs(dz))]);
    lista.sort((a, b) => a[0] - b[0]);
    for (const [, cx, cz, r] of lista) {
      const k = cx + "," + cz; let c = W.chunks.get(k);
      if (!c) { if (gen >= 2) continue; c = { cx, cz, data: W.generar(cx, cz), mesh: undefined, dirty: true }; W.chunks.set(k, c); gen++; }
      if (r <= RADIO && c.mesh === undefined && msh < 2) {
        let ok = true; for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (!W.chunks.has(cx + a + "," + (cz + b))) ok = false;
        if (ok) { mallar(c); msh++; }
      }
    }
    for (const [k, c] of W.chunks) if (Math.max(Math.abs(c.cx - pcx), Math.abs(c.cz - pcz)) > RADIO + 3) { if (c.mesh) { borrar(c.mesh[0]); borrar(c.mesh[1]); } W.chunks.delete(k); }
  }
  function mallar(c) {
    const [a, b] = M.mallaChunk(W, c);
    if (c.mesh) { borrar(c.mesh[0]); borrar(c.mesh[1]); }
    c.mesh = [upload(a), upload(b)]; c.dirty = false;
  }

  // ---------- render ----------
  let lineVao = null;
  function cielo() {
    const sun = Math.sin((t - 0.25) * Math.PI * 2);
    const luz = 0.28 + 0.72 * Math.min(1, Math.max(0, (sun + 0.15) / 0.4));
    const day = [0.56, 0.82, 1], night = [0.04, 0.08, 0.19], dusk = [1, 0.6, 0.35];
    const k = Math.min(1, Math.max(0, (sun + 0.2) / 0.5));
    let s = night.map((n, i) => n + (day[i] - n) * k);
    const dd = Math.max(0, 1 - Math.abs(sun) / 0.22) * 0.55; s = s.map((v, i) => v + (dusk[i] - v) * dd);
    return { s, luz };
  }
  function render(now) {
    const w = cv.width, h = cv.height;
    gl.viewport(0, 0, w, h);
    const { s, luz } = cielo();
    gl.clearColor(s[0], s[1], s[2], 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const C = camara();
    const vp = m4.mul(m4.persp(1.1, w / h, 0.08, RADIO * CS + 40), m4.look(C.e, C.c, [0, 1, 0]));
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    gl.useProgram(prog.p);
    gl.uniformMatrix4fv(prog.u.u_vp, false, vp); gl.uniform3fv(prog.u.u_cam, C.e); gl.uniform3fv(prog.u.u_sky, s);
    gl.uniform1f(prog.u.u_day, luz); gl.uniform1f(prog.u.u_fog, RADIO * CS - 6); gl.uniform1f(prog.u.u_time, now / 1000); gl.uniform1f(prog.u.u_bloque, 1);
    for (const c of W.chunks.values()) if (c.mesh && c.mesh[0]) {
      gl.uniformMatrix4fv(prog.u.u_model, false, m4.tr(c.cx * CS, 0, c.cz * CS));
      gl.bindVertexArray(c.mesh[0].vao); gl.drawElements(gl.TRIANGLES, c.mesh[0].n * 6, gl.UNSIGNED_INT, 0);
    }
    // TMB
    if (cam.modo === 0 && tmbParts) {
      gl.uniform1f(prog.u.u_bloque, 0);
      const base = m4.mul(m4.tr(P.x, P.y, P.z), m4.mul(m4.ry(cam.yaw), m4.mul(m4.sc(VS), m4.tr(0, 0, -0.5))));
      const sw = P.vuela ? 0.15 : Math.sin(phase) * 0.7 * (P.moving || 0);
      const ang = { piernaI: sw, piernaD: -sw, brazoI: (P.vuela ? -2.6 : -sw * 0.8) - 1.4 * Math.sin(Math.PI * golpe / 0.3), brazoD: P.vuela ? -2.6 : sw * 0.8 };
      for (const p of tmbParts) {
        if (!p.m) continue;
        let mm = base;
        if (p.piv && ang[p.k] !== undefined) mm = m4.mul(base, m4.mul(m4.tr(0, p.piv[1], 0), m4.mul(m4.rx(ang[p.k]), m4.tr(0, -p.piv[1], 0))));
        gl.uniformMatrix4fv(prog.u.u_model, false, mm);
        gl.bindVertexArray(p.m.vao); gl.drawElements(gl.TRIANGLES, p.m.n * 6, gl.UNSIGNED_INT, 0);
      }
      gl.uniform1f(prog.u.u_bloque, 1);
    }
    // líquido tóxico (transparente)
    gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.depthMask(false);
    for (const c of W.chunks.values()) if (c.mesh && c.mesh[1]) {
      gl.uniformMatrix4fv(prog.u.u_model, false, m4.tr(c.cx * CS, 0, c.cz * CS));
      gl.bindVertexArray(c.mesh[1].vao); gl.drawElements(gl.TRIANGLES, c.mesh[1].n * 6, gl.UNSIGNED_INT, 0);
    }
    gl.depthMask(true); gl.disable(gl.BLEND);
    // contorno del bloque apuntado y partículas
    gl.useProgram(lineProg.p); gl.uniformMatrix4fv(lineProg.u.u_vp, false, vp);
    gl.bindVertexArray(lineVao);
    if (target) {
      gl.uniform4f(lineProg.u.u_c, 0.05, 0.05, 0.05, 1);
      gl.uniformMatrix4fv(lineProg.u.u_model, false, m4.mul(m4.tr(target.x - 0.003, target.y - 0.003, target.z - 0.003), m4.sc(1.006)));
      gl.drawArrays(gl.LINES, 0, 24);
    }
    for (const q of parts) {
      gl.uniform4f(lineProg.u.u_c, q.rgb[0] / 255, q.rgb[1] / 255, q.rgb[2] / 255, 1);
      gl.uniformMatrix4fv(lineProg.u.u_model, false, m4.mul(m4.tr(q.x, q.y, q.z), m4.sc(0.12)));
      gl.drawArrays(gl.TRIANGLES, 24, 36);
    }
    // pico en primera persona
    if (cam.modo === 1 && picoFP) {
      gl.useProgram(prog.p); gl.clear(gl.DEPTH_BUFFER_BIT); gl.uniform1f(prog.u.u_bloque, 0);
      const k = Math.sin(Math.PI * golpe / 0.3), bob = Math.sin(phase) * 0.02 * (P.moving || 0);
      const mm = [m4.tr(C.e[0], C.e[1], C.e[2]), m4.ry(cam.yaw), m4.rx(-cam.pitch), m4.tr(-0.3, -0.36 + bob, 0.45), m4.rx(0.3 + 1.1 * k), m4.ry(-0.9), m4.sc(VS * 0.9), m4.tr(9.5, -11, -0.5)].reduce((a, b) => m4.mul(a, b));
      gl.uniformMatrix4fv(prog.u.u_model, false, mm);
      gl.bindVertexArray(picoFP.vao); gl.drawElements(gl.TRIANGLES, picoFP.n * 6, gl.UNSIGNED_INT, 0);
      gl.uniform1f(prog.u.u_bloque, 1);
    }
    gl.bindVertexArray(null);
  }
  function lineas() {
    const L = [], e = [[0, 0, 0, 1, 0, 0], [1, 0, 0, 1, 0, 1], [1, 0, 1, 0, 0, 1], [0, 0, 1, 0, 0, 0], [0, 1, 0, 1, 1, 0], [1, 1, 0, 1, 1, 1], [1, 1, 1, 0, 1, 1], [0, 1, 1, 0, 1, 0], [0, 0, 0, 0, 1, 0], [1, 0, 0, 1, 1, 0], [1, 0, 1, 1, 1, 1], [0, 0, 1, 0, 1, 1]];
    for (const s of e) L.push(...s);
    const c = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];
    for (const f of [[0, 1, 2, 0, 2, 3], [4, 6, 5, 4, 7, 6], [0, 4, 5, 0, 5, 1], [3, 2, 6, 3, 6, 7], [0, 3, 7, 0, 7, 4], [1, 5, 6, 1, 6, 2]]) for (const i of f) L.push(...c[i]);
    lineVao = gl.createVertexArray(); gl.bindVertexArray(lineVao);
    const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(L), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0); gl.bindVertexArray(null);
  }

  // ---------- bucle ----------
  function frame(now) {
    if (!run) return;
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 0); last = now;
    if (!pausa) {
      t += dt / 600; if (t >= 1) { t -= 1; dia++; }
      mover(dt); streaming(); medirFps(dt);
      const C = camara(), d = dir();
      const hd = Math.hypot(C.e[0] - P.x, C.e[1] - P.y - 1.6, C.e[2] - P.z);
      target = rayo(C.e, d, hd + 5.5);
      golpe = Math.max(0, golpe - dt);
      if (holdBreak > 0) { holdBreak -= dt; if (holdBreak <= 0) { romper(); holdBreak = 0.28; } }
      if (holdPlace > 0) { holdPlace -= dt; if (holdPlace <= 0) { poner(); holdPlace = 0.28; } }
      parts = parts.filter((q) => { q.t += dt; q.vy -= 14 * dt; q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; return q.t < 0.6; });
      descubrir(); tutoRevisar();
      saveT -= dt; if (saveT <= 0) { saveT = 5; if (dirtySave) guardar(); }
    }
    render(now);
    const ojo = camara().e, bajo = W.get(Math.floor(ojo[0]), Math.floor(ojo[1]), Math.floor(ojo[2])) === 13;
    if (bajo !== agua) { agua = bajo; hud.agua.classList.toggle("on", agua); if (agua) Sfx.fx("pop"); }
    hudT -= dt; if (hudT <= 0) { hudT = 0.25; actualizarHud(); }
  }
  let hudT = 0, pausa = false, agua = false;
  // tutorial de la primera vez: un ícono grande y una o dos palabras; la voz avisa
  const PASOS = [
    { k: "camina", ic: () => (touch || MOVIL ? "🕹️" : "⌨️"), tx: () => (touch || MOVIL ? "Camina" : "Camina con W A S D"), voz: "tuto_camina" },
    { k: "rompe", ic: () => "⛏️", tx: () => (touch || MOVIL ? "Rompe" : "Rompe: clic izquierdo"), voz: "tuto_rompe" },
    { k: "pon", ic: () => "🧱", tx: () => (touch || MOVIL ? "Pon un bloque" : "Pon: clic derecho"), voz: "tuto_pon" },
    { k: "vuela", ic: () => "✈️", tx: () => (touch || MOVIL ? "Vuela: botón ✈️" : "Vuela: Espacio ×2"), voz: "tuto_vuela" },
  ];
  let tuto = null;
  function tutoIniciar() {
    if (Store.get("mundo_tuto", false)) return;
    tuto = { i: 0, x: P.x, z: P.z, rotos: 0, puestos: 0 }; tutoMostrar();
  }
  function tutoMostrar() {
    const p = PASOS[tuto.i];
    hud.tutoEl.innerHTML = `<div class="m-tic">${p.ic()}</div><div class="m-ttx">${p.tx()}</div><div class="m-tdots">${PASOS.map((_, i) => `<i class="${i < tuto.i ? "ok" : i === tuto.i ? "on" : ""}"></i>`).join("")}</div>`;
    hud.tutoEl.classList.add("on"); Sfx.say && Sfx.say(p.voz);
  }
  function tutoRevisar() {
    if (!tuto || pausa) return;
    const k = PASOS[tuto.i].k;
    const ok = (k === "camina" && Math.hypot(P.x - tuto.x, P.z - tuto.z) > 3) || (k === "rompe" && tuto.rotos > 0) || (k === "pon" && tuto.puestos > 0) || (k === "vuela" && P.vuela);
    if (!ok) return;
    Sfx.fx("tada"); tuto.i++;
    if (tuto.i >= PASOS.length) {
      Store.set("mundo_tuto", true); tuto = null;
      hud.tutoEl.innerHTML = `<div class="m-tic">🎉</div><div class="m-ttx">¡A construir!</div>`;
      Sfx.say && Sfx.say("tuto_listo"); setTimeout(() => hud.tutoEl.classList.remove("on"), 2200);
    } else tutoMostrar();
  }
  function descubrir() {
    const av = (k, s) => { if (!avisos[k]) { avisos[k] = 1; toast(s); Sfx.fx("tada"); } };
    if (Math.hypot(P.x - M.FX, P.z - M.FZ) < 24) av("fab", "Llegaste a: Radiación Feliz 🏭");
    if (Math.hypot(P.x - M.LX, P.z - M.LZ) < 14) av("lago", "Descubriste: Lago tóxico 🧪");
    if (P.y > 84) av("nubes", "¡Sobre las nubes! ☁️");
  }

  // ---------- interfaz ----------
  const ICON = {};
  function icono(id) {
    if (ICON[id]) return ICON[id];
    const c = document.createElement("canvas"); c.width = c.height = 64; const x = c.getContext("2d"), B = BL[id];
    const sh = (h, f) => { const [r, g, b] = M.hex(h); return `rgb(${r * f | 0},${g * f | 0},${b * f | 0})`; };
    const top = [[32, 6], [58, 19], [32, 32], [6, 19]], L = [[6, 19], [32, 32], [32, 60], [6, 47]], R = [[32, 32], [58, 19], [58, 47], [32, 60]];
    const poly = (p, f) => { x.beginPath(); p.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); x.fillStyle = f; x.fill(); x.strokeStyle = "rgba(0,0,0,.35)"; x.lineWidth = 1.5; x.stroke(); };
    poly(top, sh(B.c[0], 1.05)); poly(L, sh(B.c[1], 0.85)); poly(R, sh(B.c[1], 0.68));
    if (B.grass) { poly([[6, 19], [32, 32], [32, 38], [6, 25]], sh("#6FCF4A", 0.85)); poly([[32, 32], [58, 19], [58, 25], [32, 38]], sh("#6FCF4A", 0.68)); }
    return (ICON[id] = c.toDataURL());
  }
  const joy = { on: false, x: 0, y: 0, id: null, cx: 0, cy: 0 }, btn = {};
  function crearUI() {
    layer = document.createElement("div"); layer.id = "mundo";
    layer.innerHTML = `<canvas id="mcv"></canvas><div class="m-agua" id="m-agua"></div>
      <div class="m-top"><div class="m-chip" id="m-reloj">Día 1 · 08:00</div><div class="m-chip" id="m-alt">Altura: 0</div><div class="m-chip m-modo">TMB CRAFT · CREATIVO</div></div>
      <div class="m-topr"><button class="m-ib" data-m="camara" title="Cámara (V)">👁</button><button class="m-ib" id="m-vuelo" data-m="volar" title="Volar (Espacio ×2)">✈️</button><button class="m-ib" data-m="pausa" title="Pausa (Esc)">⏸</button></div>
      <div class="m-cross"></div><div class="m-name" id="m-name"></div>
      <div class="m-hot" id="m-hot"></div>
      <div class="m-toast" id="m-toast"></div><div class="m-tuto" id="m-tuto"></div>
      <div class="m-touch">
        <div class="m-joy" id="m-joy"><div class="m-knob" id="m-knob"></div></div>
        <div class="m-btns">
          <button class="m-b" data-h="romper">⛏<small>Romper</small></button>
          <button class="m-b" data-h="poner">🧱<small>Poner</small></button>
          <button class="m-b big" data-h="saltar" id="m-saltar">⤒<small>Saltar</small></button>
          <button class="m-b big" data-h="bajar" id="m-bajar">⤓<small>Bajar</small></button>
        </div>
      </div>
      <div class="m-ov" id="m-ov"></div>`;
    document.body.appendChild(layer);
    cv = layer.querySelector("#mcv");
    hud = { reloj: layer.querySelector("#m-reloj"), alt: layer.querySelector("#m-alt"), hot: layer.querySelector("#m-hot"), name: layer.querySelector("#m-name"),
      toast: layer.querySelector("#m-toast"), agua: layer.querySelector("#m-agua"), tutoEl: layer.querySelector("#m-tuto"), ov: layer.querySelector("#m-ov"), vuelo: layer.querySelector("#m-vuelo"), knob: layer.querySelector("#m-knob"), joy: layer.querySelector("#m-joy") };
    layer.addEventListener("click", (e) => {
      const b = e.target.closest("[data-m]"); if (!b) return;
      const a = b.dataset.m;
      if (a === "camara") cam.modo = 1 - cam.modo;
      if (a === "volar") toggleVuelo();
      if (a === "pausa") abrirPausa();
      if (a === "seguir") cerrarOv();
      if (a === "cal") { calidad = b.dataset.c; Store.set("mundo_calidad", calidad); autoBajas = 0; if (calidad === "auto") RADIO = MOVIL ? 4 : 6; aplicarCalidad(); abrirPausa(); }
      if (a === "tuto") { Store.set("mundo_tuto", false); cerrarOv(); tutoIniciar(); }
      if (a === "salir") salir();
      if (a === "inv") abrirInv();
      if (a === "pick") { hot[sel] = +b.dataset.id; pintarHot(); cerrarOv(); Store.set("mundo_hot", hot); }
      if (a === "slot") { sel = +b.dataset.i; pintarHot(); }
    });
    // botones táctiles que se mantienen presionados
    layer.querySelectorAll("[data-h]").forEach((b) => {
      const k = b.dataset.h;
      const down = (e) => { e.preventDefault(); e.stopPropagation(); b.setPointerCapture && b.setPointerCapture(e.pointerId); btn[k] = true;
        if (k === "romper") { romper(); holdBreak = 0.35; } if (k === "poner") { poner(); holdPlace = 0.35; }
        if (k === "saltar" && !P.vuela) { const n = performance.now(); if (n - lastSpace < 300) toggleVuelo(); lastSpace = n; } };
      const up = (e) => { btn[k] = false; if (k === "romper") holdBreak = 0; if (k === "poner") holdPlace = 0; };
      b.addEventListener("pointerdown", down); b.addEventListener("pointerup", up); b.addEventListener("pointercancel", up); b.addEventListener("pointerleave", up);
    });
    pintarHot(); actualizarBotones();
  }
  function actualizarBotones() {
    if (!layer) return;
    layer.querySelector("#m-bajar").style.display = P && P.vuela ? "" : "none";
    layer.querySelector("#m-saltar").innerHTML = P && P.vuela ? "⤒<small>Subir</small>" : "⤒<small>Saltar</small>";
  }
  function pintarHot() {
    hud.hot.innerHTML = hot.map((id, i) => `<button class="m-slot ${i === sel ? "on" : ""}" data-m="slot" data-i="${i}"><img src="${icono(id)}"><span>${i + 1}</span></button>`).join("")
      + `<button class="m-slot inv" data-m="inv">⋯</button>`;
    hud.name.textContent = BL[hot[sel]].n; hud.name.classList.remove("on"); void hud.name.offsetWidth; hud.name.classList.add("on");
  }
  function abrirInv() {
    pausa = true; salirLock();
    const ids = BL.filter((b) => b && b.id !== 12 && b.id !== 13).map((b) => b.id);
    hud.ov.innerHTML = `<div class="m-panel"><h2>BLOQUES</h2><p>Toca un bloque para ponerlo en la casilla ${sel + 1}</p>
      <div class="m-grid">${ids.map((id) => `<button class="m-it" data-m="pick" data-id="${id}"><img src="${icono(id)}"><span>${BL[id].n}</span></button>`).join("")}</div>
      <button class="m-btn" data-m="seguir">CERRAR</button></div>`;
    hud.ov.classList.add("on");
  }
  function abrirPausa() {
    pausa = true; salirLock();
    hud.ov.innerHTML = `<div class="m-panel"><h2>PAUSA</h2>
      <p>${touch || MOVIL ? "Joystick para caminar · arrastra a la derecha para mirar · ⛏ romper · 🧱 poner · ✈️ volar" : "WASD caminar · mouse mirar · clic izq. romper · clic der. poner · Espacio ×2 volar · Shift bajar · 1–9 bloques · E inventario · V cámara"}</p>
      <div class="m-cal"><span>Calidad:</span>${["auto", "baja", "media", "alta"].map((c) => `<button class="m-cb ${calidad === c ? "on" : ""}" data-m="cal" data-c="${c}">${c === "auto" ? "Automática" : c[0].toUpperCase() + c.slice(1)}</button>`).join("")}</div>
      <button class="m-btn g" data-m="seguir">SEGUIR</button><button class="m-btn" data-m="tuto">VER AYUDA</button><button class="m-btn" data-m="salir">GUARDAR Y SALIR</button></div>`;
    hud.ov.classList.add("on");
  }
  function cerrarOv() { hud.ov.classList.remove("on"); hud.ov.innerHTML = ""; pausa = false; last = 0; }
  let toastT;
  function toast(s) { hud.toast.textContent = s; hud.toast.classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => hud.toast.classList.remove("on"), 2800); }
  function actualizarHud() {
    const hh = Math.floor(t * 24), mm = Math.floor((t * 24 - hh) * 60);
    hud.reloj.textContent = `${hh >= 20 || hh < 6 ? "Noche" : "Día"} ${dia} · ${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
    hud.alt.textContent = `Altura: ${Math.floor(P.y)}`;
  }

  // ---------- controles ----------
  const lock = () => document.pointerLockElement === cv;
  function salirLock() { if (lock()) document.exitPointerLock(); }
  function onKey(e) {
    if (!run) return;
    if (e.target && e.target.tagName === "INPUT") return;
    if (e.type === "keydown") {
      if (e.code === "Escape") { if (hud.ov.classList.contains("on")) cerrarOv(); else abrirPausa(); return; }
      if (pausa) return;
      keys[e.code] = true;
      if (e.code === "Space") { e.preventDefault(); if (!e.repeat) { const n = performance.now(); if (n - lastSpace < 300) toggleVuelo(); lastSpace = n; } }
      if (/^Digit[1-9]$/.test(e.code)) { sel = +e.code.slice(5) - 1; pintarHot(); }
      if (e.code === "KeyE") abrirInv();
      if (e.code === "KeyV" || e.code === "F5") { e.preventDefault(); cam.modo = 1 - cam.modo; }
      if (e.code === "KeyF") toggleVuelo();
    } else keys[e.code] = false;
  }
  function onMouse(e) {
    if (!run || pausa || touch) return;
    if (e.type === "mousedown") {
      if (!lock()) { cv.requestPointerLock && cv.requestPointerLock(); return; }
      if (e.button === 0) { romper(); holdBreak = 0.35; }
      if (e.button === 2) { poner(); holdPlace = 0.35; }
    } else if (e.type === "mouseup") { if (e.button === 0) holdBreak = 0; if (e.button === 2) holdPlace = 0; }
    else if (e.type === "mousemove" && lock()) { cam.yaw -= e.movementX * 0.0028; cam.pitch = Math.max(-1.5, Math.min(1.5, cam.pitch - e.movementY * 0.0028)); }
  }
  function onWheel(e) { if (!run || pausa) return; sel = (sel + (e.deltaY > 0 ? 1 : 8)) % 9; pintarHot(); }
  // táctil: joystick a la izquierda y mirar a la derecha
  const looks = new Map();
  function onTouchDown(e) {
    if (e.pointerType !== "touch" || pausa) return;
    touch = true; layer.classList.add("tactil");
    const x = e.clientX, y = e.clientY;
    if (x < innerWidth * 0.4 && y > innerHeight * 0.35 && !joy.on) {
      joy.on = true; joy.id = e.pointerId; joy.cx = x; joy.cy = y; joy.x = joy.y = 0;
      hud.joy.style.left = x - 70 + "px"; hud.joy.style.top = y - 70 + "px"; hud.joy.classList.add("on");
    } else looks.set(e.pointerId, { x, y });
  }
  function onTouchMove(e) {
    if (e.pointerType !== "touch") return;
    if (joy.on && e.pointerId === joy.id) {
      let dx = e.clientX - joy.cx, dy = e.clientY - joy.cy; const l = Math.hypot(dx, dy), m = 60;
      if (l > m) { dx = dx / l * m; dy = dy / l * m; }
      joy.x = dx / m; joy.y = dy / m; hud.knob.style.transform = `translate(${dx}px,${dy}px)`;
    } else if (looks.has(e.pointerId)) {
      const p = looks.get(e.pointerId);
      cam.yaw -= (e.clientX - p.x) * 0.006; cam.pitch = Math.max(-1.5, Math.min(1.5, cam.pitch - (e.clientY - p.y) * 0.006));
      p.x = e.clientX; p.y = e.clientY;
    }
  }
  function onTouchUp(e) {
    if (joy.on && e.pointerId === joy.id) { joy.on = false; joy.x = joy.y = 0; hud.knob.style.transform = ""; hud.joy.classList.remove("on"); }
    looks.delete(e.pointerId);
  }
  function resize() {
    const tope = calidad !== "auto" ? CAL[calidad].dpr : (autoBajas >= 2 ? 1 : touch || MOVIL ? 1.5 : 2);
    const dpr = Math.min(window.devicePixelRatio || 1, tope);
    cv.width = Math.round(innerWidth * dpr); cv.height = Math.round(innerHeight * dpr);
  }

  // ---------- guardado (IndexedDB) ----------
  const DB = {
    open: () => new Promise((ok, no) => { const r = indexedDB.open("tmb_mundo", 1); r.onupgradeneeded = () => r.result.createObjectStore("mundos", { keyPath: "id" }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); }),
    async tx(mode, fn) { const db = await DB.open(); return new Promise((ok, no) => { const tx = db.transaction("mundos", mode), st = tx.objectStore("mundos"); const r = fn(st); tx.oncomplete = () => ok(r && r.result); tx.onerror = () => no(tx.error); }); },
    lista: () => DB.tx("readonly", (s) => s.getAll()),
    get: (id) => DB.tx("readonly", (s) => s.get(id)),
    put: (r) => DB.tx("readwrite", (s) => s.put(r)),
    del: (id) => DB.tx("readwrite", (s) => s.delete(id)),
  };
  async function guardar() {
    if (!rec) return;
    rec.jugador = { x: P.x, y: P.y, z: P.z, yaw: cam.yaw, pitch: cam.pitch, vuela: P.vuela };
    rec.t = t; rec.dia = dia; rec.cambios = W.cambios; rec.editado = Date.now();
    dirtySave = false;
    try { await DB.put(rec); } catch (e) { console.warn("No se pudo guardar", e); }
  }
  Mundo.lista = async () => { try { return (await DB.lista()).sort((a, b) => b.editado - a.editado); } catch (e) { return []; } };
  Mundo.crear = async (nombre) => {
    const r = { id: "m" + Date.now(), nombre: nombre || "Mi mundo", seed: Math.floor(Math.random() * 1e9), creado: Date.now(), editado: Date.now(), cambios: {}, t: 0.35, dia: 1 };
    await DB.put(r); return r;
  };
  Mundo.borrar = (id) => DB.del(id);

  // ---------- iniciar / salir ----------
  Mundo.soportado = () => { try { return !!document.createElement("canvas").getContext("webgl2"); } catch (e) { return false; } };
  Mundo.abrir = async function (id, salida) {
    onExit = salida;
    rec = await DB.get(id); if (!rec) throw new Error("mundo no encontrado");
    if (!layer) crearUI();
    layer.style.display = "block"; document.getElementById("stage").style.display = "none";
    gl = cv.getContext("webgl2", { antialias: !matchMedia("(pointer: coarse)").matches, powerPreference: "high-performance" });
    if (!gl) throw new Error("sin webgl2");
    if (!prog) {
      prog = compile(VSH, FSH); lineProg = compile(LVS, LFS);
      const q = 60000, idx = new Uint32Array(q * 6);
      for (let i = 0; i < q; i++) { const o = i * 4; idx.set([o, o + 1, o + 2, o, o + 2, o + 3], i * 6); }
      idxBuf = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
      lineas();
    }
    W = new M.World(rec.seed, rec.cambios || {});
    t = rec.t || 0.35; dia = rec.dia || 1; avisos = {};
    hot = Store.get("mundo_hot", hot);
    const j = rec.jugador;
    P = { x: j ? j.x : 0.5, y: 0, z: j ? j.z : 4.5, vy: 0, suelo: false, vuela: j ? !!j.vuela : false, moving: 0 };
    cam.yaw = j ? j.yaw : Math.PI; cam.pitch = j ? j.pitch : -0.25;
    // generar alrededor antes de empezar
    const pcx = Math.floor(P.x / CS), pcz = Math.floor(P.z / CS);
    for (let dz = -2; dz <= 2; dz++) for (let dx = -2; dx <= 2; dx++) { const cx = pcx + dx, cz = pcz + dz; W.chunks.set(cx + "," + cz, { cx, cz, data: W.generar(cx, cz), mesh: undefined, dirty: true }); }
    if (j) P.y = j.y;
    else { const sp = lugarSeguro(); P.x = sp[0] + 0.5; P.z = sp[2] + 0.5; P.y = sp[1] + 1; rec.jugador = { x: P.x, y: P.y, z: P.z, yaw: cam.yaw, pitch: cam.pitch }; }
    construirTMB(); resize(); pintarHot(); actualizarBotones();
    run = true; pausa = false; last = 0; cancelAnimationFrame(raf); raf = requestAnimationFrame(frame);
    addEventListener("keydown", onKey); addEventListener("keyup", onKey); addEventListener("resize", resize);
    cv.addEventListener("mousedown", onMouse); addEventListener("mouseup", onMouse); addEventListener("mousemove", onMouse);
    cv.addEventListener("wheel", onWheel, { passive: true }); cv.addEventListener("contextmenu", (e) => e.preventDefault());
    cv.addEventListener("pointerdown", onTouchDown); addEventListener("pointermove", onTouchMove); addEventListener("pointerup", onTouchUp); addEventListener("pointercancel", onTouchUp);
    document.addEventListener("visibilitychange", onHide);
    Sfx.stopMusic();
    toast(rec.nombre); aplicarCalidad(); tuto = null; hud.tutoEl.classList.remove("on"); setTimeout(() => run && tutoIniciar(), 1500);
  };
  // busca un lugar con pasto, sin agua ni árboles encima, cerca del inicio (y no dentro de la fábrica)
  function cargar(cx, cz) { const k = cx + "," + cz; if (!W.chunks.has(k)) W.chunks.set(k, { cx, cz, data: W.generar(cx, cz), mesh: undefined, dirty: true }); }
  function lugarSeguro() {
    for (let r = 0; r <= 80; r += 2) for (let a = 0; a < (r ? 16 : 1); a++) {
      const x = Math.round(Math.cos(a / 16 * Math.PI * 2) * r), z = 4 + Math.round(Math.sin(a / 16 * Math.PI * 2) * r);
      const h = W.altura(x, z);
      if (h <= M.WL + 1 || Math.hypot(x - M.LX, z - M.LZ) < 20 || Math.hypot(x - M.FX, z - M.FZ) < 18) continue;
      const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) cargar(cx + dx, cz + dz);
      const y = W.alturaSuelo(x, z); if (W.get(x, y, z) !== 1) continue;
      let libre = true;
      for (let dx = -2; dx <= 2 && libre; dx++) for (let dz = -2; dz <= 2 && libre; dz++) for (let dy = 1; dy <= 6; dy++) {
        const b = W.get(x + dx, y + dy, z + dz); if (b !== 0) { libre = false; break; }
      }
      if (libre) return [x, y, z];
    }
    return [0, W.alturaSuelo(0, 4), 4];
  }
  function onHide() { if (document.hidden && run) { guardar(); if (!pausa) abrirPausa(); } }
  async function salir() {
    await guardar();
    run = false; cancelAnimationFrame(raf); salirLock(); cerrarOv();
    for (const c of W.chunks.values()) if (c.mesh) { borrar(c.mesh[0]); borrar(c.mesh[1]); }
    W.chunks.clear();
    removeEventListener("keydown", onKey); removeEventListener("keyup", onKey); removeEventListener("resize", resize);
    removeEventListener("mouseup", onMouse); removeEventListener("mousemove", onMouse);
    removeEventListener("pointermove", onTouchMove); removeEventListener("pointerup", onTouchUp); removeEventListener("pointercancel", onTouchUp);
    document.removeEventListener("visibilitychange", onHide);
    keys = {}; layer.style.display = "none"; document.getElementById("stage").style.display = "";
    onExit && onExit();
  }
  Mundo._debug = () => ({ P, cam, W, target, camara, tuto: () => tuto, radio: () => RADIO, setT: (v) => (t = v), romper, poner, sel: (i) => { sel = i; pintarHot(); } });
  window.Mundo = Mundo;
})();
