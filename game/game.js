"use strict";
/* ============================================================
   SKYHARBOR RUN — a chase-view flight game.
   Zero dependencies. Canvas 2D pseudo-3D terrain, 8 rings,
   one runway, four ways to end the day.
   ============================================================ */

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const mini = document.getElementById("minimap");
const mctx = mini.getContext("2d");

let W = 0, H = 0;
function resize() {
  W = canvas.width = window.innerWidth;
  H = canvas.height = window.innerHeight;
}
window.addEventListener("resize", resize);
resize();

/* ---------------- Course layout (metres) ---------------- */
const COURSE_LEN = 11800;          // start of runway threshold
const RUNWAY_LEN = 850;
const RUNWAY_HALF = 23;            // 46 m wide
const RING_R = 26;                 // ring radius, metres
const rings = [];
(function buildRings() {
  const defs = [
    { z: 1500,  x: 0,    alt: 760 },
    { z: 2700,  x: -180, alt: 700 },
    { z: 3900,  x: 160,  alt: 820 },
    { z: 5100,  x: -60,  alt: 640 },
    { z: 6300,  x: 240,  alt: 740 },
    { z: 7500,  x: -240, alt: 680 },
    { z: 8700,  x: 90,   alt: 560 },
    { z: 9900,  x: -40,  alt: 430 }
  ];
  for (const d of defs) rings.push({ z: d.z, x: d.x, alt: d.alt, hit: false, passed: false });
})();

/* ---------------- Audio (synthesised only) ---------------- */
let audioCtx = null;
let muted = false;
function audio() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  if (audioCtx && audioCtx.state === "suspended") audioCtx.resume();
  return audioCtx;
}
function tone(freq, t0, dur, type, vol, slideTo) {
  if (muted) return;
  const ac = audio(); if (!ac) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type || "sine";
  o.frequency.setValueAtTime(freq, ac.currentTime + t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, ac.currentTime + t0 + dur);
  g.gain.setValueAtTime(0.0001, ac.currentTime + t0);
  g.gain.exponentialRampToValueAtTime(vol, ac.currentTime + t0 + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + t0 + dur);
  o.connect(g); g.connect(ac.destination);
  o.start(ac.currentTime + t0); o.stop(ac.currentTime + t0 + dur + 0.05);
}
function sndRing()  { tone(880, 0, 0.16, "sine", 0.22); tone(1318, 0.09, 0.24, "sine", 0.22); }
function sndLand()  { tone(523, 0, 0.16, "triangle", 0.25); tone(659, 0.13, 0.16, "triangle", 0.25); tone(784, 0.26, 0.3, "triangle", 0.28); }
function sndCrash() { tone(140, 0, 0.55, "sawtooth", 0.3, 38); tone(70, 0.05, 0.6, "square", 0.2, 30); }

/* ---------------- Game state ---------------- */
const S = {
  mode: "menu",            // menu | flying | paused | ended
  t: 0,                    // elapsed flying seconds
  dist: 0,                 // metres along course heading
  x: 0,                    // lateral offset, metres
  alt: 800,                // feet
  spd: 96,                 // knots
  hdg: 0,                  // degrees, 0 = course direction
  pitch: 0,                // -1..1 stick
  roll: 0,                 // degrees, visual + turn
  thr: 0.55,               // 0..1
  vsi: 0,                  // feet per minute
  score: 0,
  ringsHit: 0,
  endKind: null,
  endTitle: "",
  shake: 0
};
const keys = {};
let mouseNX = 0;           // -1..1 normalised mouse x

function reset() {
  S.t = 0; S.dist = 0; S.x = 0; S.alt = 800; S.spd = 96; S.hdg = 0;
  S.pitch = 0; S.roll = 0; S.thr = 0.55; S.vsi = 0; S.score = 0;
  S.ringsHit = 0; S.endKind = null; S.endTitle = ""; S.shake = 0;
  for (const r of rings) { r.hit = false; r.passed = false; }
}

/* ---------------- Deterministic terrain hashing ---------------- */
function hash2(a, b) {
  let n = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return n - Math.floor(n);
}
const FIELD_COLORS = ["#5da244", "#6db355", "#c9b458", "#7fb95c", "#a9c05a", "#4f9440", "#d3c06a"];
function riverCenter(z) { return 320 * Math.sin(z * 0.00042) + 140 * Math.sin(z * 0.0013); }

function cellColor(gx, gz) {
  const worldZ = gz * 120;
  // Coastline bay far ahead on the right side of the course.
  if (worldZ > 10200 && gx >= 3) return (gx + gz) % 2 ? "#2e6da8" : "#3579b5";
  if (worldZ > 10200 && gx === 2) return "#d9c98d"; // sandy shore
  // River band.
  const cx = gx * 120 + 60;
  if (Math.abs(cx - riverCenter(worldZ)) < 78) return "#3d7dc4";
  const h = hash2(gx, gz);
  return FIELD_COLORS[Math.floor(h * FIELD_COLORS.length)];
}

/* ---------------- Projection ---------------- */
function focal() { return H * 0.95; }
function project(wx, wAltFt, wz) {
  const dz = wz - S.dist;
  const f = focal();
  const sx = W / 2 + (wx - S.x) * f / dz;
  const horizon = H * 0.42 + S.pitch * 26 + S.shakeOffsetY;
  const sy = horizon + (S.alt - wAltFt) * 0.3048 * f / dz;
  return { x: sx, y: sy, dz: dz, scale: f / dz };
}

/* ---------------- Sky, sun, mountains, clouds ---------------- */
const clouds = [];
for (let i = 0; i < 26; i++) {
  clouds.push({ x: (hash2(i, 7) - 0.5) * 5200, z: 600 + i * 480, alt: 950 + hash2(i, 13) * 500, s: 60 + hash2(i, 21) * 130 });
}
function drawSky(horizon) {
  const g = ctx.createLinearGradient(0, 0, 0, horizon);
  g.addColorStop(0, "#2f6db3");
  g.addColorStop(0.55, "#79aede");
  g.addColorStop(1, "#cfe7f7");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, horizon + 1);
  // Sun with glow, upper left.
  const sx = W * 0.2, sy = horizon * 0.34;
  const rg = ctx.createRadialGradient(sx, sy, 6, sx, sy, 130);
  rg.addColorStop(0, "rgba(255,244,190,0.95)");
  rg.addColorStop(0.25, "rgba(255,230,140,0.55)");
  rg.addColorStop(1, "rgba(255,230,140,0)");
  ctx.fillStyle = rg;
  ctx.fillRect(sx - 140, sy - 140, 280, 280);
  ctx.fillStyle = "#fff3b0";
  ctx.beginPath(); ctx.arc(sx, sy, 21, 0, Math.PI * 2); ctx.fill();
}
function ridge(points, baseY, amp, color, par) {
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(-4, baseY);
  for (let i = 0; i <= points; i++) {
    const px = (i / points) * (W + 8) - 4;
    const off = par + i * 1.7;
    const py = baseY - (Math.sin(off) * 0.5 + 0.5) * amp - hash2(i, points) * amp * 0.35;
    ctx.lineTo(px, py);
  }
  ctx.lineTo(W + 4, baseY);
  ctx.closePath(); ctx.fill();
}
function drawClouds(horizon) {
  ctx.fillStyle = "rgba(255,255,255,0.88)";
  for (const c of clouds) {
    let dz = c.z - (S.dist % 12000);
    if (dz < 60) dz += 12000;
    if (dz > 6000) continue;
    const f = focal();
    const sx = W / 2 + (c.x - S.x * 0.6) * f / dz;
    const sy = horizon - 40 - (c.alt - S.alt) * 0.15 * f / dz * 0.3048 - dz * 0.004;
    const r = c.s * f / dz * 0.4;
    if (r < 3 || sx < -300 || sx > W + 300) continue;
    ctx.globalAlpha = Math.max(0.15, 0.9 - dz / 7000);
    ctx.beginPath();
    ctx.ellipse(sx, sy, r * 1.7, r * 0.52, 0, 0, Math.PI * 2);
    ctx.ellipse(sx - r * 0.8, sy + r * 0.12, r * 0.9, r * 0.4, 0, 0, Math.PI * 2);
    ctx.ellipse(sx + r * 0.85, sy + r * 0.1, r * 1.0, r * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/* ---------------- Terrain ---------------- */
function drawTerrain(horizon) {
  const STRIPS = 46;
  const f = focal();
  // Ground base (fills any gaps).
  ctx.fillStyle = "#5da244";
  ctx.fillRect(0, horizon, W, H - horizon);

  for (let i = STRIPS - 1; i >= 0; i--) {
    const zNear = 6 * Math.pow(1.16, i);
    const zFar = 6 * Math.pow(1.16, i + 1);
    const wzN = S.dist + zNear, wzF = S.dist + zFar;
    const yN = horizon + S.alt * 0.3048 * f / zNear;
    const yF = horizon + S.alt * 0.3048 * f / zFar;
    if (yF < horizon - 2) continue;
    const halfWN = zNear * (W / 2) / f + 260;
    const cell = 120;
    const gzN = Math.floor(wzN / cell), gzF = Math.floor(wzF / cell);
    const gx0 = Math.floor((S.x - halfWN) / cell), gx1 = Math.floor((S.x + halfWN) / cell);
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gzN; gz <= gzF; gz++) {
        const wx0 = gx * cell, wx1 = wx0 + cell;
        const wz0 = gz * cell, wz1 = wz0 + cell;
        if (wz1 < S.dist + 4) continue;
        const p00 = project(wx0, 0, Math.max(wz0, S.dist + 5));
        const p10 = project(wx1, 0, Math.max(wz0, S.dist + 5));
        const p01 = project(wx0, 0, wz1);
        const p11 = project(wx1, 0, wz1);
        ctx.fillStyle = cellColor(gx, gz);
        ctx.beginPath();
        ctx.moveTo(p00.x, p00.y); ctx.lineTo(p10.x, p10.y);
        ctx.lineTo(p11.x, p11.y); ctx.lineTo(p01.x, p01.y);
        ctx.closePath(); ctx.fill();
      }
    }
    void yN;
  }
}

/* ---------------- Runway ---------------- */
function drawRunway() {
  const z0 = COURSE_LEN, z1 = COURSE_LEN + RUNWAY_LEN;
  if (z1 - S.dist < 5 || z0 - S.dist > 7000) return;
  const pts = [
    project(-RUNWAY_HALF, 0, z0), project(RUNWAY_HALF, 0, z0),
    project(RUNWAY_HALF, 0, z1), project(-RUNWAY_HALF, 0, z1)
  ];
  ctx.fillStyle = "#3c4147";
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(pts[1].x, pts[1].y);
  ctx.lineTo(pts[2].x, pts[2].y); ctx.lineTo(pts[3].x, pts[3].y);
  ctx.closePath(); ctx.fill();
  // Threshold bars.
  ctx.fillStyle = "#e8eef2";
  for (let i = -3; i <= 3; i++) {
    if (i === 0) continue;
    const a = project(i * 6 - 2, 0, z0 + 14), b = project(i * 6 + 2, 0, z0 + 14), c = project(i * 6 + 2, 0, z0 + 60), d = project(i * 6 - 2, 0, z0 + 60);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath(); ctx.fill();
  }
  // Centreline dashes.
  for (let z = z0 + 90; z < z1 - 40; z += 90) {
    const a = project(-1.6, 0, z), b = project(1.6, 0, z), c = project(1.6, 0, z + 42), d = project(-1.6, 0, z + 42);
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath(); ctx.fill();
  }
  // Edge lights.
  const blink = (performance.now() % 1200) < 800;
  ctx.fillStyle = blink ? "#ffd23e" : "#c79a26";
  for (let z = z0; z <= z1; z += 85) {
    for (const side of [-1, 1]) {
      const p = project(side * (RUNWAY_HALF + 4), 0, z);
      const r = Math.max(1, 900 / Math.max(60, p.dz) * 0.9);
      ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
    }
  }
  // "SKYHARBOR" board near threshold.
  const bp = project(RUNWAY_HALF + 34, 26, z0 + 30);
  if (bp.dz > 40 && bp.dz < 4000) {
    const wdt = Math.min(190, 5200 / bp.dz * 10);
    ctx.fillStyle = "rgba(7,26,43,0.92)";
    ctx.fillRect(bp.x, bp.y - 16, wdt, 24);
    ctx.fillStyle = "#ffd23e";
    ctx.font = "700 " + Math.max(8, wdt / 10) + "px Arial";
    ctx.textAlign = "center";
    ctx.fillText("SKYHARBOR", bp.x + wdt / 2, bp.y + 1);
  }
}

/* ---------------- Rings ---------------- */
function drawRings() {
  for (const r of rings) {
    if (r.passed) continue;
    const p = project(r.x, r.alt, r.z);
    if (p.dz < 12 || p.dz > 4200) continue;
    const rad = Math.max(3, RING_R * p.scale);
    ctx.save();
    ctx.strokeStyle = r.hit ? "#57e389" : "#ffcf3d";
    ctx.lineWidth = Math.max(2, rad * 0.13);
    ctx.shadowColor = r.hit ? "#57e389" : "rgba(255,190,40,0.9)";
    ctx.shadowBlur = 16;
    ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, Math.PI * 2); ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    ctx.lineWidth = Math.max(1, rad * 0.045);
    ctx.beginPath(); ctx.arc(p.x, p.y, rad * 0.82, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }
}

/* ---------------- The plane (chase view) ---------------- */
function drawPlane(now) {
  const px = W / 2;
  const py = H * 0.66 + S.pitch * 20;
  const sc = Math.min(1.25, Math.max(0.7, H / 780));
  ctx.save();
  ctx.translate(px, py);
  ctx.rotate(S.roll * Math.PI / 180 * 0.55);
  ctx.scale(sc, sc);

  // Shadow of wings on nothing — fuselage from behind.
  // Main wing.
  ctx.fillStyle = "#d63c2f";
  ctx.beginPath();
  ctx.moveTo(-118, 16); ctx.lineTo(-16, 2); ctx.lineTo(16, 2); ctx.lineTo(118, 16);
  ctx.lineTo(104, 30); ctx.lineTo(-104, 30); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#b32d22";
  ctx.fillRect(-118, 24, 236, 5);
  // Tailplane.
  ctx.fillStyle = "#d63c2f";
  ctx.beginPath();
  ctx.moveTo(-46, -38); ctx.lineTo(46, -38); ctx.lineTo(38, -28); ctx.lineTo(-38, -28); ctx.closePath(); ctx.fill();
  // Vertical fin.
  ctx.fillStyle = "#f2b705";
  ctx.beginPath();
  ctx.moveTo(-5, -66); ctx.lineTo(5, -66); ctx.lineTo(7, -34); ctx.lineTo(-7, -34); ctx.closePath(); ctx.fill();
  // Fuselage body.
  const fg = ctx.createLinearGradient(-26, 0, 26, 0);
  fg.addColorStop(0, "#c93327"); fg.addColorStop(0.5, "#f0604d"); fg.addColorStop(1, "#c93327");
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.ellipse(0, -6, 25, 44, 0, 0, Math.PI * 2); ctx.fill();
  // Belly stripe.
  ctx.fillStyle = "#f2b705";
  ctx.fillRect(-25, 8, 50, 7);
  // Cockpit glint.
  const cg = ctx.createRadialGradient(-6, -26, 2, 0, -22, 20);
  cg.addColorStop(0, "rgba(255,255,255,0.95)");
  cg.addColorStop(0.4, "rgba(160,220,255,0.85)");
  cg.addColorStop(1, "rgba(40,90,140,0.9)");
  ctx.fillStyle = cg;
  ctx.beginPath(); ctx.ellipse(0, -22, 13, 18, 0, 0, Math.PI * 2); ctx.fill();
  // Instrument glow inside cockpit.
  ctx.fillStyle = (now % 900) < 600 ? "#7dffb0" : "#4ecf85";
  ctx.beginPath(); ctx.arc(-5, -14, 2.4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#ffd23e";
  ctx.beginPath(); ctx.arc(5, -14, 2.4, 0, Math.PI * 2); ctx.fill();
  // Prop disc (engine is up front — seen edge-on as a shimmering arc above the nose line).
  ctx.save();
  ctx.globalAlpha = 0.28 + 0.1 * Math.sin(now * 0.09);
  ctx.strokeStyle = "#e8f2f8";
  ctx.lineWidth = 5;
  ctx.beginPath(); ctx.ellipse(0, 34, 30, 7, 0, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
  // Spinner.
  ctx.fillStyle = "#f2b705";
  ctx.beginPath(); ctx.ellipse(0, 34, 8, 5, 0, 0, Math.PI * 2); ctx.fill();
  // Nav lights: left red, right green, blink.
  const blink = (now % 1000) < 550;
  ctx.fillStyle = blink ? "#ff4444" : "#7c1d14";
  ctx.beginPath(); ctx.arc(-116, 20, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = blink ? "#3dff7a" : "#14532a";
  ctx.beginPath(); ctx.arc(116, 20, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = (now % 1400) < 120 ? "#ffffff" : "rgba(255,255,255,0.25)";
  ctx.beginPath(); ctx.arc(0, -64, 4, 0, Math.PI * 2); ctx.fill();

  ctx.restore();
}

/* ---------------- Minimap ---------------- */
function drawMinimap() {
  mctx.clearRect(0, 0, mini.width, mini.height);
  mctx.fillStyle = "rgba(10,30,48,0.4)";
  mctx.fillRect(0, 0, mini.width, mini.height);
  const mx = (x) => mini.width / 2 + x * 0.11;
  const mz = (z) => mini.height - 8 - (z / (COURSE_LEN + RUNWAY_LEN)) * (mini.height - 16);
  // Route line.
  mctx.strokeStyle = "rgba(160,210,255,0.6)";
  mctx.setLineDash([4, 4]);
  mctx.beginPath(); mctx.moveTo(mx(0), mz(0)); mctx.lineTo(mx(0), mz(COURSE_LEN + RUNWAY_LEN)); mctx.stroke();
  mctx.setLineDash([]);
  // Runway.
  mctx.fillStyle = "#cfd8de";
  mctx.fillRect(mx(-RUNWAY_HALF), mz(COURSE_LEN + RUNWAY_LEN), RUNWAY_HALF * 2 * 0.11, Math.max(3, mz(COURSE_LEN) - mz(COURSE_LEN + RUNWAY_LEN)));
  // Rings.
  for (const r of rings) {
    mctx.fillStyle = r.hit ? "#57e389" : "#ffcf3d";
    mctx.beginPath(); mctx.arc(mx(r.x), mz(r.z), 3.4, 0, Math.PI * 2); mctx.fill();
  }
  // Plane.
  mctx.fillStyle = "#ff5d4d";
  mctx.beginPath(); mctx.arc(mx(S.x), mz(S.dist), 4.4, 0, Math.PI * 2); mctx.fill();
  mctx.fillStyle = "#fff";
  mctx.font = "9px Arial"; mctx.textAlign = "left";
  mctx.fillText("ROUTE", 6, 12);
}

/* ---------------- HUD ---------------- */
const el = (id) => document.getElementById(id);
const hudAlt = el("hud-alt"), hudSpd = el("hud-spd"), hudHdg = el("hud-hdg"),
      hudScore = el("hud-score"), hudTime = el("hud-time"), hudRings = el("hud-rings"),
      hudVsi = el("hud-vsi"), hudThr = el("hud-thr"),
      vsiMarker = el("vsi-marker"), thrFill = el("thr-fill"),
      compassStrip = el("compass-strip"), toast = el("toast");

(function buildCompass() {
  const names = ["N", "03", "06", "E", "12", "15", "S", "21", "24", "W", "30", "33"];
  let html = "";
  for (let rep = 0; rep < 3; rep++) {
    for (let i = 0; i < 12; i++) {
      const n = names[i];
      html += (n.length === 1) ? "<span><b>" + n + "</b></span>" : "<span>" + n + "</span>";
    }
  }
  compassStrip.innerHTML = html;
})();

let toastTimer = 0;
function showToast(txt) {
  toast.textContent = txt;
  // #toast starts with class "hidden" (display:none !important) in
  // index.html, so adding "show" alone left the toast permanently
  // invisible: the RING +500 feedback never reached the screen.
  // Drop "hidden" first; opacity via .show handles the fade after that.
  toast.classList.remove("hidden");
  toast.classList.add("show");
  toastTimer = 1.4;
}

function fmtTime(s) {
  const m = Math.floor(s / 60), ss = Math.floor(s % 60);
  return m + ":" + (ss < 10 ? "0" : "") + ss;
}

function updateHUD() {
  hudAlt.textContent = Math.max(0, Math.round(S.alt));
  hudSpd.textContent = Math.round(S.spd);
  let hdg = Math.round(S.hdg) % 360; if (hdg < 0) hdg += 360;
  hudHdg.textContent = ("00" + hdg).slice(-3);
  hudScore.textContent = S.score;
  hudTime.textContent = fmtTime(S.t);
  hudRings.textContent = S.ringsHit + "/8";
  const v = Math.round(S.vsi);
  hudVsi.textContent = (v > 0 ? "+" : "") + v + " fpm";
  hudVsi.className = "p-value" + (v < -620 ? " danger" : "");
  const pct = Math.max(-50, Math.min(50, v / 2400 * 50));
  vsiMarker.style.left = (50 + pct) + "%";
  hudThr.textContent = Math.round(S.thr * 100) + "%";
  thrFill.style.width = (S.thr * 100) + "%";
  // Compass geometry (styles.css): each 30-degree label is a 45px span
  // with centred text, and the #compass window is 170px wide (190px
  // compass panel minus 10px padding on each side), so the caret at
  // left:50% sits at 85px. A heading's tick centre in the middle strip
  // set is at 540 + hdg * pxPerDeg + 22.5 (half a span). The shift must
  // therefore use 85 - 22.5 = 62.5 here; the old eyeballed 95 left every
  // tick 32.5px (about 22 degrees) to the right of the caret.
  const pxPerDeg = 45 / 30;
  const offset = 540 + hdg * pxPerDeg; // one full strip set = 540px
  compassStrip.style.transform = "translateX(" + (62.5 - (offset % 540) - 540) + "px)";
}

/* ---------------- Physics & logic ---------------- */
function endGame(kind, title) {
  S.mode = "ended";
  S.endKind = kind; S.endTitle = title;
  if (kind === "smooth") { S.score += 1000; sndLand(); }
  else if (kind === "hard") { S.score += 400; sndLand(); }
  else if (kind === "crash" || kind === "overrun") { S.shake = 14; sndCrash(); }
  showEndOverlay();
}

function step(dt) {
  S.t += dt;
  // Controls.
  if (keys["KeyW"]) S.thr = Math.min(1, S.thr + dt * 0.55);
  if (keys["KeyS"]) S.thr = Math.max(0, S.thr - dt * 0.55);
  let pitchIn = 0;
  if (keys["ArrowDown"]) pitchIn += 1;        // stick back = climb
  if (keys["ArrowUp"]) pitchIn -= 1;          // stick forward = descend
  S.pitch += (pitchIn - S.pitch) * Math.min(1, dt * 6);
  let bankIn = 0;
  if (keys["KeyA"] || keys["ArrowLeft"]) bankIn -= 1;
  if (keys["KeyD"] || keys["ArrowRight"]) bankIn += 1;
  const targetRoll = bankIn * 34 + mouseNX * 7;
  S.roll += (targetRoll - S.roll) * Math.min(1, dt * 5);

  // Heading: bank turns the plane; mouse nudges it.
  S.hdg += S.roll * dt * 1.05 + mouseNX * dt * 6;
  // Speed chases throttle.
  const targetSpd = 42 + S.thr * 128;
  S.spd += (targetSpd - S.spd) * Math.min(1, dt * 0.55);
  // Vertical speed: pitch authority fades at low speed; stall sink below 78 kt.
  let vsFps = S.pitch * 21 * Math.min(1, S.spd / 95);
  if (S.spd < 78) vsFps -= (78 - S.spd) * 0.62;
  vsFps -= Math.abs(S.roll) * 0.028;          // turning costs lift
  S.vsi = vsFps * 60;
  S.alt += vsFps * dt;
  // Forward motion.
  const vMs = S.spd * 0.5144;
  const hRad = S.hdg * Math.PI / 180;
  S.dist += Math.cos(hRad) * vMs * dt;
  S.x += Math.sin(hRad) * vMs * dt;
  if (S.shake > 0) S.shake = Math.max(0, S.shake - dt * 26);

  // Rings.
  for (const r of rings) {
    if (!r.passed && S.dist >= r.z) {
      r.passed = true;
      const dx = S.x - r.x, da = S.alt - r.alt;
      if (Math.sqrt(dx * dx + da * da * 0.9) <= RING_R + 7) {
        r.hit = true; S.ringsHit++; S.score += 500;
        showToast("RING +500");
        sndRing();
      }
    }
  }

  // Ground / landing.
  const onRunwayBand = S.dist > COURSE_LEN - 10 && S.dist < COURSE_LEN + RUNWAY_LEN && Math.abs(S.x) < RUNWAY_HALF;
  if (S.alt <= 0) {
    S.alt = 0;
    if (onRunwayBand) {
      if (S.spd < 128 && S.vsi > -620) endGame("smooth", "SMOOTH LANDING!");
      else endGame("hard", "HARD LANDING");
    } else {
      endGame("crash", "CRASHED");
    }
    return;
  }
  // Overrun: sailed past the far end still airborne and low.
  if (S.dist > COURSE_LEN + RUNWAY_LEN + 60 && S.alt < 120) {
    endGame("overrun", "RUNWAY OVERRUN");
    return;
  }
  // Wandered hopelessly off course sideways.
  if (Math.abs(S.x) > 2600) {
    endGame("crash", "LOST — OUT OF BOUNDS");
  }
}

/* ---------------- Render ---------------- */
function render(now) {
  S.shakeOffsetY = S.shake ? (Math.random() - 0.5) * S.shake : 0;
  const horizon = H * 0.42 + S.pitch * 26 + S.shakeOffsetY;
  drawSky(horizon);
  ridge(9, horizon + 2, H * 0.10, "#7d9bbd", S.hdg * 0.012 + S.x * 0.00004);
  ridge(7, horizon + 2, H * 0.055, "#5f83a6", S.hdg * 0.03 + S.x * 0.0001);
  drawClouds(horizon);
  drawTerrain(horizon);
  drawRunway();
  drawRings();
  drawPlane(now);
  drawMinimap();
  updateHUD();
}

/* ---------------- Overlay / flow ---------------- */
const overlay = el("overlay"), ovTitle = el("ov-title"), ovSub = el("ov-sub"),
      ovBody = el("ov-body"), startBtn = el("start-btn"), hud = el("hud");

function showEndOverlay() {
  const good = S.endKind === "smooth";
  const ok = good || S.endKind === "hard";
  ovTitle.textContent = S.endTitle;
  ovTitle.className = ok ? "result-good" : "result-bad";
  ovSub.textContent = good ? "Textbook. The Skyharbor tower sends its regards."
    : S.endKind === "hard" ? "You bent the gear a little, but you walked away."
    : S.endKind === "overrun" ? "Too fast, too long — the runway ran out first."
    : "The valley claims another one. Shake it off and go again.";
  ovBody.innerHTML =
    '<div class="score-lines">Rings: <b>' + S.ringsHit + " / 8</b> &nbsp;·&nbsp; Time: <b>" + fmtTime(S.t) + "</b><br>" +
    "FINAL SCORE<br><b style=\"font-size:30px\">" + S.score + "</b></div>";
  startBtn.textContent = "FLY AGAIN";
  overlay.classList.remove("gone");
}

function startGame() {
  audio();
  reset();
  S.mode = "flying";
  overlay.classList.add("gone");
  hud.classList.remove("hidden");
}

function togglePause() {
  if (S.mode === "flying") {
    S.mode = "paused";
    ovTitle.textContent = "PAUSED";
    ovTitle.className = "";
    ovSub.textContent = "Coffee break. The sky will wait.";
    ovBody.innerHTML = '<p class="fine">Press P or Space to resume.</p>';
    startBtn.textContent = "RESUME";
    overlay.classList.remove("gone");
  } else if (S.mode === "paused") {
    S.mode = "flying";
    overlay.classList.add("gone");
  }
}

startBtn.addEventListener("click", () => {
  if (S.mode === "paused") togglePause(); else startGame();
});

const muteBtn = el("mute-btn");
function toggleMute() {
  muted = !muted;
  muteBtn.classList.toggle("off", muted);
  muteBtn.innerHTML = muted ? "&#128263;" : "&#128266;";
}
muteBtn.addEventListener("click", toggleMute);

window.addEventListener("keydown", (e) => {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) e.preventDefault();
  keys[e.code] = true;
  if (e.code === "Space" || e.code === "Enter") {
    if (S.mode === "menu" || S.mode === "ended") startGame();
    else if (S.mode === "paused") togglePause();
  }
  if (e.code === "KeyP" || e.code === "Escape") {
    if (S.mode === "flying" || S.mode === "paused") togglePause();
  }
  if (e.code === "KeyM") toggleMute();
});
window.addEventListener("keyup", (e) => { keys[e.code] = false; });
window.addEventListener("mousemove", (e) => {
  mouseNX = Math.max(-1, Math.min(1, (e.clientX / W - 0.5) * 2));
});
window.addEventListener("blur", () => { for (const k in keys) keys[k] = false; });

/* ---------------- Main loop ---------------- */
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (S.mode === "flying") step(dt);
  if (toastTimer > 0) {
    toastTimer -= dt;
    if (toastTimer <= 0) toast.classList.remove("show");
  }
  S.shakeOffsetY = 0;
  render(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
