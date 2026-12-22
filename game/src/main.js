// SOLAR SALT GP — a sunset kart racer on the salt flats.
// Six karts race three laps on an elevated indigo track edged with solar
// panels, past wind turbines and salt crystals. Drift to charge a boost,
// grab item cells (TURBO CELL / EMP RING / SOLAR SHIELD / TAR SLICK),
// and cross the finish first. Pseudo-3D segment projection, all art drawn
// with canvas paths, no assets, no network.
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const W = 1280, H = 720;
canvas.width = W; canvas.height = H;

const params = new URLSearchParams(location.search);
const SHOT = params.get("shot") || "";
let seed = (parseInt(params.get("seed") || "7", 10) || 7) >>> 0;
function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
function rr(a, b) { return a + rnd() * (b - a); }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function lerp(a, b, t) { return a + (b - a) * t; }
function overlap(x1, w1, x2, w2, pct) {
  const h1 = w1 * (pct || 1) / 2, h2 = w2 * (pct || 1) / 2;
  return !(x1 + h1 < x2 - h2 || x1 - h1 > x2 + h2);
}

// ---------- track ----------
const SEG = 200;              // segment length (world units)
const RUMBLE = 3;             // segments per rumble stripe
const ROAD_W = 2150;          // half road width
const CAM_H = 1180;           // camera height
const CAM_D = 0.84;           // camera depth (1/tan(fov/2))
const DRAW = 110;             // segments drawn ahead
const PLAYER_Z = CAM_H * CAM_D;
const MAX_SPEED = SEG * 62;
const CENTRIFUGAL = 0.31;
const TOTAL_LAPS = 3;

const segments = [];
function lastY() { return segments.length ? segments[segments.length - 1].p2.world.y : 0; }
function addSeg(curve, y) {
  const n = segments.length;
  segments.push({
    index: n, curve,
    p1: { world: { x: 0, y: lastY(), z: n * SEG }, camera: {}, screen: {} },
    p2: { world: { x: 0, y, z: (n + 1) * SEG }, camera: {}, screen: {} },
    sprites: [], karts: [], items: [], tar: null,
    color: Math.floor(n / RUMBLE) % 2,
  });
}
function addRoad(enter, hold, leave, curve, dy) {
  const startY = lastY(), endY = startY + dy * SEG, total = enter + hold + leave;
  for (let n = 0; n < enter; n++) addSeg(curve * (n / enter), lerp(startY, endY, n / total));
  for (let n = 0; n < hold; n++) addSeg(curve, lerp(startY, endY, (enter + n) / total));
  for (let n = 0; n < leave; n++) addSeg(curve * (1 - n / leave), lerp(startY, endY, (enter + hold + n) / total));
}
function buildTrack() {
  addRoad(25, 25, 25, 0, 0);          // start straight (grid + gantry)
  addRoad(30, 30, 30, 2.2, 8);        // sweeping right climb
  addRoad(25, 25, 25, -3.4, -6);      // left over the panel field
  addRoad(20, 20, 20, 0, 14);         // crest straight
  addRoad(35, 35, 35, 4.6, -12);      // hard right descent
  addRoad(25, 25, 25, -2.0, 4);       // turbine slalom
  addRoad(30, 30, 30, -4.2, 10);      // long left
  addRoad(20, 20, 20, 1.6, -18);      // drop to the flats
  addRoad(25, 25, 25, 0, 0);          // home straight
  // ease the last stretch back to start height
  const dy = -lastY() / SEG;
  addRoad(15, 15, 15, 0.8, dy);
  const n = segments.length;
  for (let i = 0; i < n; i++) {
    const s = segments[i];
    // roadside dressing, deterministic per segment
    const r = ((i * 2654435761) >>> 0) / 4294967296;
    if (i % 6 === 0) s.sprites.push({ kind: "panel", off: -1.85 });
    if (i % 6 === 3) s.sprites.push({ kind: "panel", off: 1.85 });
    if (i % 47 === 12) s.sprites.push({ kind: "turbine", off: r > 0.5 ? -3.4 : 3.4, ph: r * 6.28 });
    if (i % 9 === 4) s.sprites.push({ kind: "crystal", off: (r > 0.5 ? 1 : -1) * rr(1.5, 2.6), s: rr(0.6, 1.5) });
    if (i % 13 === 7) s.sprites.push({ kind: "pylon", off: r > 0.5 ? -1.35 : 1.35 });
    if (i % 26 === 20 && i > 30) {     // item cell row across the track
      s.items.push({ off: -0.55, taken: 0 }, { off: 0, taken: 0 }, { off: 0.55, taken: 0 });
    }
  }
  segments[32].gantry = true;
}
buildTrack();
const TRACK_LEN = segments.length * SEG;
function findSeg(z) { return segments[Math.floor(z / SEG) % segments.length]; }
function increase(start, inc, max) {
  let r = start + inc;
  while (r >= max) r -= max;
  while (r < 0) r += max;
  return r;
}

// ---------- racers ----------
const RIVALS = [
  { name: "VESPER", color: "#e83e6b", dark: "#8f1d3e", num: "7" },
  { name: "ORO",    color: "#ffb020", dark: "#9a6200", num: "3" },
  { name: "MIRA",   color: "#22c3aa", dark: "#0d6e5f", num: "9" },
  { name: "JUNO",   color: "#7c5cff", dark: "#42309e", num: "5" },
  { name: "PIKE",   color: "#3ea6ff", dark: "#175e9e", num: "8" },
];
const ITEMS = ["TURBO CELL", "EMP RING", "SOLAR SHIELD", "TAR SLICK"];
const state = {
  mode: "title",            // title | grid | race | finish
  t: 0, raceT: 0, countT: 0,
  pos: 0, playerX: 0, speed: 0, steer: 0, drift: 0, driftDir: 0,
  boostT: 0, spinT: 0, shieldT: 0, item: null, itemFlash: 0,
  lap: 1, lapT: 0, bestLap: 0, lastLap: 0, finished: 0, finalPos: 0,
  msg: "", msgT: 0, shake: 0, skyOff: 0, hillOff: 0, empT: 0,
  karts: [], particles: [], confetti: [],
};
function gridKarts() {
  state.karts = RIVALS.map((r, i) => ({
    ...r, z: (13 + Math.floor(i / 2) * 4.2) * SEG, off: (i % 2 ? 0.42 : -0.42),
    speed: 0, top: MAX_SPEED * rr(0.90, 0.965), lap: 1,
    dist: (13 + Math.floor(i / 2) * 4.2) * SEG,
    wob: rr(0, 6.28), slowT: 0, spinT: 0, finished: 0,
  }));
  state.pos = 2.2 * SEG; state.playerX = 0; state.speed = 0;
  state.lap = 1; state.dist = 0; state.item = null;
}
gridKarts();
function playerDist() { return (state.lap - 1) * TRACK_LEN + state.pos; }
function racePosition() {
  const pd = playerDist();
  let p = 1;
  for (const k of state.karts) if (k.dist > pd) p++;
  return p;
}

// ---------- input ----------
const keys = {};
if (typeof document.addEventListener === "function") {
  document.addEventListener("keydown", (e) => {
    keys[e.key.toLowerCase()] = true;
    if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].includes(e.key.toLowerCase())) e.preventDefault();
    if (state.mode === "title" && (e.key === "Enter" || e.key === " ")) startGrid();
    else if (state.mode === "finish" && e.key === "Enter") { state.mode = "title"; gridKarts(); }
    else if (e.key === " " && state.mode === "race") useItem();
  });
  document.addEventListener("keyup", (e) => { keys[e.key.toLowerCase()] = false; });
}
function startGrid() {
  gridKarts();
  state.mode = "grid"; state.countT = 3.6; state.raceT = 0; state.lapT = 0;
  state.bestLap = 0; state.msg = ""; state.particles = [];
}
function say(m) { state.msg = m; state.msgT = 2.2; }
function useItem() {
  if (!state.item || state.spinT > 0) return;
  const it = state.item; state.item = null;
  if (it === "TURBO CELL") { state.boostT = Math.max(state.boostT, 1.6); say("TURBO CELL!"); }
  else if (it === "SOLAR SHIELD") { state.shieldT = 6; say("SOLAR SHIELD UP"); }
  else if (it === "EMP RING") {
    state.empT = 0.7; let hit = 0;
    for (const k of state.karts) {
      const dz = k.dist - playerDist();
      if (dz > 0 && dz < TRACK_LEN * 0.09) { k.slowT = 2.4; k.spinT = 0.9; hit++; }
    }
    say(hit ? "EMP RING — " + hit + " KART" + (hit > 1 ? "S" : "") + " STALLED" : "EMP RING — NO TARGET");
  } else if (it === "TAR SLICK") {
    const seg = findSeg(state.pos - SEG * 2);
    seg.tar = { off: state.playerX, life: 14 };
    say("TAR SLICK DROPPED");
  }
}
function burst(x, y, colors, n, spread) {
  for (let i = 0; i < n; i++) state.particles.push({
    x, y, vx: rr(-spread, spread), vy: rr(-spread, spread * 0.4),
    life: rr(0.35, 0.9), t: 0, c: colors[(rnd() * colors.length) | 0], s: rr(2.5, 6),
  });
}

// ---------- update ----------
function update(dt) {
  state.t += dt;
  if (state.msgT > 0) state.msgT -= dt;
  if (state.itemFlash > 0) state.itemFlash -= dt;
  if (state.empT > 0) state.empT -= dt;
  for (const p of state.particles) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 520 * dt; }
  state.particles = state.particles.filter(p => p.t < p.life);
  if (state.mode === "grid") {
    state.countT -= dt;
    if (state.countT <= 0) { state.mode = "race"; say("GO!"); }
    return;
  }
  if (state.mode !== "race" && state.mode !== "finish") return;
  state.raceT += dt; state.lapT += dt;

  const playerSeg = findSeg(state.pos + PLAYER_Z);
  const speedPct = state.speed / MAX_SPEED;
  const dx = dt * 2.1 * speedPct;
  const startPos = state.pos;

  const left = keys["arrowleft"] || keys["a"], right = keys["arrowright"] || keys["d"];
  const up = keys["arrowup"] || keys["w"], down = keys["arrowdown"] || keys["s"];
  const driftKey = keys["shift"];
  state.steer = lerp(state.steer, (right ? 1 : 0) - (left ? 1 : 0), Math.min(1, dt * 9));

  if (state.spinT > 0) {
    state.spinT -= dt;
    state.speed = Math.max(0, state.speed - MAX_SPEED * 0.55 * dt);
  } else {
    if (left) state.playerX -= dx * (driftKey ? 1.55 : 1);
    if (right) state.playerX += dx * (driftKey ? 1.55 : 1);
    // drift charge: steering hard at speed with Shift held
    if (driftKey && (left || right) && speedPct > 0.42) {
      // solar strip: drifting on the glowing outer edge charges twice as
      // fast, but one twitch puts you on the salt and kills the charge
      const onStrip = Math.abs(state.playerX) > 0.80 && Math.abs(state.playerX) < 1.0;
      state.drift = Math.min(1, state.drift + dt * (onStrip ? 1.1 : 0.55));
      if (onStrip && state.msgT <= 0) say("SOLAR STRIP — CHARGE x2");
      state.driftDir = right ? 1 : -1;
      if (rnd() < 0.75) burst(W / 2 + state.playerX * 300 - state.driftDir * 90, 648,
        state.drift > 0.66 ? ["#ffd23e", "#ff8a2a", "#fff3b0"] : ["#9be7ff", "#e8fbff"], 2, 130);
    } else if (state.drift > 0) {
      if (state.drift > 0.34) { state.boostT = Math.max(state.boostT, 0.5 + state.drift * 1.1); say("DRIFT BOOST!"); }
      state.drift = 0;
    }
  }
  state.playerX -= dx * speedPct * playerSeg.curve * CENTRIFUGAL;

  const offRoad = Math.abs(state.playerX) > 1;
  const topSpeed = state.boostT > 0 ? MAX_SPEED * 1.28 : MAX_SPEED;
  if (state.boostT > 0) {
    state.boostT -= dt;
    state.speed += MAX_SPEED * 0.85 * dt;
    if (rnd() < 0.9) burst(W / 2 + state.playerX * 300 + rr(-46, 46), 664, ["#ff8a2a", "#ffd23e", "#ff5a3c"], 2, 60);
  } else if (up || state.mode === "finish") state.speed += MAX_SPEED * 0.42 * dt;
  else if (down) state.speed -= MAX_SPEED * 0.9 * dt;
  else state.speed -= MAX_SPEED * 0.16 * dt;
  if (offRoad && state.speed > MAX_SPEED * 0.34) {
    state.speed -= MAX_SPEED * 0.75 * dt;
    if (rnd() < 0.5) burst(W / 2 + state.playerX * 300, 660, ["#f6e3d8", "#ffffff"], 2, 90);
  }
  state.speed = clamp(state.speed, 0, topSpeed);
  state.playerX = clamp(state.playerX, -2.6, 2.6);
  if (state.shieldT > 0) state.shieldT -= dt;
  state.pos = increase(state.pos, dt * state.speed, TRACK_LEN);
  state.skyOff = increase(state.skyOff, playerSeg.curve * speedPct * dt * 6, 1280);
  state.hillOff = increase(state.hillOff, playerSeg.curve * speedPct * dt * 14, 1280);

  // lap crossing (wrap past start line)
  if (state.pos < startPos && state.mode === "race") {
    state.lastLap = state.lapT; state.lapT = 0;
    if (!state.bestLap || state.lastLap < state.bestLap) state.bestLap = state.lastLap;
    if (state.lap >= TOTAL_LAPS) {
      state.mode = "finish"; state.finalPos = racePosition();
      for (let i = 0; i < 130; i++) state.confetti.push({
        x: rr(0, W), y: rr(-260, -10), vx: rr(-40, 40), vy: rr(90, 230),
        c: ["#ffd23e", "#e83e6b", "#22c3aa", "#3ea6ff", "#ff8a2a"][(rnd() * 5) | 0],
        s: rr(5, 10), ph: rr(0, 6.28),
      });
      say(state.finalPos === 1 ? "YOU WIN THE SALT GP!" : "FINISH — P" + state.finalPos);
    } else {
      state.lap++;
      say(state.lap === TOTAL_LAPS ? "FINAL LAP!" : "LAP " + state.lap + " / " + TOTAL_LAPS);
    }
  }

  // item cells
  for (const it of playerSeg.items) {
    if (!it.taken && overlap(state.playerX, 0.62, it.off, 0.5, 1)) {
      it.taken = 6;
      if (!state.item) {
        state.item = ITEMS[(rnd() * ITEMS.length) | 0];
        state.itemFlash = 1.2;
        say("GOT " + state.item + " — SPACE TO USE");
        burst(W / 2 + state.playerX * 300, 560, ["#ffd23e", "#fff3b0", "#9be7ff"], 16, 190);
      }
    }
  }
  for (const s of segments) for (const it of s.items) if (it.taken > 0) it.taken -= dt;

  // rivals
  for (const k of state.karts) {
    const kSeg = findSeg(k.z);
    let top = k.top;
    const gap = k.dist - playerDist();
    if (gap > TRACK_LEN * 0.16) top *= 0.94;          // rubber band, gentle
    if (gap < -TRACK_LEN * 0.16) top *= 1.045;
    if (k.slowT > 0) { k.slowT -= dt; top *= 0.42; }
    if (k.spinT > 0) k.spinT -= dt;
    if (kSeg.tar && Math.abs(kSeg.tar.off - k.off) < 0.4 && k.slowT <= 0) {
      k.slowT = 2.2; k.spinT = 0.9; kSeg.tar = null; say(k.name + " HIT YOUR TAR!");
    }
    k.speed = clamp(k.speed + (k.speed < top ? MAX_SPEED * 0.36 : -MAX_SPEED * 0.8) * dt, 0, top);
    const oldZ = k.z;
    k.z = increase(k.z, dt * k.speed, TRACK_LEN);
    if (k.z < oldZ && k.lap < 99) k.lap++;
    k.dist = (k.lap - 1) * TRACK_LEN + k.z;
    k.wob += dt * (0.7 + Math.abs(kSeg.curve) * 0.12);
    const want = clamp(Math.sin(k.wob) * 0.55 - kSeg.curve * 0.09, -0.78, 0.78);
    k.off = lerp(k.off, want, Math.min(1, dt * 1.6));
    // collision with player
    if (overlap(state.pos + PLAYER_Z, SEG * 1.6, k.z, SEG * 1.6, 1) || Math.abs(((k.z - state.pos - PLAYER_Z) % TRACK_LEN + TRACK_LEN) % TRACK_LEN) < SEG * 1.1) {
      if (overlap(state.playerX, 0.66, k.off, 0.62, 0.85) && state.speed > k.speed * 0.92) {
        if (state.shieldT > 0) { k.slowT = 1.6; k.spinT = 0.8; say("SHIELD BUMP — " + k.name + " SPUN"); }
        else if (state.spinT <= 0) {
          state.spinT = 0.85; state.shake = 9; state.drift = 0;
          say("CLIPPED " + k.name + "!");
        }
        state.speed = Math.min(state.speed, k.speed * 0.9);
      }
    }
  }
  for (const s of segments) if (s.tar) { s.tar.life -= dt; if (s.tar.life <= 0) s.tar = null; }
  if (state.shake > 0) state.shake = Math.max(0, state.shake - dt * 26);
  for (const c of state.confetti) { c.x += (c.vx + Math.sin(state.t * 3 + c.ph) * 36) * dt; c.y += c.vy * dt; }
}

// ---------- drawing helpers ----------
function poly(x1, y1, x2, y2, x3, y3, x4, y4, color, alpha) {
  ctx.globalAlpha = alpha === undefined ? 1 : alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.lineTo(x3, y3); ctx.lineTo(x4, y4);
  ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 1;
}
function rect(x, y, w, h, color, alpha) {
  ctx.globalAlpha = alpha === undefined ? 1 : alpha;
  ctx.fillStyle = color; ctx.fillRect(x, y, w, h);
  ctx.globalAlpha = 1;
}
function circle(x, y, r, color, alpha) {
  ctx.globalAlpha = alpha === undefined ? 1 : alpha;
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill();
  ctx.globalAlpha = 1;
}
function text(str, x, y, size, color, align, weight) {
  ctx.font = (weight || "bold ") + size + "px 'DejaVu Sans', sans-serif";
  ctx.textAlign = align || "left";
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}
function shadowText(str, x, y, size, color, align) {
  text(str, x + 3, y + 3, size, "#1b1035", align);
  text(str, x, y, size, color, align);
}
function rrect(x, y, w, h, r, color, alpha) {
  ctx.globalAlpha = alpha === undefined ? 1 : alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 1;
}

// ---------- sky & backdrop ----------
function drawSky() {
  const bands = ["#2a1454", "#3d1a63", "#5b2168", "#83306a", "#b03a63",
    "#d94f57", "#f2704d", "#ff9448", "#ffb35c"];
  const bh = 372 / bands.length;
  for (let i = 0; i < bands.length; i++) rect(0, i * bh, W, bh + 1, bands[i]);
  // stars up top
  for (let i = 0; i < 70; i++) {
    const sx = ((i * 197.3) % W), sy = (i * 89.7) % 150;
    rect(sx, sy, 2.4, 2.4, "#ffffff", 0.25 + ((i * 37) % 10) / 16);
  }
  // banded sun, low over the flats
  const sunX = W * 0.68 - state.skyOff * 0.12, sunY = 318, sunR = 96;
  circle(sunX, sunY, sunR + 26, "#ff9448", 0.30);
  circle(sunX, sunY, sunR, "#ffd23e");
  circle(sunX, sunY - 14, sunR - 16, "#ffe27a");
  for (let i = 0; i < 4; i++) {
    const by = 16 + i * 20, chord = Math.sqrt(Math.max(0, sunR * sunR - by * by));
    rect(sunX - chord, sunY + by, chord * 2, 5 + i * 2.4, "#f2704d", 0.85);
  }
  // clouds: puffy layered lobes with a lit underside, below the HUD band
  for (let i = 0; i < 6; i++) {
    const cx = ((i * 389 - state.skyOff * 0.5) % (W + 420) + W + 420) % (W + 420) - 210;
    const cy = 148 + (i % 3) * 46 + (i * 13) % 20, cw = 120 + (i % 4) * 42;
    circle(cx + cw * 0.30, cy, cw * 0.20, "#5b2168", 0.72);
    circle(cx + cw * 0.55, cy - cw * 0.07, cw * 0.26, "#5b2168", 0.72);
    circle(cx + cw * 0.80, cy, cw * 0.18, "#5b2168", 0.72);
    rrect(cx + cw * 0.14, cy + cw * 0.08, cw * 0.78, 9, 4, "#83306a", 0.8);
    rect(cx + cw * 0.20, cy + cw * 0.08 + 8, cw * 0.66, 3.2, "#ffb35c", 0.9);
  }
  // far mesas, two parallax layers
  mesaLayer(state.hillOff * 0.45, 372, "#4a1e5e", 0.85, 1);
  mesaLayer(state.hillOff, 384, "#33154d", 1, 2);
}
function mesaLayer(off, baseY, color, alpha, variant) {
  ctx.globalAlpha = alpha; ctx.fillStyle = color;
  ctx.beginPath(); ctx.moveTo(0, baseY);
  for (let x = 0; x <= W; x += 32) {
    const wx = x + off;
    const h = 34 + 30 * Math.abs(Math.sin(wx * 0.004 * variant + variant * 2.1))
      + 16 * Math.sin(wx * 0.011 * variant);
    ctx.lineTo(x, baseY - h);
  }
  ctx.lineTo(W, baseY); ctx.closePath(); ctx.fill();
  ctx.globalAlpha = 1;
}

// ---------- roadside sprites (procedural, scaled by projection) ----------
function drawPanel(x, y, scale, side) {
  const w = 1520 * scale, h = 680 * scale;
  if (w < 3) return;
  const tilt = side * w * 0.16;
  // support legs
  ctx.strokeStyle = "#241243"; ctx.lineWidth = Math.max(1, 26 * scale);
  ctx.beginPath();
  ctx.moveTo(x - w * 0.32, y); ctx.lineTo(x - w * 0.32 + tilt * 0.4, y - h * 0.52);
  ctx.moveTo(x + w * 0.32, y); ctx.lineTo(x + w * 0.32 + tilt * 0.4, y - h * 0.52);
  ctx.stroke();
  // tilted panel face
  poly(x - w / 2, y - h * 0.46, x + w / 2, y - h * 0.46,
       x + w / 2 + tilt, y - h, x - w / 2 + tilt, y - h, "#16265e");
  poly(x - w / 2, y - h * 0.46, x + w / 2, y - h * 0.46,
       x + w / 2 + tilt, y - h, x - w / 2 + tilt, y - h, "#2a4bd8", 0.45);
  // cell grid + sunset glint
  ctx.strokeStyle = "#7fd4ff"; ctx.globalAlpha = 0.55;
  ctx.lineWidth = Math.max(0.7, 9 * scale);
  for (let i = 1; i < 5; i++) {
    const f = i / 5;
    ctx.beginPath();
    ctx.moveTo(x - w / 2 + w * f, y - h * 0.46);
    ctx.lineTo(x - w / 2 + tilt + w * f, y - h);
    ctx.stroke();
  }
  for (let i = 1; i < 3; i++) {
    const f = i / 3;
    ctx.beginPath();
    ctx.moveTo(lerp(x - w / 2, x - w / 2 + tilt, f), lerp(y - h * 0.46, y - h, f));
    ctx.lineTo(lerp(x + w / 2, x + w / 2 + tilt, f), lerp(y - h * 0.46, y - h, f));
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  poly(x - w * 0.34, y - h * 0.47, x - w * 0.05, y - h * 0.47,
       x - w * 0.05 + tilt, y - h * 0.99, x - w * 0.34 + tilt, y - h * 0.99, "#ffb35c", 0.34);
}
function drawTurbine(x, y, scale, phase) {
  const h = 3300 * scale;
  if (h < 6) return;
  ctx.strokeStyle = "#2a1650"; ctx.lineCap = "round";
  ctx.lineWidth = Math.max(1.2, 62 * scale);
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - h); ctx.stroke();
  const hubY = y - h, blade = h * 0.42, a0 = state.t * 1.15 + phase;
  ctx.strokeStyle = "#f4e9ff"; ctx.lineWidth = Math.max(1, 40 * scale);
  for (let i = 0; i < 3; i++) {
    const a = a0 + i * 2.094;
    ctx.beginPath(); ctx.moveTo(x, hubY);
    ctx.lineTo(x + Math.cos(a) * blade, hubY + Math.sin(a) * blade);
    ctx.stroke();
  }
  circle(x, hubY, Math.max(1.6, 74 * scale), "#ffd23e");
}
function drawCrystal(x, y, scale, s) {
  const h = 440 * scale * s, w = 175 * scale * s;
  if (h < 3) return;
  poly(x - w, y, x, y - h, x + w * 0.3, y, x, y, "#ffe9f2");
  poly(x, y - h, x + w, y, x + w * 0.3, y, x, y, "#ffb8d4");
  poly(x - w * 0.4, y, x - w * 0.1, y - h * 0.55, x + w * 0.45, y, x, y, "#ffffff", 0.8);
}
function drawPylon(x, y, scale) {
  const h = 590 * scale;
  if (h < 3) return;
  rect(x - 27 * scale, y - h, 54 * scale, h, "#241243");
  rect(x - 27 * scale, y - h, 54 * scale, h * 0.16, "#ffd23e");
  circle(x, y - h - 42 * scale, Math.max(1.4, 44 * scale), "#9be7ff");
  circle(x, y - h - 42 * scale, Math.max(2.4, 92 * scale), "#9be7ff", 0.30);
}
function drawItemCell(x, y, scale, phase) {
  const s = 600 * scale;
  if (s < 3) return;
  const bob = Math.sin(state.t * 3.2 + phase) * s * 0.10;
  const cy = y - s * 0.85 + bob;
  circle(x, cy, s * 0.78, "#ffd23e", 0.28);
  ctx.save(); ctx.translate(x, cy); ctx.rotate(Math.sin(state.t * 2.1 + phase) * 0.16);
  rrect(-s / 2, -s / 2, s, s, s * 0.2, "#ffd23e");
  rrect(-s / 2, -s / 2, s, s * 0.42, s * 0.2, "#ffe27a");
  text("?", 0, s * 0.34, s * 0.92, "#7a3c00", "center");
  ctx.restore();
}

// ---------- kart drawing (rear view, big tires + helmet + panel wing) ----------
function drawKart(x, y, w, color, dark, num, steer, spin, isPlayer) {
  const h = w * 0.62;
  ctx.save();
  ctx.translate(x, y);
  if (spin) ctx.rotate(Math.sin(state.t * 22) * 0.5);
  else ctx.rotate(steer * 0.055);
  // ground shadow
  ctx.globalAlpha = 0.34; ctx.fillStyle = "#0a0c2c";
  ctx.beginPath(); ctx.ellipse(0, -h * 0.02, w * 0.52, h * 0.13, 0, 0, 6.2832); ctx.fill();
  ctx.globalAlpha = 1;
  const tw = w * 0.21, th = h * 0.52;               // rear tires
  for (const s of [-1, 1]) {
    rrect(s * w * 0.40 - tw / 2, -th, tw, th, tw * 0.3, "#14101f");
    rrect(s * w * 0.40 - tw / 2, -th, tw, th * 0.34, tw * 0.3, "#2c2440");
    circle(s * w * 0.40, -th * 0.42, tw * 0.30, "#ffd23e");
    circle(s * w * 0.40, -th * 0.42, tw * 0.15, "#7a3c00");
    // front tires peeking out
    rrect(s * w * 0.335 - tw * 0.36, -h * 0.62, tw * 0.72, th * 0.72, tw * 0.24, "#1c1628");
  }
  // chassis + nose
  poly(-w * 0.34, -h * 0.30, w * 0.34, -h * 0.30, w * 0.26, -h * 0.78, -w * 0.26, -h * 0.78, dark);
  poly(-w * 0.30, -h * 0.36, w * 0.30, -h * 0.36, w * 0.23, -h * 0.76, -w * 0.23, -h * 0.76, color);
  // side pods
  rrect(-w * 0.44, -h * 0.52, w * 0.20, h * 0.26, w * 0.05, color);
  rrect(w * 0.24, -h * 0.52, w * 0.20, h * 0.26, w * 0.05, color);
  // seat + driver suit
  rrect(-w * 0.17, -h * 0.86, w * 0.34, h * 0.40, w * 0.07, "#241243");
  rrect(-w * 0.135, -h * 0.92, w * 0.27, h * 0.34, w * 0.07, color);
  rect(-w * 0.135, -h * 0.66, w * 0.27, h * 0.07, "#ffffff", 0.85);
  // arms to wheel
  ctx.strokeStyle = dark; ctx.lineCap = "round"; ctx.lineWidth = w * 0.055;
  ctx.beginPath();
  ctx.moveTo(-w * 0.13, -h * 0.84); ctx.lineTo(-w * 0.20, -h * 0.70);
  ctx.moveTo(w * 0.13, -h * 0.84); ctx.lineTo(w * 0.20, -h * 0.70);
  ctx.stroke();
  // helmet with visor stripe
  circle(0, -h * 1.02, w * 0.145, color);
  circle(0, -h * 1.06, w * 0.145, "#ffffff", 0.22);
  rrect(-w * 0.145, -h * 1.075, w * 0.29, h * 0.085, w * 0.04, "#14101f");
  rect(-w * 0.035, -h * 1.17, w * 0.07, h * 0.30, "#ffffff", 0.9);
  // solar-panel rear wing on struts
  ctx.strokeStyle = "#241243"; ctx.lineWidth = w * 0.035;
  ctx.beginPath();
  ctx.moveTo(-w * 0.16, -h * 0.55); ctx.lineTo(-w * 0.20, -h * 1.06);
  ctx.moveTo(w * 0.16, -h * 0.55); ctx.lineTo(w * 0.20, -h * 1.06);
  ctx.stroke();
  poly(-w * 0.46, -h * 1.10, w * 0.46, -h * 1.10, w * 0.42, -h * 1.30, -w * 0.42, -h * 1.30, "#16265e");
  poly(-w * 0.46, -h * 1.10, w * 0.46, -h * 1.10, w * 0.42, -h * 1.30, -w * 0.42, -h * 1.30, "#2a4bd8", 0.5);
  ctx.strokeStyle = "#7fd4ff"; ctx.globalAlpha = 0.8; ctx.lineWidth = Math.max(1, w * 0.012);
  for (let i = 1; i < 6; i++) {
    const f = i / 6;
    ctx.beginPath();
    ctx.moveTo(lerp(-w * 0.46, w * 0.46, f), -h * 1.10);
    ctx.lineTo(lerp(-w * 0.42, w * 0.42, f), -h * 1.30);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  text(num, 0, -h * 1.135, w * 0.17, "#ffd23e", "center");
  // exhausts
  circle(-w * 0.10, -h * 0.30, w * 0.038, "#0c0a14");
  circle(w * 0.10, -h * 0.30, w * 0.038, "#0c0a14");
  if (isPlayer && state.boostT > 0) {
    for (const s of [-1, 1]) {
      const fl = w * (0.34 + 0.13 * Math.sin(state.t * 40 + s));
      poly(s * w * 0.10 - w * 0.045, -h * 0.27, s * w * 0.10 + w * 0.045, -h * 0.27,
           s * w * 0.10, -h * 0.27 + fl, s * w * 0.10, -h * 0.27 + fl, "#ff8a2a");
      poly(s * w * 0.10 - w * 0.024, -h * 0.27, s * w * 0.10 + w * 0.024, -h * 0.27,
           s * w * 0.10, -h * 0.27 + fl * 0.62, s * w * 0.10, -h * 0.27 + fl * 0.62, "#ffe27a");
    }
  }
  ctx.restore();
}

// ---------- road rendering ----------
function project(p, camX, camY, camZ) {
  p.camera.x = (p.world.x || 0) - camX;
  p.camera.y = (p.world.y || 0) - camY;
  p.camera.z = (p.world.z || 0) - camZ;
  p.screen.scale = CAM_D / Math.max(1, p.camera.z);
  p.screen.x = Math.round(W / 2 + p.screen.scale * p.camera.x * W / 2);
  p.screen.y = Math.round(H / 2 - p.screen.scale * p.camera.y * H / 2);
  p.screen.w = Math.round(p.screen.scale * ROAD_W * W / 2);
}
function drawSegment(x1, y1, w1, x2, y2, w2, colorIdx, seg) {
  const salt = colorIdx ? "#f7d9c8" : "#f3cdb4";
  rect(0, y2, W, y1 - y2, salt);
  // salt mirror streaks + crystal sparkle on the flats
  const r1 = w1 * 1.16, r2 = w2 * 1.16;
  if (seg.index % 2 === 0) {
    rect(0, y2, Math.max(0, x2 - r2), Math.max(1, (y1 - y2) * 0.4), "#ffe9d8", 0.55);
    rect(x2 + r2, y2, W - x2 - r2, Math.max(1, (y1 - y2) * 0.4), "#ffe9d8", 0.55);
  }
  // rumble curbs: white / gold hard isolation band
  const curb = colorIdx ? "#ffb703" : "#ffffff";
  poly(x1 - r1, y1, x1 + r1, y1, x2 + r2, y2, x2 - r2, y2, curb);
  // indigo solar road, two dark tones only (never mid grey-blue)
  poly(x1 - w1, y1, x1 + w1, y1, x2 + w2, y2, x2 - w2, y2, colorIdx ? "#142654" : "#0c1838");
  // panel lattice: cross seams + longitudinal cell lines
  if (seg.index % 2 === 0 && y1 - y2 > 2) {
    ctx.strokeStyle = "#2a4bd8"; ctx.globalAlpha = 0.5;
    ctx.lineWidth = Math.max(0.8, w1 * 0.006);
    ctx.beginPath(); ctx.moveTo(x1 - w1, y1); ctx.lineTo(x1 + w1, y1); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  for (const f of [-0.5, 0.5]) {
    poly(x1 + w1 * f - w1 * 0.008, y1, x1 + w1 * f + w1 * 0.008, y1,
         x2 + w2 * f + w2 * 0.008, y2, x2 + w2 * f - w2 * 0.008, y2, "#2a4bd8", 0.55);
  }
  // glowing edge lines
  for (const s of [-1, 1]) {
    poly(x1 + s * w1 * 0.965 - w1 * 0.016, y1, x1 + s * w1 * 0.965 + w1 * 0.016, y1,
         x2 + s * w2 * 0.965 + w2 * 0.016, y2, x2 + s * w2 * 0.965 - w2 * 0.016, y2,
         s < 0 ? "#00f5d4" : "#ffb703");
  }
  // centre dashes / direction chevrons
  if (colorIdx) {
    poly(x1 - w1 * 0.035, y1, x1 + w1 * 0.035, y1, x2 + w2 * 0.035, y2, x2 - w2 * 0.035, y2, "#e8fbff", 0.9);
  }
  // start/finish checker band + grid boxes
  if (seg.index >= 2 && seg.index <= 3) {
    const cols = 10;
    for (let i = 0; i < cols; i++) {
      const f1 = -1 + 2 * i / cols, f2 = -1 + 2 * (i + 1) / cols;
      if ((i + seg.index) % 2 === 0)
        poly(x1 + w1 * f1, y1, x1 + w1 * f2, y1, x2 + w2 * f2, y2, x2 + w2 * f1, y2, "#ffffff");
    }
  }
  if (seg.index >= 11 && seg.index <= 25 && seg.index % 3 === 2) {
    ctx.strokeStyle = "#ffffff"; ctx.globalAlpha = 0.85;
    ctx.lineWidth = Math.max(1, w1 * 0.012);
    for (const s of [-0.42, 0.42]) {
      ctx.beginPath();
      ctx.moveTo(x1 + w1 * (s - 0.30), y1); ctx.lineTo(x1 + w1 * (s + 0.30), y1);
      ctx.lineTo(x2 + w2 * (s + 0.30), y2); ctx.lineTo(x2 + w2 * (s - 0.30), y2);
      ctx.closePath(); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  // tar slick
  if (seg.tar) {
    const tx = lerp(x2, x1, 0.5) + lerp(w2, w1, 0.5) * seg.tar.off;
    const ty = lerp(y2, y1, 0.5), tw = lerp(w2, w1, 0.5) * 0.42;
    ctx.globalAlpha = 0.92; ctx.fillStyle = "#12081f";
    ctx.beginPath(); ctx.ellipse(tx, ty, tw, tw * 0.24, 0, 0, 6.2832); ctx.fill();
    ctx.globalAlpha = 0.55; ctx.fillStyle = "#7c5cff";
    ctx.beginPath(); ctx.ellipse(tx - tw * 0.3, ty - tw * 0.05, tw * 0.4, tw * 0.08, -0.2, 0, 6.2832); ctx.fill();
    ctx.globalAlpha = 1;
  }
}
function drawGantry(seg) {
  const p = seg.p1.screen, w = p.w;
  if (!w || p.y < 60 || p.y > H + 200) return;
  const topY = p.y - w * 0.62, postW = Math.max(3, w * 0.045);
  rect(p.x - w * 1.12 - postW / 2, topY, postW, p.y - topY, "#241243");
  rect(p.x + w * 1.12 - postW / 2, topY, postW, p.y - topY, "#241243");
  // solar banner
  poly(p.x - w * 1.18, topY + w * 0.16, p.x + w * 1.18, topY + w * 0.16,
       p.x + w * 1.10, topY - w * 0.05, p.x - w * 1.10, topY - w * 0.05, "#16265e");
  ctx.strokeStyle = "#7fd4ff"; ctx.globalAlpha = 0.6; ctx.lineWidth = Math.max(0.8, w * 0.008);
  for (let i = 1; i < 10; i++) {
    const f = -1.18 + 2.36 * i / 10;
    ctx.beginPath(); ctx.moveTo(p.x + w * f, topY + w * 0.16);
    ctx.lineTo(p.x + w * f * 0.94, topY - w * 0.05); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  if (w > 60) shadowText("SOLAR SALT GP", p.x, topY + w * 0.115, Math.min(64, w * 0.13), "#ffd23e", "center");
  // start lights
  const lit = state.mode === "grid" ? Math.ceil(3.6 - state.countT) : 4;
  for (let i = 0; i < 3; i++) {
    const lx = p.x + (i - 1) * w * 0.22, ly = topY + w * 0.30;
    circle(lx, ly, Math.max(3, w * 0.055), "#14101f");
    const on = state.mode !== "grid" || lit > i;
    circle(lx, ly, Math.max(2.2, w * 0.042),
      state.mode === "grid" ? (on ? "#ff3b30" : "#5a1a1a") : "#2ee66b");
  }
}

function render() {
  drawSky();
  const baseSeg = findSeg(state.pos);
  const basePct = (state.pos % SEG) / SEG;
  const playerSeg = findSeg(state.pos + PLAYER_Z);
  const playerPct = ((state.pos + PLAYER_Z) % SEG) / SEG;
  const playerY = lerp(playerSeg.p1.world.y, playerSeg.p2.world.y, playerPct);
  // grid/title: raise the camera so the whole 2x3 grid reads
  const camLift = (state.mode === "grid" || state.mode === "title") ? 1.55 : 1;
  let maxY = H;
  let x = 0, dx = -(baseSeg.curve * basePct);
  const shakeX = state.shake ? rr(-state.shake, state.shake) : 0;
  const shakeY = state.shake ? rr(-state.shake, state.shake) * 0.6 : 0;

  for (let n = 0; n < DRAW; n++) {
    const seg = segments[(baseSeg.index + n) % segments.length];
    seg.looped = seg.index < baseSeg.index;
    seg.fog = Math.pow(n / DRAW, 2.2);
    seg.clip = maxY;
    const camZ = state.pos - (seg.looped ? TRACK_LEN : 0);
    project(seg.p1, state.playerX * ROAD_W - x, playerY + CAM_H * camLift, camZ);
    project(seg.p2, state.playerX * ROAD_W - x - dx, playerY + CAM_H * camLift, camZ);
    x += dx; dx += seg.curve;
    seg.p1.screen.x += shakeX; seg.p2.screen.x += shakeX;
    seg.p1.screen.y += shakeY; seg.p2.screen.y += shakeY;
    if (seg.p1.camera.z <= CAM_D || seg.p2.screen.y >= seg.p1.screen.y || seg.p2.screen.y >= maxY) continue;
    drawSegment(seg.p1.screen.x, seg.p1.screen.y, seg.p1.screen.w,
                seg.p2.screen.x, seg.p2.screen.y, seg.p2.screen.w, seg.color, seg);
    maxY = seg.p1.screen.y;
  }
  // sunset haze near horizon
  rect(0, 340, W, 46, "#ff9448", 0.16);

  // sprites + karts + items, far to near
  for (let n = DRAW - 1; n > 0; n--) {
    const seg = segments[(baseSeg.index + n) % segments.length];
    const scale = seg.p1.screen.scale;
    if (!scale || seg.p1.camera.z <= CAM_D) continue;
    const clipY = seg.clip;
    for (const sp of seg.sprites) {
      const sx = seg.p1.screen.x + scale * sp.off * ROAD_W * W / 2;
      const sy = seg.p1.screen.y;
      if (sy > clipY + 4 && sp.kind !== "turbine") continue;
      if (sp.kind === "panel") drawPanel(sx, sy, scale * 640, Math.sign(sp.off));
      else if (sp.kind === "turbine") drawTurbine(sx, sy, scale * 640, sp.ph);
      else if (sp.kind === "crystal") drawCrystal(sx, sy, scale * 640, sp.s);
      else if (sp.kind === "pylon") drawPylon(sx, sy, scale * 640);
    }
    for (const it of seg.items) {
      if (it.taken > 0) continue;
      const sx = seg.p1.screen.x + scale * it.off * ROAD_W * W / 2;
      // ground glow ring so the pickup reads at thumbnail size
      ctx.globalAlpha = 0.5; ctx.fillStyle = "#ffd23e";
      ctx.beginPath();
      ctx.ellipse(sx, seg.p1.screen.y, 300 * scale * 640, 64 * scale * 640, 0, 0, 6.2832);
      ctx.fill(); ctx.globalAlpha = 1;
      drawItemCell(sx, seg.p1.screen.y, scale * 640, seg.index + it.off * 4);
    }
    if (seg.gantry) drawGantry(seg);
    for (const k of state.karts) {
      if (findSeg(k.z) !== seg) continue;
      const pct = (k.z % SEG) / SEG;
      const kScale = lerp(seg.p1.screen.scale, seg.p2.screen.scale, pct);
      const kx = lerp(seg.p1.screen.x, seg.p2.screen.x, pct) + kScale * k.off * ROAD_W * W / 2;
      const ky = lerp(seg.p1.screen.y, seg.p2.screen.y, pct);
      const kw = 1280 * kScale * 640;
      if (kw < 4 || ky > clipY + kw * 0.2) continue;
      drawKart(kx, ky, kw, k.color, k.dark, k.num, 0, k.spinT > 0, false);
      if (kw > 66) shadowText(k.name, kx, ky - kw * 0.92, Math.min(21, kw * 0.13), "#ffffff", "center");
      if (k.slowT > 0 && kw > 40) shadowText("!", kx + kw * 0.34, ky - kw * 0.86, kw * 0.3, "#ffd23e", "center");
    }
  }

  // EMP shock ring
  if (state.empT > 0) {
    const f = 1 - state.empT / 0.7;
    ctx.globalAlpha = 0.85 * (1 - f);
    ctx.strokeStyle = "#9be7ff"; ctx.lineWidth = 10 - f * 6;
    ctx.beginPath();
    ctx.ellipse(W / 2 + state.playerX * 300, 636, 120 + f * 560, 34 + f * 150, 0, 0, 6.2832);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // player kart
  const px = W / 2 + state.playerX * 300;
  const bounce = state.speed > 0 ? Math.sin(state.t * 26) * (state.speed / MAX_SPEED) * 2.4 : 0;
  if (state.shieldT > 0) {
    circle(px, 586 + bounce, 148, "#ffd23e", 0.20);
    ctx.strokeStyle = "#ffd23e"; ctx.globalAlpha = 0.85; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(px, 586 + bounce, 148, 0, 6.2832); ctx.stroke();
    ctx.globalAlpha = 1;
  }
  drawKart(px, 676 + bounce, 252, "#ff4a2d", "#9e2410", "1",
           state.steer + state.driftDir * state.drift * 0.8, state.spinT > 0, true);
  // drift sparks already spawned as particles; draw them
  for (const p of state.particles) {
    circle(p.x, p.y, p.s * (1 - p.t / p.life), p.c, 1 - p.t / p.life);
  }
  // boost speed lines
  if (state.boostT > 0) {
    ctx.strokeStyle = "#ffe27a"; ctx.globalAlpha = 0.55; ctx.lineWidth = 3.4;
    for (let i = 0; i < 14; i++) {
      const ly = ((i * 173 + state.t * 900) % H);
      const side = i % 2 ? 1 : -1;
      const lx = side > 0 ? W - (i * 37) % 150 : (i * 41) % 150;
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(lx - side * 46, ly + 130); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  drawHUD();
  if (state.mode === "title") drawTitle();
  if (state.mode === "grid") drawCountdown();
  if (state.mode === "finish") drawFinish();
}

// ---------- HUD ----------
function fmtTime(s) {
  const m = Math.floor(s / 60), ss = Math.floor(s % 60), cs = Math.floor((s % 1) * 100);
  return m + ":" + String(ss).padStart(2, "0") + "." + String(cs).padStart(2, "0");
}
const ORD = ["1ST", "2ND", "3RD", "4TH", "5TH", "6TH"];
function drawHUD() {
  if (state.mode === "title") return;
  // lap counter, top left, thumbnail-bold
  rrect(22, 20, 324, 104, 16, "#0a0c2c", 0.72);
  text("LAP", 44, 62, 30, "#9be7ff");
  shadowText(state.lap + " / " + TOTAL_LAPS, 44, 112, 52, "#ffffff");
  text(fmtTime(state.raceT), 324, 62, 27, "#ffd23e", "right");
  if (state.bestLap) text("BEST " + fmtTime(state.bestLap), 324, 94, 19, "#cdbcf5", "right");
  // position, top right
  rrect(W - 274, 20, 252, 104, 16, "#0a0c2c", 0.72);
  text("POS", W - 252, 62, 30, "#9be7ff");
  shadowText(ORD[racePosition() - 1], W - 44, 112, 52, "#ffd23e", "right");
  text("/ 6", W - 252, 112, 30, "#cdbcf5");
  drawMinimap(W - 150, 196);
  // item slot, bottom left
  const flash = state.itemFlash > 0 && Math.floor(state.t * 8) % 2 === 0;
  rrect(22, H - 138, 252, 116, 16, flash ? "#ffd23e" : "#0a0c2c", flash ? 0.95 : 0.72);
  text("ITEM  [SPACE]", 44, H - 100, 21, flash ? "#7a3c00" : "#9be7ff");
  if (state.item) {
    rrect(44, H - 92, 52, 52, 10, "#ffd23e");
    text("?", 70, H - 52, 42, "#7a3c00", "center");
    text(state.item, 108, H - 58, 23, flash ? "#7a3c00" : "#ffffff");
  } else text("— drive through a ? cell —", 44, H - 56, 19, "#8d84b8");
  // speed + drift charge, bottom right
  rrect(W - 274, H - 138, 252, 116, 16, "#0a0c2c", 0.72);
  text(state.boostT > 0 ? "BOOST!" : "DRIFT", W - 252, H - 104, 21,
       state.boostT > 0 ? "#ffd23e" : "#9be7ff");
  rrect(W - 252, H - 96, 208, 15, 7, "#241243");
  if (state.drift > 0)
    rrect(W - 252, H - 96, 208 * state.drift, 15, 7, state.drift > 0.66 ? "#ffd23e" : "#00f5d4");
  const kmh = Math.round(state.speed / MAX_SPEED * 148);
  shadowText(String(kmh), W - 118, H - 34, 54, "#ffffff", "right");
  text("km/h", W - 44, H - 34, 24, "#9be7ff", "right");
  // centre message
  if (state.msgT > 0 && state.mode === "race") {
    ctx.globalAlpha = Math.min(1, state.msgT);
    shadowText(state.msg, W / 2, 168, 44, "#ffd23e", "center");
    ctx.globalAlpha = 1;
  }
}
function drawMinimap(cx, cy) {
  // stylised closed loop of the circuit; dots sit by race progress
  rrect(cx - 92, cy - 66, 184, 132, 16, "#0a0c2c", 0.66);
  const loop = [[0,-46],[38,-42],[62,-24],[58,2],[70,26],[48,46],[12,40],
    [-16,50],[-48,42],[-66,18],[-54,-8],[-68,-30],[-38,-48]];
  const at = (frac) => {
    const f = ((frac % 1) + 1) % 1, n = loop.length;
    const i = Math.floor(f * n), t = f * n - i;
    const a = loop[i], b = loop[(i + 1) % n];
    return [cx + lerp(a[0], b[0], t), cy + lerp(a[1], b[1], t)];
  };
  ctx.strokeStyle = "#7fd4ff"; ctx.lineWidth = 6; ctx.lineJoin = "round";
  ctx.beginPath();
  loop.forEach((p, i) => { if (i === 0) ctx.moveTo(cx + p[0], cy + p[1]); else ctx.lineTo(cx + p[0], cy + p[1]); });
  ctx.closePath(); ctx.stroke();
  ctx.strokeStyle = "#0c1838"; ctx.lineWidth = 2.4;
  ctx.beginPath();
  loop.forEach((p, i) => { if (i === 0) ctx.moveTo(cx + p[0], cy + p[1]); else ctx.lineTo(cx + p[0], cy + p[1]); });
  ctx.closePath(); ctx.stroke();
  const start = at(0);
  rect(start[0] - 6, start[1] - 6, 12, 12, "#ffffff");
  rect(start[0] - 6, start[1] - 6, 6, 6, "#14101f");
  rect(start[0], start[1], 6, 6, "#14101f");
  for (const k of state.karts) {
    const q = at(k.z / TRACK_LEN);
    circle(q[0], q[1], 5.5, k.color);
  }
  const pq = at(state.pos / TRACK_LEN);
  circle(pq[0], pq[1], 8.5, "#ffffff");
  circle(pq[0], pq[1], 5.8, "#ff4a2d");
}
function drawTitle() {
  rrect(W / 2 - 470, 96, 940, 300, 26, "#0a0c2c", 0.62);
  shadowText("SOLAR SALT GP", W / 2, 212, 104, "#ffd23e", "center");
  text("SUNSET KART RACING ON THE SALT FLATS", W / 2, 262, 30, "#9be7ff", "center");
  text("6 karts · 3 laps · drift-boost · item cells", W / 2, 308, 27, "#ffffff", "center");
  text("ARROWS / WASD drive    SHIFT drift    SPACE use item", W / 2, 352, 25, "#cdbcf5", "center");
  if (Math.floor(state.t * 1.6) % 2 === 0)
    shadowText("PRESS ENTER TO RACE", W / 2, 452, 40, "#ffffff", "center");
}
function drawCountdown() {
  const n = Math.ceil(state.countT - 0.6);
  const label = state.countT > 0.6 ? String(clamp(n, 1, 3)) : "GO!";
  rrect(W / 2 - 330, 92, 660, 128, 22, "#0a0c2c", 0.66);
  shadowText(label === "GO!" ? "GO!" : label, W / 2, 190, 96,
             label === "GO!" ? "#2ee66b" : "#ffd23e", "center");
  text("LAP 1 / " + TOTAL_LAPS + " — 6 KARTS ON THE GRID", W / 2, 262, 27, "#ffffff", "center");
}
function drawFinish() {
  for (const c of state.confetti) {
    ctx.save(); ctx.translate(c.x, c.y); ctx.rotate(state.t * 4 + c.ph);
    rect(-c.s / 2, -c.s / 4, c.s, c.s / 2, c.c);
    ctx.restore();
  }
  rrect(W / 2 - 420, 108, 840, 470, 26, "#0a1128", 0.92);
  ctx.strokeStyle = "#ffd166"; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(W / 2 - 420 + 26, 108); ctx.lineTo(W / 2 + 420 - 26, 108);
  ctx.quadraticCurveTo(W / 2 + 420, 108, W / 2 + 420, 134);
  ctx.lineTo(W / 2 + 420, 552); ctx.quadraticCurveTo(W / 2 + 420, 578, W / 2 + 394, 578);
  ctx.lineTo(W / 2 - 394, 578); ctx.quadraticCurveTo(W / 2 - 420, 578, W / 2 - 420, 552);
  ctx.lineTo(W / 2 - 420, 134); ctx.quadraticCurveTo(W / 2 - 420, 108, W / 2 - 394, 108);
  ctx.closePath(); ctx.stroke();
  // checker strip
  for (let i = 0; i < 28; i++) {
    rect(W / 2 - 420 + i * 30, 108, 30, 15, i % 2 ? "#14101f" : "#ffffff");
    rect(W / 2 - 420 + i * 30, 123, 30, 15, i % 2 ? "#ffffff" : "#14101f");
  }
  shadowText(state.finalPos === 1 ? "FINISH — 1ST PLACE!" : "FINISH — " + ORD[state.finalPos - 1],
             W / 2, 216, 62, "#ffd23e", "center");
  const rows = [{ name: "YOU", color: "#ff4a2d", dist: playerDist(), you: true },
    ...state.karts.map(k => ({ name: k.name, color: k.color, dist: k.dist }))]
    .sort((a, b) => b.dist - a.dist);
  rows.forEach((r, i) => {
    const y = 272 + i * 44;
    if (r.you) rrect(W / 2 - 360, y - 32, 720, 40, 10, "#ffd23e", 0.22);
    text(ORD[i], W / 2 - 330, y, 30, i === 0 ? "#ffd23e" : "#cdbcf5");
    circle(W / 2 - 218, y - 10, 11, r.color);
    text(r.name, W / 2 - 192, y, 30, r.you ? "#ffffff" : "#e8e2ff");
    text(r.you ? fmtTime(state.raceT) : (i === 0 ? "—" : "+" + ((rows[0].dist - r.dist) / MAX_SPEED).toFixed(1) + "s"),
         W / 2 + 330, y, 28, "#9be7ff", "right");
  });
  text("BEST LAP " + (state.bestLap ? fmtTime(state.bestLap) : "—") + "    ·    ENTER — RACE AGAIN",
       W / 2, 556, 25, "#ffffff", "center");
}

// ---------- tiny synth (browser only, starts on first key) ----------
let audio = null;
function beep(freq, dur, type, gain) {
  try {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator(), g = audio.createGain();
    o.type = type || "square"; o.frequency.value = freq;
    g.gain.setValueAtTime(gain || 0.05, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + dur);
    o.connect(g); g.connect(audio.destination);
    o.start(); o.stop(audio.currentTime + dur);
  } catch (e) { /* silent where audio is unavailable */ }
}
if (typeof document.addEventListener === "function" && !SHOT) {
  document.addEventListener("keydown", (e) => {
    if (e.key === "Enter") beep(660, 0.16, "square", 0.05);
    if (e.key === " ") beep(880, 0.12, "triangle", 0.06);
  });
}

// ---------- screenshot poses (real game state, deterministic) ----------
function poseShot(name) {
  state.t = 12.4;
  if (name === "grid" || name === "title") {
    gridKarts();
    state.mode = name === "grid" ? "grid" : "title";
    state.countT = 2.4; state.pos = 0.5 * SEG; state.playerX = 0;
    state.raceT = 0; state.lap = 1;
  } else if (name === "play" || name === "item") {
    gridKarts();
    state.mode = "race"; state.lap = 2; state.raceT = 74.36; state.bestLap = 38.42;
    // mid sweeping-right climb, item row ahead, rivals in frame
    state.pos = 100 * SEG; state.playerX = -0.18;
    state.speed = MAX_SPEED * 0.94; state.steer = 0.7;
    state.drift = 0.82; state.driftDir = 1;
    state.item = name === "item" ? null : "EMP RING";
    state.msg = name === "item" ? "EMP RING — 2 KARTS STALLED" : "DRIFT BOOST!";
    state.msgT = 2;
    if (name === "item") state.empT = 0.42;
    const spots = [[12, -0.45], [36, 0.38], [54, -0.08], [-13, 0.34], [-30, -0.5]];
    state.karts.forEach((k, i) => {
      k.z = increase(state.pos + PLAYER_Z + spots[i][0] * SEG, 0, TRACK_LEN);
      k.off = spots[i][1]; k.lap = 2;
      k.dist = TRACK_LEN + state.pos + PLAYER_Z + spots[i][0] * SEG;
      k.speed = MAX_SPEED * 0.9;
      if (name === "item" && i < 2) { k.slowT = 2; k.spinT = 0.8; }
    });
    for (let i = 0; i < 26; i++)
      burst(W / 2 - 150 + rr(-30, 30), 650 + rr(-14, 10),
            ["#ffd23e", "#ff8a2a", "#fff3b0"], 1, 150);
    for (const p of state.particles) { p.t = p.life * rr(0.1, 0.6); p.x += p.vx * 0.16; p.y += p.vy * 0.16; }
  } else if (name === "finish") {
    gridKarts();
    state.mode = "finish"; state.lap = 3; state.finalPos = 1;
    state.raceT = 116.83; state.bestLap = 37.95;
    state.pos = (segments.length - 7) * SEG; state.playerX = 0.05;
    state.speed = MAX_SPEED * 0.8;
    state.karts.forEach((k, i) => {
      k.z = increase(state.pos - (12 + i * 10) * SEG, 0, TRACK_LEN);
      k.off = [-0.45, 0.4, -0.15, 0.55, -0.6][i];
      k.lap = 3; k.dist = 2 * TRACK_LEN + state.pos - (i + 1) * SEG * 7;
    });
    for (let i = 0; i < 130; i++) state.confetti.push({
      x: rr(0, W), y: rr(0, 560), vx: 0, vy: 0,
      c: ["#ffd23e", "#e83e6b", "#22c3aa", "#3ea6ff", "#ff8a2a"][(rnd() * 5) | 0],
      s: rr(6, 12), ph: rr(0, 6.28),
    });
  }
  render();
}

// ---------- main loop ----------
if (SHOT) {
  poseShot(SHOT);
} else {
  let last = performance.now();
  const frame = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(dt);
    render();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
