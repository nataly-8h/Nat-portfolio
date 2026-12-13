/* ==========================================================================
   Nataly Hernandez — Portfolio 2026
   1. Fit the display type to the card
   2. Timeline: colour stack holds → pixel dissolve → name revealed (one shot)
   3. Interactive pixel-ball field on the black background
   ========================================================================== */

(() => {
  "use strict";

  const body = document.body;
  const stack = document.getElementById("stack");
  const canvas = document.getElementById("field");
  const ctx = canvas.getContext("2d");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ========================================================================
     1 — Display type that always fits its card
     ======================================================================== */

  const nameEl = stack.querySelector(".plate--under .name");
  const roleEl = stack.querySelector(".plate--under .role");
  let fitFrame = 0;

  // Measure off-screen with max-content so the card can never clamp the probe.
  function measureText(el, size) {
    const probe = el.cloneNode(true);
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText =
      "position:absolute;left:-99999px;top:0;width:max-content;max-width:none;visibility:hidden;pointer-events:none;font-size:" +
      size +
      "px;";
    stack.appendChild(probe);
    const width = probe.getBoundingClientRect().width;
    probe.remove();
    return width || 1;
  }

  function fitType() {
    const width = stack.clientWidth;
    if (!width) return;

    const nameW = measureText(nameEl, 100);
    const roleW = measureText(roleEl, 100);

    const nameSize = Math.min(180, Math.max(13, (width * 0.735) / (nameW / 100)));
    const roleSize = Math.min(28, Math.max(9, (width * 0.55) / (roleW / 100)));

    stack.style.setProperty("--name-size", nameSize.toFixed(2) + "px");
    stack.style.setProperty("--role-size", roleSize.toFixed(2) + "px");
  }

  function queueFit() {
    cancelAnimationFrame(fitFrame);
    fitFrame = requestAnimationFrame(fitType);
  }

  fitType();
  window.addEventListener("load", fitType);
  if (document.fonts) {
    document.fonts.ready.then(fitType);
    if (document.fonts.addEventListener) {
      document.fonts.addEventListener("loadingdone", fitType);
    }
  }

  if ("ResizeObserver" in window) {
    new ResizeObserver(queueFit).observe(stack);
  }
  window.addEventListener("resize", queueFit, { passive: true });

  /* ========================================================================
     2 — Pixel-art dissolve
     ------------------------------------------------------------------------
     The previous version animated an feTurbulence filter on every card. Each
     frame the browser had to regenerate the noise and re-run the whole filter
     chain (turbulence -> colour matrix -> transfer -> composite) over a
     full-size layer, which is why it crawled.

     This version renders the colour stack into a deliberately tiny canvas —
     one canvas pixel per "pixel-art" block — so a frame is a few thousand
     integer comparisons plus a single putImageData. The canvas is then
     upscaled with nearest-neighbour filtering, which is what gives the
     dissolve its chunky pixel-art look. All four layers share one threshold
     field, so the stack burns away as a single object.
     ======================================================================== */

  const cards = Array.from(stack.querySelectorAll(".card"));

  const dissolveCanvas = document.getElementById("dissolve");
  const dctx = dissolveCanvas.getContext("2d", { alpha: true });

  // 8×8 ordered (Bayer) dither matrix — the classic pixel-art threshold order.
  const BAYER8 = (() => {
    const raw = [
      0, 32, 8, 40, 2, 34, 10, 42,
      48, 16, 56, 24, 50, 18, 58, 26,
      12, 44, 4, 36, 14, 46, 6, 38,
      60, 28, 52, 20, 62, 30, 54, 22,
      3, 35, 11, 43, 1, 33, 9, 41,
      51, 19, 59, 27, 49, 17, 57, 25,
      15, 47, 7, 39, 13, 45, 5, 37,
      63, 31, 55, 23, 61, 29, 53, 21,
    ];
    const out = new Float32Array(64);
    for (let i = 0; i < 64; i++) out[i] = (raw[i] + 0.5) / 64;
    return out;
  })();

  // Cheap deterministic value noise, used to rough up the dither pattern.
  function hash2(x, y, seed) {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 362437)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  // Packed ABGR for direct Uint32 writes into the ImageData buffer.
  function packRGB(r, g, b) {
    return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
  }

  function cssRGB(css, toWhite) {
    const nums = css.match(/\d+(\.\d+)?/g);
    if (!nums) return packRGB(0, 0, 0);
    const r = +nums[0];
    const g = +nums[1];
    const b = +nums[2];
    if (!toWhite) return packRGB(r, g, b);
    return packRGB(
      Math.round(r + (255 - r) * toWhite),
      Math.round(g + (255 - g) * toWhite),
      Math.round(b + (255 - b) * toWhite)
    );
  }

  /* One block size for everything pixel-art on the page: the dissolve grid and
     the stepped card corners are cut from the same lattice. */
  function cellSizeFor(width) {
    return Math.max(6, Math.min(14, Math.round(width / 150)));
  }

  function chamferFractions(el) {
    const cs = getComputedStyle(el || stack);
    return {
      x: (parseFloat(cs.getPropertyValue("--cutx")) || 4.35) / 100,
      y: (parseFloat(cs.getPropertyValue("--cuty")) || 6.4) / 100,
    };
  }

  /* The card outline with its two chamfers quantised to the block grid, so the
     crisp card already looks like the pixel layer that replaces it. Straight
     edges stay exact — only the diagonals become staircases. `box` is in stack
     coordinates; the result is card-local, ready for clip-path. */
  function pixelChamferPolygon(box, cell) {
    const left = box.x;
    const top = box.y;
    const right = box.x + box.w;
    const bottom = box.y + box.h;
    const steps = box.cutX >= 1 && box.cutY >= 1;
    const pts = [[0, 0]]; // top-left corner, in card-local coordinates

    let px = left;
    let py = top;
    const to = (nx, ny) => {
      nx = Math.min(right, Math.max(left, nx));
      ny = Math.min(bottom, Math.max(top, ny));
      if (nx !== px || ny !== py) {
        pts.push([nx - left, ny - top]);
        px = nx;
        py = ny;
      }
    };

    // top edge, dropping a block row at a time across the top-right chamfer
    if (steps) {
      const start = right - box.cutX;
      for (let gx = Math.ceil(start / cell - 0.5); gx * cell < right; gx++) {
        const mid = (gx + 0.5) * cell;
        const lineY = top + (box.cutY * (mid - start)) / box.cutX;
        to(Math.max(left, gx * cell), py);
        to(px, (Math.floor(lineY / cell - 0.5) + 1) * cell);
        to(Math.min(right, (gx + 1) * cell), py);
      }
    }
    to(right, py);
    to(right, bottom);

    // bottom edge, climbing back up across the bottom-left chamfer
    if (steps && box.bottomCut !== false) {
      const end = left + box.cutX;
      for (let gx = Math.floor(end / cell - 0.5); gx * cell > left - cell; gx--) {
        const mid = (gx + 0.5) * cell;
        const lineY = bottom - (box.cutY * (end - mid)) / box.cutX;
        to(Math.min(right, (gx + 1) * cell), py);
        to(px, Math.ceil(lineY / cell - 0.5) * cell);
        to(Math.max(left, gx * cell), py);
      }
    }
    to(left, py);

    return pts;
  }

  /* Stamp that outline onto the real cards. Uses layout boxes (offset*), so the
     entrance animation's transform can't skew the shape. */
  function updatePixelCorners() {
    if (!cards.length) return;
    // same source of truth as the dissolve grid, so both use the same block size
    const width = stack.getBoundingClientRect().width;
    if (!width) return;

    const cell = cellSizeFor(width);
    const frac = chamferFractions();

    cards.forEach((card) => {
      const w = card.offsetWidth;
      const h = card.offsetHeight;
      if (!w || !h) return;

      const pts = pixelChamferPolygon(
        {
          x: card.offsetLeft,
          y: card.offsetTop,
          w,
          h,
          cutX: w * frac.x,
          cutY: h * frac.y,
        },
        cell
      );

      card.style.clipPath =
        "polygon(" + pts.map((p) => p[0].toFixed(2) + "px " + p[1].toFixed(2) + "px").join(", ") + ")";
    });
  }

  updatePixelCorners();
  window.addEventListener("resize", updatePixelCorners, { passive: true });
  if (document.fonts) document.fonts.ready.then(updatePixelCorners);
  if ("ResizeObserver" in window) {
    new ResizeObserver(updatePixelCorners).observe(stack);
  }

  const PixelDissolve = (() => {
    let stackW = 1;
    let stackH = 1;
    let cutX = 0.0435;
    let cutY = 0.064;
    let geo = [];
    let cell = 10;          // one block size for the whole dissolve

    let entry = null;       // { cell, gw, gh, masks, boxes, thr }
    let imgData = null;
    let buf32 = null;

    /* Read the real geometry/colours once per dissolve, so the canvas copy of
       the stack is pixel-for-pixel where the DOM cards were. */
    function measure() {
      const rect = stack.getBoundingClientRect();
      stackW = Math.max(1, rect.width);
      stackH = Math.max(1, rect.height);

      const frac = chamferFractions();
      cutX = frac.x;
      cutY = frac.y;

      geo = cards.map((card) => {
        const r = card.getBoundingClientRect();
        const style = getComputedStyle(card);
        return {
          x: r.left - rect.left,
          y: r.top - rect.top,
          w: r.width,
          h: r.height,
          color: cssRGB(style.backgroundColor, 0),
          hot: cssRGB(style.backgroundColor, 0.42),
        };
      });

      // Fixed for the whole dissolve, so blocks keep their shape, size and
      // position from the first frame to the last — and match the card corners.
      cell = cellSizeFor(stackW);
    }

    /* The stack's silhouette as a per-card bitmask plus ONE dither threshold
       per cell. Built on the CPU in a throwaway low-res canvas, so no
       full-size pixel work ever happens. */
    function build(cellSize) {
      const gw = Math.max(2, Math.ceil(stackW / cellSize));
      const gh = Math.max(2, Math.ceil(stackH / cellSize));
      const size = gw * gh;

      const off = document.createElement("canvas");
      off.width = gw;
      off.height = gh;
      const octx = off.getContext("2d", { willReadFrequently: true });

      const masks = new Array(geo.length);
      const boxes = new Array(geo.length);

      for (let i = 0; i < geo.length; i++) {
        const c = geo[i];
        octx.setTransform(1, 0, 0, 1, 0, 0);
        octx.clearRect(0, 0, gw, gh);
        octx.setTransform(1 / cellSize, 0, 0, 1 / cellSize, 0, 0);

        // exactly the DOM card's shape: the chamfered outline, square corners
        const cx = c.w * cutX;
        const cy = c.h * cutY;
        octx.beginPath();
        octx.moveTo(c.x, c.y);
        octx.lineTo(c.x + c.w - cx, c.y);
        octx.lineTo(c.x + c.w, c.y + cy);
        octx.lineTo(c.x + c.w, c.y + c.h);
        octx.lineTo(c.x + cx, c.y + c.h);
        octx.lineTo(c.x, c.y + c.h - cy);
        octx.closePath();
        octx.fillStyle = "#fff";
        octx.fill();

        const px = octx.getImageData(0, 0, gw, gh).data;
        const mask = new Uint8Array(size);

        let x0 = gw;
        let x1 = -1;
        let y0 = gh;
        let y1 = -1;

        for (let y = 0; y < gh; y++) {
          const row = y * gw;
          for (let x = 0; x < gw; x++) {
            if (px[(row + x) * 4 + 3] > 127) {
              mask[row + x] = 1;
              if (x < x0) x0 = x;
              if (x > x1) x1 = x;
              if (y0 === gh) y0 = y;
              y1 = y;
            }
          }
        }

        masks[i] = mask;
        boxes[i] = x1 >= 0 ? { x0, y0, x1, y1 } : null;
      }

      // ONE threshold field for the whole stack, in stack coordinates: every
      // layer burns away on exactly the same pixels at exactly the same moment,
      // so the stack reads as a single object instead of four peeling sheets.
      // Mostly a radial sweep out from the middle, textured by the ordered
      // dither with a little noise. Weights sum to 1, so progress maps 0..1.
      const thr = new Uint8Array(size);
      const ccx = gw / 2;
      const ccy = gh / 2;
      const maxR = Math.max(1, Math.hypot(ccx, ccy));

      for (let y = 0; y < gh; y++) {
        const row = y * gw;
        for (let x = 0; x < gw; x++) {
          const radial = Math.min(1, Math.hypot(x - ccx, y - ccy) / maxR);
          const t =
            0.72 * radial +
            0.22 * BAYER8[((y & 7) << 3) | (x & 7)] +
            0.06 * hash2(x, y, 977);
          thr[row + x] = (t * 255) | 0;
        }
      }

      return { cell: cellSize, gw, gh, masks, boxes, thr };
    }

    /* Built once, on the dissolve's first frame: from then on the blocks keep
       the same shape, size and position for the whole animation. */
    function prepare() {
      entry = build(cell);
      dissolveCanvas.width = entry.gw;
      dissolveCanvas.height = entry.gh;
      imgData = dctx.createImageData(entry.gw, entry.gh);
      buf32 = new Uint32Array(imgData.data.buffer);
    }

    function render(progress) {
      if (!entry) prepare();

      const gw = entry.gw;
      buf32.fill(0);

      const cut = progress * 255;
      if (cut < 255) {
        const hotEdge = cut + 8; // cells about to vanish glow a touch
        const thr = entry.thr;

        // back -> front, same as the DOM stacking order. Every layer is cut by
        // the same threshold, so the colour bands only show where a bigger card
        // reaches past the smaller one on top of it.
        for (let i = 0; i < geo.length; i++) {
          const box = entry.boxes[i];
          if (!box) continue;

          const c = geo[i];
          const mask = entry.masks[i];

          for (let y = box.y0; y <= box.y1; y++) {
            const start = y * gw + box.x0;
            const end = start + (box.x1 - box.x0);
            for (let idx = start; idx <= end; idx++) {
              if (!mask[idx]) continue;
              const t = thr[idx];
              if (t <= cut) continue;
              buf32[idx] = t <= hotEdge ? c.hot : c.color;
            }
          }
        }
      }

      dctx.putImageData(imgData, 0, 0);
    }

    return {
      begin() {
        entry = null;
        imgData = null;
        buf32 = null;
        measure();
      },
      frame(progress) {
        render(progress);
      },
      end() {
        // dropping the bitmap frees the pixel work immediately
        dissolveCanvas.width = 0;
        dissolveCanvas.height = 0;
        entry = null;
        imgData = null;
        buf32 = null;
      },
    };
  })();

  // the whole stack dissolves as one object, so there is a single progress
  const DISSOLVE_DURATION = reduceMotion ? 0.5 : 1.5;

  let dissolveFrame = 0;

  const smoothstep = (x) => x * x * (3 - 2 * x);

  function startDissolve() {
    body.classList.remove("phase-in", "phase-out");
    body.classList.add("phase-dissolve");

    PixelDissolve.begin();

    const start = performance.now();

    function tick(now) {
      const elapsed = (now - start) / 1000;
      const raw = elapsed / DISSOLVE_DURATION;

      if (raw >= 1) {
        PixelDissolve.frame(1);
        finishDissolve();
        return;
      }

      PixelDissolve.frame(smoothstep(raw));
      dissolveFrame = requestAnimationFrame(tick);
    }

    dissolveFrame = requestAnimationFrame(tick);
  }

  function finishDissolve() {
    cancelAnimationFrame(dissolveFrame);
    dissolveFrame = 0;
    PixelDissolve.end();

    body.classList.remove("phase-dissolve");
    body.classList.add("phase-out");
  }

  // one-shot: the layers fade in (0 → 1.6s), hold a couple of seconds, then
  // burn away. Nothing replays after that.
  const ENTRANCE_END = reduceMotion ? 0 : 1600;
  const HOLD = reduceMotion ? 1400 : 2400;
  setTimeout(startDissolve, ENTRANCE_END + HOLD);

  /* ========================================================================
     3 — Pixel ball field
     ======================================================================== */

  const COLORS = {
    highlight: "#ffd8ea",
    light: "#ff96ca",
    base: "#f45ba4",
    dark: "#cd3a86",
    rim: "#8f1f59",
    lime: "#c8f354",
    purple: "#7449ef",
  };

  const view = { w: 0, h: 0, dpr: 1, cell: 10 };
  const ball = { x: 0, y: 0, vx: 0, vy: 0 };
  const pointer = { x: 0, y: 0, active: false, down: false, last: -1e9 };
  const trail = [];
  const particles = [];
  const stars = [];
  let trailClock = 0;

  const BAYER = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
  ];

  const snap = (v, cell) => Math.round(v / cell) * cell;

  function resize() {
    // The field is a fixed layer over the whole page now, so the dust and the
    // ball are always on screen, in every section.
    view.w = window.innerWidth;
    view.h = window.innerHeight;
    view.dpr = Math.min(2, window.devicePixelRatio || 1);
    view.cell = Math.max(7, Math.min(13, Math.round(Math.min(view.w, view.h) / 88)));

    canvas.width = Math.round(view.w * view.dpr);
    canvas.height = Math.round(view.h * view.dpr);
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);

    if (!ball.x) {
      ball.x = view.w * 0.5;
      ball.y = view.h * 0.5;
    }

    buildStars();
  }

  function buildStars() {
    stars.length = 0;
    const count = Math.round((view.w * view.h) / 32000);
    const palette = [COLORS.base, COLORS.light, COLORS.lime, COLORS.purple, "#ffffff", COLORS.base];

    for (let i = 0; i < count; i++) {
      stars.push({
        x: snap(Math.random() * view.w, view.cell),
        y: snap(Math.random() * view.h, view.cell),
        a: 0.035 + Math.random() * 0.15,
        speed: 0.35 + Math.random() * 1.6,
        phase: Math.random() * Math.PI * 2,
        color: palette[Math.floor(Math.random() * palette.length)],
      });
    }
  }

  function idleTarget(now) {
    const t = (now / 1000) * (reduceMotion ? 0.25 : 1);
    return {
      x: view.w * (0.5 + 0.4 * Math.sin(t * 0.47 + 0.8)),
      y: view.h * (0.5 + 0.36 * Math.sin(t * 0.71 + 2.1)),
    };
  }

  function update(dt, now) {
    let target;

    // while a finger is down the ball stays with it; a mouse pointer keeps a
    // few seconds of grace before the ball drifts off on its own
    if (pointer.down || (pointer.active && now - pointer.last < 4500)) {
      target = pointer;
    } else {
      target = idleTarget(now);
    }

    const pad = view.cell * 7;

    // Coming back under the Oracle panel: the ball has been parked off-screen
    // above it, so let it emerge from the lid instead of sweeping in from the
    // top of the page.
    const bounds = ballBounds();
    if (
      bounds.belowLid &&
      bounds.ceilY > 0 &&
      ball.y < bounds.ceilY - view.cell * 2
    ) {
      ball.y = bounds.ceilY + view.cell * 4;
      ball.vy = 0;
    }

    // Keep the follow target on screen, then stop it at the wall (or let it
    // loose below the Oracle panel).
    target = {
      x: Math.min(view.w - pad, Math.max(pad, target.x)),
      y: Math.min(view.h - pad, Math.max(pad, target.y)),
    };
    target = clampToBands(target);

    // Springy follow — a little overshoot keeps it playful.
    const k = 120;
    const damping = 15;
    ball.vx += ((target.x - ball.x) * k - ball.vx * damping) * dt;
    ball.vy += ((target.y - ball.y) * k - ball.vy * damping) * dt;
    ball.x += ball.vx * dt;
    ball.y += ball.vy * dt;

    ball.x = Math.min(view.w - pad, Math.max(pad, ball.x));
    ball.y = Math.min(view.h - pad, Math.max(pad, ball.y));
    // the bounds win: the ball leaves with the section it belongs to instead of
    // riding along into the next one
    const bounded = clampToBands({ x: ball.x, y: ball.y });
    ball.y = bounded.y;

    // Trail samples
    trailClock += dt;
    if (trailClock >= 0.03) {
      trailClock = 0;
      trail.push({ x: ball.x, y: ball.y, age: 0 });
      if (trail.length > 18) trail.shift();
    }
    for (let i = trail.length - 1; i >= 0; i--) {
      trail[i].age += dt;
      if (trail[i].age > 0.46) trail.splice(i, 1);
    }

    // Sparks
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        particles.splice(i, 1);
        continue;
      }
      p.vy += 340 * dt;
      p.vx *= Math.max(0, 1 - 1.9 * dt);
      p.vy *= Math.max(0, 1 - 1.1 * dt);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  /* One pixel-light routine for the whole page (the ball's halo and the light
     the ball throws on the keyword blocks). Squares sit on a cell lattice and
     nearly touch; a square is only drawn when the whole of it fits inside the
     radius, so the light is never sliced by its own edge. Brightness is handed
     in as a function of the normalised distance (0 at the centre, 1 at the rim)
     so each caller can shape its own falloff. */
  function drawSquareLight(g, cx, cy, radius, cell, size, color, alphaFor) {
    const halfDiag = Math.SQRT2 * (size / 2);
    const inset = (cell - size) / 2;
    const minX = Math.floor((cx - radius) / cell) * cell;
    const maxX = cx + radius;
    const minY = Math.floor((cy - radius) / cell) * cell;
    const maxY = cy + radius;

    g.fillStyle = color;

    for (let gy = minY; gy < maxY; gy += cell) {
      for (let gx = minX; gx < maxX; gx += cell) {
        const d = Math.hypot(gx + cell / 2 - cx, gy + cell / 2 - cy);
        if (d + halfDiag > radius) continue;

        const alpha = alphaFor(d / radius, gx, gy, cell);
        if (alpha <= 0) continue;

        g.globalAlpha = alpha;
        g.fillRect(gx + inset, gy + inset, size, size);
      }
    }

    g.globalAlpha = 1;
  }

  // breaks the outermost band into pixels instead of a hard ring
  function bayerSkip(t, from, gx, gy, cell) {
    if (t <= from) return false;
    // the lattice can run past the left/top edge, so both indices wrap positively
    const ix = ((((gx / cell) | 0) % 4) + 4) % 4;
    const iy = ((((gy / cell) | 0) % 4) + 4) % 4;
    const thr = (BAYER[iy][ix] + 0.5) / 16;
    return thr > (1 - t) / (1 - from);
  }

  // the size of the ball's glow — the keyword blocks use the very same one
  function haloRadius() {
    return (reduceMotion ? 8 : 11) * view.cell;
  }

  function drawHalo(cx, cy) {
    const gx = snap(cx, view.cell);
    const gy = snap(cy, view.cell);
    const cell = view.cell;

    // squares butt up against each other: no gap in the lattice, and the light
    // steps down in bands as it gets further from the ball
    drawSquareLight(ctx, gx, gy, haloRadius(), cell, cell, COLORS.base, (t, sx, sy, c) => {
      // the light runs all the way in: the ball's own dithered rim leaves gaps,
      // and an empty ring there read as black pixels hugging the ball
      if (bayerSkip(t, 0.8, sx, sy, c)) return 0;
      if (t < 0.38) return 0.26;
      if (t < 0.52) return 0.225;
      if (t < 0.64) return 0.175;
      if (t < 0.76) return 0.13;
      if (t < 0.88) return 0.09;
      return 0.055;
    });
  }

  function drawPixelBall(cx, cy, radius, alpha, angle, stretch, isTrail) {
    const gx = snap(cx, view.cell);
    const gy = snap(cy, view.cell);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const a = radius * (1 + stretch);
    const b = radius * (1 - stretch * 0.55);
    const reach = Math.ceil(a) + 1;
    const inner = isTrail ? 0.58 : 0.8;

    for (let oy = -reach; oy <= reach; oy++) {
      for (let ox = -reach; ox <= reach; ox++) {
        const rx = ox * cos + oy * sin;
        const ry = -ox * sin + oy * cos;
        const d = Math.sqrt((rx / a) * (rx / a) + (ry / b) * (ry / b));
        if (d > 1.08) continue;

        let cellAlpha = alpha;

        // dithered, pixel-stepped edge
        if (d > inner) {
          const edge = (1.08 - d) / (1.08 - inner);
          const threshold =
            (BAYER[((ox % 4) + 4) % 4][((oy % 4) + 4) % 4] + 0.5) / 16;
          if (edge < threshold) continue;
          cellAlpha *= Math.min(1, 0.5 + edge * 0.5);
        }

        let color;
        if (!isTrail && d > 0.9) {
          color = COLORS.rim;
        } else {
          const shade = (rx / a) * 0.62 + (ry / b) * 0.72;
          if (isTrail) color = shade < 0 ? COLORS.dark : COLORS.base;
          else if (shade < -0.58) color = COLORS.highlight;
          else if (shade < 0.05) color = COLORS.light;
          else if (shade < 0.55) color = COLORS.base;
          else color = COLORS.dark;
        }

        ctx.globalAlpha = cellAlpha;
        ctx.fillStyle = color;
        ctx.fillRect(gx + ox * view.cell, gy + oy * view.cell, view.cell, view.cell);
      }
    }
  }

  function draw(now) {
    ctx.clearRect(0, 0, view.w, view.h);

    // ambient pixel dust — brightens as the ball passes by
    for (const s of stars) {
      const twinkle = 0.55 + 0.45 * Math.sin(now * 0.001 * s.speed + s.phase);
      const dx = s.x - ball.x;
      const dy = s.y - ball.y;
      const proximity = Math.max(0, 1 - Math.sqrt(dx * dx + dy * dy) / 240);
      ctx.globalAlpha = Math.min(1, s.a * twinkle + proximity * 0.18);
      ctx.fillStyle = s.color;
      ctx.fillRect(s.x, s.y, view.cell, view.cell);
    }

    // once the wall has pushed the ball above the screen, only the dust is left
    if (ball.y < -haloRadius()) return;

    const speed = Math.hypot(ball.vx, ball.vy);
    const stretch =
      Math.min(0.22, speed / 2200) * (reduceMotion ? 0.3 : 1);
    const angle = Math.atan2(ball.vy, ball.vx);

    drawHalo(ball.x, ball.y);

    if (!reduceMotion) {
      for (const t of trail) {
        const life = 1 - t.age / 0.46;
        drawPixelBall(t.x, t.y, 3.2 * life + 0.6, 0.32 * life * life, 0, 0, true);
      }
    }

    drawPixelBall(ball.x, ball.y, 4.6, 1, angle, stretch, false);

    for (const p of particles) {
      const life = 1 - p.age / p.life;
      ctx.globalAlpha = Math.min(1, life * 1.4);
      ctx.fillStyle = p.color;
      ctx.fillRect(
        snap(p.x, view.cell),
        snap(p.y, view.cell),
        view.cell,
        view.cell
      );
    }

    ctx.globalAlpha = 1;
  }

  function burst(x, y) {
    if (reduceMotion) return;
    const count = 12;
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + Math.random() * 0.7;
      const sp = 70 + Math.random() * 250;
      particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 70,
        age: 0,
        life: 0.45 + Math.random() * 0.45,
        color:
          i % 4 === 0 ? COLORS.lime : i % 3 === 0 ? COLORS.highlight : COLORS.base,
      });
    }
  }

  const infoSection = document.getElementById("info");
  const detailsSection = document.getElementById("details");

  /* Two bounds for the ball, both in document coordinates:

     — the chips close the hero, so the ball cannot follow the cursor into the
       info section;
     — the Oracle panel is a lid. Once its bottom edge reaches the fold the
       chips wall lets go and the ball is free again below that edge, roaming
       behind the work cards and following the cursor there.

     Measured by measureBallBounds() further down. */
  let ballFloorDoc = Infinity;
  let ballCeilingDoc = Infinity;

  function ballBounds() {
    const scrollY = window.scrollY || window.pageYOffset || 0;
    const floorY = ballFloorDoc - scrollY;
    const ceilY = ballCeilingDoc - scrollY;
    // the lid is in play once the Oracle panel's bottom edge is at the fold
    const belowLid = ceilY < view.h;
    return { floorY, ceilY, belowLid };
  }

  /* In the hero the ball keeps its whole body above the chips; under the lid it
     keeps its whole body below the Oracle panel. */
  function clampToBands(target) {
    const { floorY, ceilY, belowLid } = ballBounds();
    const cell = view.cell;

    if (!belowLid) {
      const wall = floorY - cell * 5.4;
      if (wall < view.h) target.y = Math.min(target.y, wall);
    } else if (ceilY > 0) {
      target.y = Math.max(target.y, ceilY + cell * 3);
    }
    return target;
  }

  let lastTime = performance.now();

  let loopFailed = false;
  let haloClock = 0;

  function loop(now) {
    // queue the next frame first: one bad frame must never freeze the field
    requestAnimationFrame(loop);

    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    try {
      update(dt, now);
      draw(now);
      drawChipGlows();

      // the name's field breathes, but only once the cards are gone
      if (now - haloClock > 40 && body.classList.contains("phase-out")) {
        haloClock = now;
        paintHeroHalo(now);
      }
    } catch (err) {
      if (!loopFailed) {
        loopFailed = true;
        console.error("pixel field frame failed", err);
      }
    }
  }

  // viewport coordinates: the field is fixed, so clientX/Y are canvas coords
  function trackPointer(e) {
    pointer.x = e.clientX;
    pointer.y = e.clientY;
    pointer.active = true;
    pointer.last = performance.now();
  }

  /* A finger dragging the page never keeps a hover: the browser cancels the
     pointer as soon as the gesture becomes a scroll. Touch events keep coming
     for the whole press, so the ball can follow the fingertip until it lifts. */
  function trackTouch(e) {
    const t = e.touches && e.touches[0];
    if (!t) return;
    pointer.x = t.clientX;
    pointer.y = t.clientY;
    pointer.active = true;
    pointer.down = true;
    pointer.last = performance.now();
  }

  function releaseTouch() {
    pointer.down = false;
  }

  window.addEventListener("pointermove", trackPointer, { passive: true });

  window.addEventListener("pointerdown", (e) => {
    trackPointer(e);
    if (e.pointerType === "touch" || e.pointerType === "pen") pointer.down = true;
    burst(e.clientX, e.clientY);
  }, { passive: true });

  window.addEventListener("pointerup", releaseTouch, { passive: true });
  window.addEventListener("pointercancel", releaseTouch, { passive: true });

  window.addEventListener("touchstart", trackTouch, { passive: true });
  window.addEventListener("touchmove", trackTouch, { passive: true });
  window.addEventListener("touchend", releaseTouch, { passive: true });
  window.addEventListener("touchcancel", releaseTouch, { passive: true });

  window.addEventListener("resize", resize, { passive: true });

  resize();
  requestAnimationFrame(loop);

  /* ========================================================================
     4 — The wall under the focus chips
     ------------------------------------------------------------------------
     The chips close the hero, so their bottom edge is the ball's floor: it can
     roam the first screen but never follow the cursor into the info panel.
     ======================================================================== */

  const chipsEl = document.querySelector(".chips");

  function measureBallFloor() {
    if (!chipsEl) return;
    const scrollY = window.scrollY || window.pageYOffset || 0;
    ballFloorDoc = chipsEl.getBoundingClientRect().bottom + scrollY;
  }

  /* The lid the ball comes back under: the dark Oracle panel. */
  function measureBallCeiling() {
    if (!detailsSection) return;
    const scrollY = window.scrollY || window.pageYOffset || 0;
    ballCeilingDoc = detailsSection.getBoundingClientRect().bottom + scrollY;
  }

  function measureBallBounds() {
    measureBallFloor();
    measureBallCeiling();
  }

  /* The chip row sits below the fold, so it wakes up when it scrolls into view
     rather than on a timer. */
  if (chipsEl) {
    if ("IntersectionObserver" in window) {
      const chipWatch = new IntersectionObserver(
        (entries) => {
          if (!entries.some((e) => e.isIntersecting)) return;
          body.classList.add("chips-in");
          chipWatch.disconnect();
        },
        { threshold: 0.4 }
      );
      chipWatch.observe(chipsEl);
    } else {
      body.classList.add("chips-in");
    }
  }

  measureBallBounds();
  window.addEventListener("load", measureBallBounds);
  window.addEventListener("resize", measureBallBounds, { passive: true });
  if (document.fonts) document.fonts.ready.then(measureBallBounds);
  if ("ResizeObserver" in window) {
    const boundsWatch = new ResizeObserver(measureBallBounds);
    if (chipsEl) boundsWatch.observe(chipsEl);
    if (detailsSection) boundsWatch.observe(detailsSection);
  }

  /* ------------------------------------------------------------------------
     Chip halos — when the ball comes near a chip, a pixel halo in that chip's
     own colour swells around it, drawn the same way as the ball's own light.
     ------------------------------------------------------------------------ */

  const chipEls = Array.from(document.querySelectorAll(".chip"));

  const chipGlows = chipEls.map((chip) => {
    const canvas = document.createElement("canvas");
    canvas.className = "chip-glow";
    canvas.setAttribute("aria-hidden", "true");
    chip.appendChild(canvas);
    return {
      chip,
      canvas,
      ctx: canvas.getContext("2d"),
      colour: getComputedStyle(chip).backgroundColor,
      boxW: 0,
      boxH: 0,
      lit: false,
    };
  });

  /* The ball is painted behind the page, so when it slides behind a chip only
     its light reaches the surface: a very faint patch of white cells, drawn on
     the chip's own lattice-aligned canvas, under the label. */
  function paintChipGlow(g, rect) {
    const cell = view.cell;
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);

    if (g.boxW !== w || g.boxH !== h) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      g.boxW = w;
      g.boxH = h;
      g.canvas.width = Math.round(w * dpr);
      g.canvas.height = Math.round(h * dpr);
      g.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.lit = false;
    }

    const ctx = g.ctx;
    ctx.clearRect(0, 0, w, h);

    drawSquareLight(
      ctx,
      ball.x - rect.left,
      ball.y - rect.top,
      haloRadius(),
      cell,
      cell,
      "#ffffff",
      (t, gx, gy, c) => {
        if (bayerSkip(t, 0.5, gx, gy, c)) return 0;
        if (t < 0.5) return 0.16;
        if (t < 0.75) return 0.09;
        return 0.04;
      }
    );
  }

  function drawChipGlows() {
    if (!chipGlows.length) return;

    for (const g of chipGlows) {
      const rect = g.chip.getBoundingClientRect();

      const dx = Math.max(rect.left - ball.x, 0, ball.x - rect.right);
      const dy = Math.max(rect.top - ball.y, 0, ball.y - rect.bottom);
      const near = Math.hypot(dx, dy) <= haloRadius();

      if (!near) {
        if (g.lit) {
          g.ctx.clearRect(0, 0, g.boxW, g.boxH);
          g.lit = false;
        }
        continue;
      }

      paintChipGlow(g, rect);
      g.lit = true;
    }
  }

  /* ========================================================================
     5 — The green field behind the name
     ------------------------------------------------------------------------
     Drawn as a disc of pixel cells on a canvas instead of a CSS gradient, so its
     squares butt up against each other exactly like the ball's light — banded
     brightness, dithered rim, nothing soft.
     ======================================================================== */

  const haloCanvas = stack.querySelector(".halo");
  const haloCtx = haloCanvas ? haloCanvas.getContext("2d") : null;

  function drawPixelEllipse(g, cx, cy, rx, ry, cell, color, alphaFor) {
    const grow = (Math.SQRT2 * (cell / 2)) / Math.min(rx, ry);
    const minX = Math.floor((cx - rx) / cell) * cell;
    const maxX = cx + rx;
    const minY = Math.floor((cy - ry) / cell) * cell;
    const maxY = cy + ry;

    g.fillStyle = color;

    for (let gy = minY; gy < maxY; gy += cell) {
      for (let gx = minX; gx < maxX; gx += cell) {
        const px = gx + cell / 2 - cx;
        const py = gy + cell / 2 - cy;
        const t = Math.hypot(px / rx, py / ry);

        // whole squares only: nothing on the rim gets sliced
        if (t + grow > 1) continue;

        const alpha = alphaFor(t, gx, gy, cell);
        if (alpha <= 0) continue;

        g.globalAlpha = alpha;
        g.fillRect(gx, gy, cell, cell);
      }
    }

    g.globalAlpha = 1;
  }

  /* Size the bitmap once per layout change; the painting happens every frame so
     the field can breathe. */
  let haloW = 0;
  let haloH = 0;
  let haloCell = 8;

  function sizeHeroHalo() {
    if (!haloCanvas || !haloCtx) return false;
    const w = haloCanvas.clientWidth;
    const h = haloCanvas.clientHeight;
    if (!w || !h) return false;

    if (w !== haloW || h !== haloH) {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      haloCanvas.width = Math.round(w * dpr);
      haloCanvas.height = Math.round(h * dpr);
      haloCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      haloW = w;
      haloH = h;
    }
    haloCell = cellSizeFor(stack.getBoundingClientRect().width);
    return true;
  }

  /* Slow flicker per cell, like embers: two noise fields two tenths of a second
     apart, cross-faded, so the squares shimmer instead of strobing. */
  function emberNoise(i, j, now) {
    const phase = now * 0.0022;
    const step = Math.floor(phase);
    const f = phase - step;
    const a = hash2(i, j, step);
    const b = hash2(i, j, step + 1);
    return a + (b - a) * f;
  }

  function paintHeroHalo(now) {
    if (!sizeHeroHalo()) return;

    const w = haloW;
    const h = haloH;

    // breathing: the field swells and dims a touch
    const breath = 1 + 0.045 * Math.sin(now * 0.00085);
    const intensity = 0.92 + 0.08 * Math.sin(now * 0.0012 + 1.1);

    haloCtx.clearRect(0, 0, w, h);

    drawPixelEllipse(
      haloCtx,
      w / 2,
      h / 2,
      (w / 2) * breath,
      (h / 2) * breath,
      haloCell,
      COLORS.lime,
      (t, gx, gy, c) => {
        if (bayerSkip(t, 0.72, gx, gy, c)) return 0;

        // 10% of light at the very centre, stepping down to 2% at the rim
        let base;
        if (t < 0.45) base = 0.1;
        else if (t < 0.62) base = 0.08;
        else if (t < 0.78) base = 0.06;
        else if (t < 0.9) base = 0.04;
        else base = 0.02;

        const ember = 0.82 + 0.36 * emberNoise((gx / c) | 0, (gy / c) | 0, now);

        // the breathing and flicker only ever dim; the centre holds 10% at most
        return Math.min(0.1, base * intensity * ember);
      }
    );
  }

  // one paint when the page settles, then the ball's loop keeps it alive
  function drawHeroHalo() {
    paintHeroHalo(performance.now());
  }

  drawHeroHalo();
  window.addEventListener("resize", drawHeroHalo, { passive: true });
  window.addEventListener("load", drawHeroHalo);
  if (document.fonts) document.fonts.ready.then(drawHeroHalo);

  /* ========================================================================
     6 — Information section corners
     ------------------------------------------------------------------------
     The same pixel-stepped chamfer as the name cards, stamped onto the info
     stack's layers so the two sections share one lattice.
     ======================================================================== */

  const infoStack = infoSection ? infoSection.querySelector(".info-stack") : null;
  const infoFrames = infoStack ? Array.from(infoStack.querySelectorAll(".frame")) : [];

  function stepInfoCorners() {
    if (!infoStack || !infoFrames.length) return;
    const width = infoStack.getBoundingClientRect().width;
    if (!width) return;

    const cell = cellSizeFor(width);
    const frac = chamferFractions(infoStack);

    for (const frame of infoFrames) {
      const w = frame.offsetWidth;
      const h = frame.offsetHeight;
      if (!w || !h) continue;

      const pts = pixelChamferPolygon(
        {
          x: frame.offsetLeft,
          y: frame.offsetTop,
          w,
          h,
          cutX: w * frac.x,
          cutY: h * frac.y,
          // only the top-right corner is cut here: the info panel has a square
          // bottom-left corner
          bottomCut: false,
        },
        cell
      );

      frame.style.clipPath =
        "polygon(" +
        pts.map((p) => p[0].toFixed(1) + "px " + p[1].toFixed(1) + "px").join(", ") +
        ")";
    }

    /* The four colour layers the card sits on, each one --o further out up-left
       than the last and each with its own pixel-stepped chamfer. They are drawn
       as one generated SVG behind the card: a single pseudo-element cannot give
       four separate boxes their own clip-path, and clipping one box would eat
       the steps. Same lattice as the card, so the notch stays nested. */
    const height = infoStack.offsetHeight;
    /* --o is read off the card rather than off the custom property: a custom
       property keeps its clamp() text, not a resolved length. The card's margin
       is 4 × --o, and offsetLeft counts margin but not padding. */
    const step = (infoFrames[0] ? infoFrames[0].offsetLeft : 0) / 4;
    const palette = ["#ee8c39", "#e75ea0", "#c8f354", "#7449ef"]; // orange → purple
    const shapes = [];

    palette.forEach((fill, n) => {
      const inset = step * n;
      const w = width - inset;
      const h = height - inset;
      if (w <= 0 || h <= 0) return;

      const pts = pixelChamferPolygon(
        { x: 0, y: 0, w, h, cutX: w * frac.x, cutY: h * frac.y, bottomCut: false },
        cell
      );

      // the layer starts at (inset, inset) inside the stack
      const d =
        "M" +
        pts
          .map((p) => (p[0] + inset).toFixed(1) + "," + (p[1] + inset).toFixed(1))
          .join("L") +
        "Z";
      shapes.push('<path d="' + d + '" fill="' + fill + '"/>');
    });

    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="' +
      width +
      '" height="' +
      height +
      '" viewBox="0 0 ' +
      width +
      " " +
      height +
      '">' +
      shapes.join("") +
      "</svg>";

    infoStack.style.setProperty(
      "--offset-layers",
      'url("data:image/svg+xml,' + encodeURIComponent(svg) + '")'
    );
  }

  /* The hairline between the columns runs from the top of the sidebar down to
     the bottom of the bio text, so it stops where the words stop. */
  const infoCopy = infoStack
    ? infoStack.querySelector(".info-copy")
    : null;
  const infoSide = infoStack
    ? infoStack.querySelector(".info-side")
    : null;
  const infoCard = infoStack
    ? infoStack.querySelector(".info-card")
    : null;

  function sizeInfoDivider() {
    if (!infoCopy || !infoSide || !infoCard) return;
    if (!infoSide.offsetParent) return; // hidden (single-column layout)

    const bio = infoCopy.getBoundingClientRect();
    const side = infoSide.getBoundingClientRect();
    // cover the whole sidebar, and never stop before the bio ends
    const bottom = Math.max(bio.bottom, side.bottom);
    const height = Math.max(0, bottom - side.top);

    infoCard.style.setProperty("--info-divider", height.toFixed(1) + "px");
  }

  function layoutInfo() {
    stepInfoCorners();
    sizeInfoDivider();
  }

  layoutInfo();
  window.addEventListener("load", layoutInfo);
  window.addEventListener("resize", layoutInfo, { passive: true });
  if (document.fonts) document.fonts.ready.then(layoutInfo);
  if ("ResizeObserver" in window && infoStack) {
    new ResizeObserver(layoutInfo).observe(infoStack);
  }

  /* ========================================================================
     7 — Panel corners
     ------------------------------------------------------------------------
     The two work panels wear the same stepped corner as the info panel: one
     cut at the top-right, square everywhere else.
     ======================================================================== */

  const workPanels = Array.from(document.querySelectorAll(".panel"));

  function stepPanelCorners() {
    for (const panel of workPanels) {
      const width = panel.getBoundingClientRect().width;
      if (!width) continue;

      const cell = cellSizeFor(width);
      const frac = chamferFractions(panel);
      const boxes = [
        panel.querySelector(".panel-card"),
        ...panel.querySelectorAll(".panel-shadow"),
      ];

      for (const box of boxes) {
        if (!box) continue;
        const w = box.offsetWidth;
        const h = box.offsetHeight;
        if (!w || !h) continue;

        const pts = pixelChamferPolygon(
          {
            x: 0,
            y: 0,
            w,
            h,
            cutX: w * frac.x,
            // a long card (the case study grows with its figures) would shear
            // an enormous diagonal off its corner, so the cut never grows past
            // the horizontal one: the chamfer stays roughly square
            cutY: Math.min(h * frac.y, w * frac.x),
            bottomCut: false,
          },
          cell
        );

        box.style.clipPath =
          "polygon(" +
          pts.map((p) => p[0].toFixed(1) + "px " + p[1].toFixed(1) + "px").join(", ") +
          ")";
      }
    }
  }

  stepPanelCorners();
  window.addEventListener("load", stepPanelCorners);
  window.addEventListener("resize", stepPanelCorners, { passive: true });
  if (document.fonts) document.fonts.ready.then(stepPanelCorners);

  /* The cards grow (lazy figures, wrapping text), and a clip-path measured
     against an old height would slice the new copy off. Re-stamp whenever a
     card changes size — clip-path never changes layout, so this cannot loop. */
  if ("ResizeObserver" in window) {
    const panelWatch = new ResizeObserver(stepPanelCorners);
    for (const panel of workPanels) {
      const card = panel.querySelector(".panel-card");
      if (card) panelWatch.observe(card);
    }
  }
})();
