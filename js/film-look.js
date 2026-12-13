/**
 * film-look.js — Film-look color presets, 3D LUT baking, and WebGL2/CPU filter.
 *
 * Approximates Lightroom Camera Raw (Process Version 15.4) presets via:
 *   1. Basic tone (exposure, highlights, shadows, whites, blacks, dehaze, contrast)
 *   2. Point tone curves (Fritsch-Carlson monotone cubic: RGB then R/G/B)
 *   3. 8-band HSL (smooth partition-of-unity weights over hue)
 *   4. Vibrance & saturation
 *   5. Color grading wheels (shadow / midtone / highlight with balance & blending)
 *   6. Blue-primary calibration (neutral-preserving hue rotation & saturation)
 *
 * Each preset is lazily baked into a 33^3 RGBA8 3D LUT and applied with hardware
 * trilinear interpolation in WebGL2 (falling back to CPU trilinear sampling).
 */

const FilmLook = (() => {
  const LUT_SIZE = 33;
  const MAX_CACHE_ENTRIES = 6;
  const MAX_CACHE_PIXELS = 32_000_000;

  const PRESET_IDS = Object.freeze(['off', 'pro400h', 'superia', 'classic-neg', 'c200']);

  const PRESETS = Object.freeze({
    pro400h: Object.freeze({
      id: 'pro400h',
      basic: Object.freeze({
        exposure: 0.46, contrast: 14, highlights: -14, shadows: -20,
        whites: 6, blacks: 20, dehaze: 0, vibrance: 12, saturation: 7,
      }),
      hsl: Object.freeze({
        red:     { h: 0,   s: 0,   l: 0   },
        orange:  { h: 4,   s: 3,   l: 0   },
        yellow:  { h: -5,  s: 17,  l: 18  },
        green:   { h: 0,   s: 0,   l: 0   },
        aqua:    { h: -12, s: 18,  l: -17 },
        blue:    { h: -7,  s: -22, l: 17  },
        purple:  { h: 0,   s: 0,   l: 0   },
        magenta: { h: 0,   s: 0,   l: 0   },
      }),
      grade: Object.freeze({
        shadow:    { hue: 183, sat: 18, lum: 0 },
        midtone:   { hue: 236, sat: 12, lum: 0 },
        highlight: { hue: 0,   sat: 0,  lum: 3 },
        balance: 8,
        blending: 68,
      }),
      calibration: Object.freeze({ blueHue: 13, blueSat: -2 }),
      grain: 18,
      curves: Object.freeze({
        rgb: [[0, 20], [24, 44], [56, 79], [92, 127], [128, 162], [164, 189], [200, 215], [232, 233], [255, 243]],
        r:   [[0, 1], [64, 53], [128, 118], [192, 190], [255, 255]],
        g:   [[0, 0], [64, 60], [128, 119], [192, 184], [255, 254]],
        b:   [[0, 4], [64, 55], [128, 111], [192, 178], [255, 253]],
      }),
    }),
    superia: Object.freeze({
      id: 'superia',
      basic: Object.freeze({
        exposure: 0.08, contrast: 20, highlights: 9, shadows: 35,
        whites: 5, blacks: 0, dehaze: -4, vibrance: 0, saturation: 11,
      }),
      hsl: Object.freeze({
        red:     { h: 0,   s: 0,  l: 0   },
        orange:  { h: 4,   s: -4, l: 4   },
        yellow:  { h: -27, s: 4,  l: 0   },
        green:   { h: 0,   s: 0,  l: 0   },
        aqua:    { h: -4,  s: 28, l: -24 },
        blue:    { h: -12, s: 20, l: -10 },
        purple:  { h: 0,   s: 0,  l: 0   },
        magenta: { h: 0,   s: 0,  l: 0   },
      }),
      grade: Object.freeze({
        shadow:    { hue: 0,   sat: 0, lum: 0 },
        midtone:   { hue: 181, sat: 5, lum: 0 },
        highlight: { hue: 203, sat: 4, lum: 0 },
        balance: 0,
        blending: 58,
      }),
      calibration: Object.freeze({ blueHue: -13, blueSat: 6 }),
      grain: 10,
      curves: Object.freeze({
        rgb: [[0, 6], [24, 23], [56, 59], [92, 98], [128, 137], [164, 174], [200, 207], [232, 232], [255, 247]],
        r:   [[0, 2], [64, 63], [128, 128], [192, 191], [255, 255]],
        g:   [[0, 0], [64, 61], [128, 125], [192, 189], [255, 255]],
        b:   [[0, 0], [64, 59], [128, 120], [192, 186], [255, 252]],
      }),
    }),
    'classic-neg': Object.freeze({
      id: 'classic-neg',
      basic: Object.freeze({
        exposure: 0.10, contrast: 33, highlights: 10, shadows: -27,
        whites: -8, blacks: 0, dehaze: 1, vibrance: 0, saturation: -16,
      }),
      hsl: Object.freeze({
        red:     { h: 0,   s: 0,   l: 0   },
        orange:  { h: 7,   s: 0,   l: -22 },
        yellow:  { h: -17, s: -15, l: -10 },
        green:   { h: 0,   s: 0,   l: 0   },
        aqua:    { h: -2,  s: 7,   l: -34 },
        blue:    { h: -14, s: 33,  l: -22 },
        purple:  { h: 0,   s: 0,   l: 0   },
        magenta: { h: 0,   s: 0,   l: 0   },
      }),
      grade: Object.freeze({
        shadow:    { hue: 198, sat: 7, lum: 0  },
        midtone:   { hue: 239, sat: 6, lum: -4 },
        highlight: { hue: 0,   sat: 0, lum: 8  },
        balance: -5,
        blending: 38,
      }),
      calibration: Object.freeze({ blueHue: -35, blueSat: -8 }),
      grain: 16,
      curves: Object.freeze({
        rgb: [[0, 3], [24, 24], [56, 57], [92, 99], [128, 136], [164, 171], [200, 205], [232, 231], [255, 247]],
        r:   [[0, 0], [64, 61], [128, 127], [192, 191], [255, 255]],
        g:   [[0, 0], [64, 61], [128, 124], [192, 188], [255, 255]],
        b:   [[0, 0], [64, 58], [128, 117], [192, 183], [255, 249]],
      }),
    }),
    c200: Object.freeze({
      id: 'c200',
      basic: Object.freeze({
        exposure: 0.19, contrast: 22, highlights: -4, shadows: 13,
        whites: -16, blacks: 5, dehaze: 0, vibrance: 0, saturation: 0,
      }),
      hsl: Object.freeze({
        red:     { h: 0,   s: 0,  l: 0   },
        orange:  { h: 0,   s: 3,  l: 38  },
        yellow:  { h: -23, s: -5, l: 7   },
        green:   { h: 0,   s: 0,  l: 0   },
        aqua:    { h: 0,   s: 0,  l: -33 },
        blue:    { h: -16, s: 3,  l: -8  },
        purple:  { h: 0,   s: 0,  l: 0   },
        magenta: { h: 0,   s: 0,  l: 0   },
      }),
      grade: Object.freeze({
        shadow:    { hue: 240, sat: 4, lum: 2 },
        midtone:   { hue: 0,   sat: 0, lum: 0 },
        highlight: { hue: 0,   sat: 0, lum: 4 },
        balance: 0,
        blending: 58,
      }),
      calibration: Object.freeze({ blueHue: -14, blueSat: 4 }),
      grain: 8,
      curves: Object.freeze({
        rgb: [[0, 0], [24, 32], [56, 66], [92, 105], [128, 143], [164, 179], [200, 210], [232, 234], [255, 248]],
        r:   [[0, 2], [64, 59], [128, 126], [192, 193], [255, 255]],
        g:   [[0, 0], [64, 61], [128, 124], [192, 190], [255, 253]],
        b:   [[0, 0], [64, 60], [128, 122], [192, 185], [255, 252]],
      }),
    }),
  });

  // Hue centers (degrees) matching Lightroom's 8 HSL color bands.
  const HSL_BANDS = [
    { key: 'red',     center: 0   },
    { key: 'orange',  center: 30  },
    { key: 'yellow',  center: 60  },
    { key: 'green',   center: 120 },
    { key: 'aqua',    center: 180 },
    { key: 'blue',    center: 240 },
    { key: 'purple',  center: 280 },
    { key: 'magenta', center: 320 },
  ];

  function clamp01(v) {
    return v <= 0 ? 0 : (v >= 1 ? 1 : v);
  }

  function smoothstep(edge0, edge1, x) {
    if (edge1 <= edge0) return x < edge0 ? 0 : 1;
    const t = clamp01((x - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
  }

  function srgbToLinear(c) {
    const v = clamp01(c);
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function linearToSrgb(c) {
    const v = clamp01(c);
    return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  }

  function normalizePresetId(id) {
    return Object.prototype.hasOwnProperty.call(PRESETS, id) ? id : 'off';
  }

  function normalizeStrength(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 100;
    return Math.max(0, Math.min(100, Math.round(num)));
  }

  function isActive(settings) {
    if (!settings) return false;
    return normalizePresetId(settings.filmPreset) !== 'off' && normalizeStrength(settings.filmStrength) > 0;
  }

  /**
   * Fritsch-Carlson monotone cubic Hermite spline interpolator.
   * Accepts control points as [x, y] pairs in [0, 255] (or [0, 1] if normalized=true).
   * Guarantees exact interpolation at every knot and preserves monotonicity.
   */
  function createMonotoneCurve(rawPoints, { normalized = false } = {}) {
    const scale = normalized ? 1 : 255;
    const pts = rawPoints
      .map(([x, y]) => [x / scale, y / scale])
      .sort((a, b) => a[0] - b[0]);
    const n = pts.length;
    if (n === 0) return x => clamp01(x);
    if (n === 1) {
      const y0 = clamp01(pts[0][1]);
      return () => y0;
    }

    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i += 1) {
      xs[i] = pts[i][0];
      ys[i] = pts[i][1];
    }

    const dx = new Float64Array(n - 1);
    const slope = new Float64Array(n - 1);
    for (let i = 0; i < n - 1; i += 1) {
      dx[i] = xs[i + 1] - xs[i];
      slope[i] = dx[i] > 0 ? (ys[i + 1] - ys[i]) / dx[i] : 0;
    }

    const m = new Float64Array(n);
    m[0] = slope[0];
    m[n - 1] = slope[n - 2];
    for (let i = 1; i < n - 1; i += 1) {
      if (slope[i - 1] * slope[i] <= 0) {
        m[i] = 0;
      } else {
        const w1 = 2 * dx[i] + dx[i - 1];
        const w2 = dx[i] + 2 * dx[i - 1];
        m[i] = (w1 + w2) / (w1 / slope[i - 1] + w2 / slope[i]);
      }
    }

    // Enforce Fritsch-Carlson monotonicity bounds on every segment.
    for (let i = 0; i < n - 1; i += 1) {
      const s = slope[i];
      if (s === 0) {
        m[i] = 0;
        m[i + 1] = 0;
      } else {
        const a = m[i] / s;
        const b = m[i + 1] / s;
        const h = Math.hypot(a, b);
        if (h > 3) {
          const tau = 3 / h;
          m[i] = tau * a * s;
          m[i + 1] = tau * b * s;
        }
      }
    }

    return function evaluateCurve(xIn) {
      const x = clamp01(xIn);
      if (x <= xs[0]) return clamp01(ys[0]);
      if (x >= xs[n - 1]) return clamp01(ys[n - 1]);
      let lo = 0;
      let hi = n - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (xs[mid] <= x) lo = mid;
        else hi = mid;
      }
      const h = dx[lo];
      if (h <= 0) return clamp01(ys[lo]);
      const t = (x - xs[lo]) / h;
      const t2 = t * t;
      const t3 = t2 * t;
      const h00 = 2 * t3 - 3 * t2 + 1;
      const h10 = t3 - 2 * t2 + t;
      const h01 = -2 * t3 + 3 * t2;
      const h11 = t3 - t2;
      return clamp01(h00 * ys[lo] + h10 * h * m[lo] + h01 * ys[lo + 1] + h11 * h * m[lo + 1]);
    };
  }

  const compiledCurves = new Map();
  function getCompiledCurves(preset) {
    let cached = compiledCurves.get(preset.id);
    if (!cached) {
      cached = {
        rgb: createMonotoneCurve(preset.curves.rgb),
        r:   createMonotoneCurve(preset.curves.r),
        g:   createMonotoneCurve(preset.curves.g),
        b:   createMonotoneCurve(preset.curves.b),
      };
      compiledCurves.set(preset.id, cached);
    }
    return cached;
  }

  /** Smooth highlight shoulder for linear light above threshold t. */
  function softRollOffLinear(x) {
    if (x <= 0) return 0;
    const t = 0.78;
    if (x <= t) return x;
    return t + (1 - t) * Math.tanh((x - t) / (1 - t));
  }

  /** Apply perceptual tone sliders (Highlights/Shadows/Whites/Blacks/Dehaze/Contrast). */
  function applyPerceptualTone(v, basic) {
    let y = clamp01(v);
    const { highlights, shadows, whites, blacks, dehaze, contrast } = basic;

    // Highlights & Shadows (smooth mid-upper / mid-lower tonal masks)
    if (highlights !== 0) {
      const wH = y * y * (1 - 0.25 * y);
      y += (highlights / 100) * 0.20 * wH;
    }
    if (shadows !== 0) {
      const inv = 1 - y;
      const wS = inv * inv * (0.25 + 0.75 * smoothstep(0.0, 0.22, y));
      y += (shadows / 100) * 0.22 * wS;
    }
    y = clamp01(y);

    // Whites & Blacks (endpoint lifts/compressions)
    if (whites !== 0) {
      const wW = Math.pow(y, 2.2);
      y += (whites / 100) * 0.13 * wW;
    }
    if (blacks !== 0) {
      const wB = Math.pow(1 - y, 2.6);
      y += (blacks / 100) * 0.11 * wB;
    }
    y = clamp01(y);

    // Subtle dehaze (black-point & lower-mid contrast)
    if (dehaze !== 0) {
      const d = (dehaze / 100) * 0.08;
      y -= d * (1 - y) * (1 - 0.5 * y);
      y = clamp01(y);
    }

    // Contrast: smooth strictly monotone S-curve around 0.5
    if (contrast !== 0) {
      const c = (contrast / 100) * 0.125;
      y -= c * Math.sin(2 * Math.PI * y);
      y = clamp01(y);
    }

    return y;
  }

  function rgbToHsl(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) * 0.5;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
    return [h, s, l];
  }

  function hue2rgb(p, q, tIn) {
    let t = tIn;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 0.5) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  }

  function hslToRgb(hDeg, s, l) {
    if (s <= 0) return [l, l, l];
    const h = (((hDeg % 360) + 360) % 360) / 360;
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return [
      clamp01(hue2rgb(p, q, h + 1 / 3)),
      clamp01(hue2rgb(p, q, h)),
      clamp01(hue2rgb(p, q, h - 1 / 3)),
    ];
  }

  /** Evaluate 8-band HSL adjustment with smooth partition-of-unity hue weights. */
  function applyHslBands(r, g, b, hslConfig) {
    const [h, s, l] = rgbToHsl(r, g, b);
    const satMask = smoothstep(0.0, 0.14, s);
    if (satMask <= 0) return [r, g, b];

    const hue = ((h % 360) + 360) % 360;
    // Locate the two neighboring band centers spanning `hue`.
    let i0 = HSL_BANDS.length - 1;
    let i1 = 0;
    let c0 = HSL_BANDS[i0].center;
    let c1 = 360;
    for (let i = 0; i < HSL_BANDS.length; i += 1) {
      const start = HSL_BANDS[i].center;
      const nextIndex = (i + 1) % HSL_BANDS.length;
      const end = nextIndex === 0 ? 360 : HSL_BANDS[nextIndex].center;
      if (hue >= start && hue < end) {
        i0 = i;
        i1 = nextIndex;
        c0 = start;
        c1 = end;
        break;
      }
    }

    const u = (hue - c0) / (c1 - c0);
    const w1 = u * u * (3 - 2 * u);
    const w0 = 1 - w1;
    const b0 = hslConfig[HSL_BANDS[i0].key];
    const b1 = hslConfig[HSL_BANDS[i1].key];

    const adjH = b0.h * w0 + b1.h * w1;
    const adjS = b0.s * w0 + b1.s * w1;
    const adjL = b0.l * w0 + b1.l * w1;

    if (adjH === 0 && adjS === 0 && adjL === 0) return [r, g, b];

    const nextH = (hue + (adjH / 100) * 28 * satMask + 360) % 360;
    const nextS = clamp01(s * Math.max(0, 1 + (adjS / 100) * 0.62 * satMask));
    const lumBell = 4 * l * (1 - l);
    const nextL = clamp01(l + (adjL / 100) * 0.22 * satMask * lumBell);
    return hslToRgb(nextH, nextS, nextL);
  }

  /** Convert a color-grading wheel hue (degrees) into a zero-luma chroma offset vector. */
  function wheelChromaVector(hueDeg) {
    const [tr, tg, tb] = hslToRgb(hueDeg, 1, 0.5);
    const luma = 0.2126 * tr + 0.7152 * tg + 0.0722 * tb;
    return [tr - luma, tg - luma, tb - luma];
  }

  /** Apply Lightroom-like 3-way color grading wheels with Balance and Blending. */
  function applyColorGrading(r, g, b, grade) {
    const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const mid = 0.5 - (grade.balance / 100) * 0.25;
    const bw = 0.16 + (grade.blending / 100) * 0.34;

    const wShadow = (1 - smoothstep(Math.max(0, mid - bw), Math.min(1, mid + bw * 0.45), luma))
      * smoothstep(0.0, 0.08, luma + 0.02);
    const wHighlight = smoothstep(Math.max(0, mid - bw * 0.45), Math.min(1, mid + bw), luma)
      * (1 - smoothstep(0.95, 1.0, luma));
    const wMidtone = 4 * luma * (1 - luma);

    let dr = 0;
    let dg = 0;
    let db = 0;
    let dLum = 0;

    const addWheel = (wheel, weight, tintScale) => {
      if (weight <= 0) return;
      if (wheel.sat > 0) {
        const [cr, cg, cb] = wheelChromaVector(wheel.hue);
        const amount = (wheel.sat / 100) * tintScale * weight;
        dr += cr * amount;
        dg += cg * amount;
        db += cb * amount;
      }
      if (wheel.lum !== 0) {
        dLum += (wheel.lum / 100) * 0.075 * weight;
      }
    };

    // Scale wheel chroma conservatively so tints stay subtle and natural.
    addWheel(grade.shadow,    wShadow,    0.11);
    addWheel(grade.midtone,   wMidtone,   0.09);
    addWheel(grade.highlight, wHighlight, 0.11);

    return [
      clamp01(r + dr + dLum),
      clamp01(g + dg + dLum),
      clamp01(b + db + dLum),
    ];
  }

  /**
   * Neutral-preserving Blue-Primary Calibration approximation.
   * Matrix rows sum to 1 so neutral grays (R=G=B) are invariant.
   */
  function applyBlueCalibration(r, g, b, calibration) {
    let nr = r;
    let ng = g;
    let nb = b;

    if (calibration.blueHue !== 0) {
      const h = (calibration.blueHue / 100) * 0.22;
      const r2 = (1 - 0.45 * h) * nr + 0.45 * h * nb;
      const g2 = (1 + h) * ng - h * nb;
      const b2 = nb;
      nr = clamp01(r2);
      ng = clamp01(g2);
      nb = clamp01(b2);
    }

    if (calibration.blueSat !== 0) {
      const luma = 0.2126 * nr + 0.7152 * ng + 0.0722 * nb;
      const maxRG = Math.max(nr, ng);
      const bluePresence = clamp01((nb - maxRG) * 2.2);
      if (bluePresence > 0) {
        const factor = Math.max(0, 1 + (calibration.blueSat / 100) * 0.55 * bluePresence);
        nr = clamp01(luma + (nr - luma) * factor);
        ng = clamp01(luma + (ng - luma) * factor);
        nb = clamp01(luma + (nb - luma) * factor);
      }
    }

    return [nr, ng, nb];
  }

  /**
   * Pure pixel evaluation for a single sRGB pixel in [0, 1].
   * Order: Basic Tone -> Point Curves -> 8-band HSL -> Saturation/Vibrance -> Color Grading -> Blue Calibration.
   */
  function evaluateFilmPixel(rIn, gIn, bIn, presetId, strength = 1) {
    const r0 = clamp01(rIn);
    const g0 = clamp01(gIn);
    const b0 = clamp01(bIn);
    const preset = PRESETS[presetId];
    const mix = clamp01(strength);
    if (!preset || mix <= 0) return [r0, g0, b0];

    const { basic, hsl, grade, calibration } = preset;

    // 1a. Exposure in linear light with highlight shoulder roll-off
    let r = r0;
    let g = g0;
    let b = b0;
    if (basic.exposure !== 0) {
      const gain = Math.pow(2, basic.exposure);
      r = linearToSrgb(softRollOffLinear(srgbToLinear(r) * gain));
      g = linearToSrgb(softRollOffLinear(srgbToLinear(g) * gain));
      b = linearToSrgb(softRollOffLinear(srgbToLinear(b) * gain));
    }

    // 1b. Highlights, shadows, whites, blacks, dehaze, contrast
    r = applyPerceptualTone(r, basic);
    g = applyPerceptualTone(g, basic);
    b = applyPerceptualTone(b, basic);

    // 2. Point tone curves: RGB first, then per-channel R, G, B
    const curves = getCompiledCurves(preset);
    r = curves.r(curves.rgb(r));
    g = curves.g(curves.rgb(g));
    b = curves.b(curves.rgb(b));

    // 3. 8-band HSL
    [r, g, b] = applyHslBands(r, g, b, hsl);

    // 4. Vibrance & saturation (around Rec.709 luma)
    if (basic.vibrance !== 0 || basic.saturation !== 0) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 1e-5 ? (maxC - minC) / maxC : 0;
      const vibBoost = (basic.vibrance / 100) * 0.50 * (1 - sat);
      const satBoost = (basic.saturation / 100) * 0.55;
      const mult = Math.max(0, 1 + vibBoost + satBoost);
      r = clamp01(luma + (r - luma) * mult);
      g = clamp01(luma + (g - luma) * mult);
      b = clamp01(luma + (b - luma) * mult);
    }

    // 5. Color grading wheels
    [r, g, b] = applyColorGrading(r, g, b, grade);

    // 6. Blue-primary calibration
    [r, g, b] = applyBlueCalibration(r, g, b, calibration);

    if (mix >= 1) return [r, g, b];
    return [
      r0 + (r - r0) * mix,
      g0 + (g - g0) * mix,
      b0 + (b - b0) * mix,
    ];
  }

  // ─── 3D LUT baking & trilinear CPU lookup ───────────────────────────────────

  const bakedLuts = new Map();

  function bakeLut3D(presetId, size = LUT_SIZE) {
    const validId = normalizePresetId(presetId);
    if (validId === 'off') return null;
    const cacheKey = `${validId}:${size}`;
    let data = bakedLuts.get(cacheKey);
    if (data) return data;

    data = new Uint8Array(size * size * size * 4);
    const inv = 1 / (size - 1);
    let offset = 0;
    for (let bi = 0; bi < size; bi += 1) {
      const b = bi * inv;
      for (let gi = 0; gi < size; gi += 1) {
        const g = gi * inv;
        for (let ri = 0; ri < size; ri += 1) {
          const r = ri * inv;
          const [or, og, ob] = evaluateFilmPixel(r, g, b, validId, 1);
          data[offset]     = Math.round(or * 255);
          data[offset + 1] = Math.round(og * 255);
          data[offset + 2] = Math.round(ob * 255);
          data[offset + 3] = 255;
          offset += 4;
        }
      }
    }
    bakedLuts.set(cacheKey, data);
    return data;
  }

  function sampleLut3D(lut, size, rIn, gIn, bIn) {
    const maxIdx = size - 1;
    const rx = clamp01(rIn) * maxIdx;
    const gx = clamp01(gIn) * maxIdx;
    const bx = clamp01(bIn) * maxIdx;

    const r0 = Math.floor(rx);
    const g0 = Math.floor(gx);
    const b0 = Math.floor(bx);
    const r1 = r0 < maxIdx ? r0 + 1 : maxIdx;
    const g1 = g0 < maxIdx ? g0 + 1 : maxIdx;
    const b1 = b0 < maxIdx ? b0 + 1 : maxIdx;

    const fr = rx - r0;
    const fg = gx - g0;
    const fb = bx - b0;

    const strideG = size * 4;
    const strideB = size * strideG;

    const c000 = b0 * strideB + g0 * strideG + r0 * 4;
    const c100 = b0 * strideB + g0 * strideG + r1 * 4;
    const c010 = b0 * strideB + g1 * strideG + r0 * 4;
    const c110 = b0 * strideB + g1 * strideG + r1 * 4;
    const c001 = b1 * strideB + g0 * strideG + r0 * 4;
    const c101 = b1 * strideB + g0 * strideG + r1 * 4;
    const c011 = b1 * strideB + g1 * strideG + r0 * 4;
    const c111 = b1 * strideB + g1 * strideG + r1 * 4;

    const inv255 = 1 / 255;
    const out = [0, 0, 0];
    for (let ch = 0; ch < 3; ch += 1) {
      const x00 = lut[c000 + ch] + (lut[c100 + ch] - lut[c000 + ch]) * fr;
      const x10 = lut[c010 + ch] + (lut[c110 + ch] - lut[c010 + ch]) * fr;
      const x01 = lut[c001 + ch] + (lut[c101 + ch] - lut[c001 + ch]) * fr;
      const x11 = lut[c011 + ch] + (lut[c111 + ch] - lut[c011 + ch]) * fr;
      const y0 = x00 + (x10 - x00) * fg;
      const y1 = x01 + (x11 - x01) * fg;
      out[ch] = (y0 + (y1 - y0) * fb) * inv255;
    }
    return out;
  }

  // ─── Deterministic seeded grain helper ──────────────────────────────────────

  function presetGrainSeed(presetId, width, height) {
    let hash = 2166136261;
    const key = `${presetId}:${width}x${height}`;
    for (let i = 0; i < key.length; i += 1) {
      hash ^= key.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return ((hash >>> 0) % 10000) / 10000;
  }

  // ─── WebGL2 3D LUT renderer ─────────────────────────────────────────────────

  const VERTEX_SHADER = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

  const FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler3D;

uniform sampler2D uImage;
uniform sampler3D uLut;
uniform float uLutSize;
uniform float uStrength;
uniform float uGrainAmount;
uniform float uGrainSeed;
uniform vec2 uGrainScale;

in vec2 vUv;
out vec4 fragColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec4 src = texture(uImage, vUv);
  vec3 uvw = (src.rgb * (uLutSize - 1.0) + 0.5) / uLutSize;
  vec3 graded = texture(uLut, uvw).rgb;
  vec3 rgb = mix(src.rgb, graded, uStrength);

  if (uGrainAmount > 0.0) {
    vec2 cell = floor(vUv * uGrainScale) + vec2(uGrainSeed * 137.0, uGrainSeed * 293.0);
    float n = (hash12(cell) + hash12(cell + vec2(17.13, 31.7)) - 1.0);
    float luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    float midWeight = 4.0 * luma * (1.0 - luma);
    float delta = n * uGrainAmount * midWeight;
    rgb = clamp(rgb + vec3(delta), 0.0, 1.0);
  }

  fragColor = vec4(rgb, src.a);
}`;

  let glState = null;
  let glDisabled = false;

  function disposeGlState() {
    if (!glState) return;
    const { gl, canvas, program, vao, buffer, imageTex, lutTextures } = glState;
    try {
      if (gl && !gl.isContextLost()) {
        for (const tex of lutTextures.values()) gl.deleteTexture(tex);
        gl.deleteTexture(imageTex);
        gl.deleteBuffer(buffer);
        gl.deleteVertexArray(vao);
        gl.deleteProgram(program);
      }
    } catch (_) {}
    try { canvas.width = 0; canvas.height = 0; } catch (_) {}
    glState = null;
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function ensureGlState() {
    if (glDisabled || typeof document === 'undefined') return null;
    if (glState && !glState.gl.isContextLost()) return glState;
    if (glState) disposeGlState();

    const canvas = document.createElement('canvas');
    let gl = null;
    try {
      gl = canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        premultipliedAlpha: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
    } catch (_) {
      gl = null;
    }
    if (!gl) {
      glDisabled = true;
      return null;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    if (!vs || !fs) {
      if (vs) gl.deleteShader(vs);
      if (fs) gl.deleteShader(fs);
      glDisabled = true;
      return null;
    }

    const program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      glDisabled = true;
      return null;
    }

    const vao = gl.createVertexArray();
    const buffer = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const imageTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, imageTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindTexture(gl.TEXTURE_2D, null);

    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;

    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault();
      if (glState && glState.canvas === canvas) glState = null;
    }, false);

    glState = {
      canvas,
      gl,
      program,
      vao,
      buffer,
      imageTex,
      maxTextureSize,
      lutTextures: new Map(),
      uniforms: {
        uImage:       gl.getUniformLocation(program, 'uImage'),
        uLut:         gl.getUniformLocation(program, 'uLut'),
        uLutSize:     gl.getUniformLocation(program, 'uLutSize'),
        uStrength:    gl.getUniformLocation(program, 'uStrength'),
        uGrainAmount: gl.getUniformLocation(program, 'uGrainAmount'),
        uGrainSeed:   gl.getUniformLocation(program, 'uGrainSeed'),
        uGrainScale:  gl.getUniformLocation(program, 'uGrainScale'),
      },
    };
    return glState;
  }

  function getGlLutTexture(state, presetId) {
    let tex = state.lutTextures.get(presetId);
    if (tex) return tex;
    const lut = bakeLut3D(presetId, LUT_SIZE);
    if (!lut) return null;
    const { gl } = state;
    tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, tex);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, LUT_SIZE, LUT_SIZE, LUT_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, lut);
    gl.bindTexture(gl.TEXTURE_3D, null);
    state.lutTextures.set(presetId, tex);
    return tex;
  }

  function renderWebGL2(source, width, height, presetId, strengthNorm, applyGrain) {
    const state = ensureGlState();
    if (!state) return null;
    if (width > state.maxTextureSize || height > state.maxTextureSize) return null;

    const lutTex = getGlLutTexture(state, presetId);
    if (!lutTex) return null;

    const { gl, canvas, program, vao, imageTex, uniforms } = state;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    try {
      gl.viewport(0, 0, width, height);
      gl.useProgram(program);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, imageTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.uniform1i(uniforms.uImage, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_3D, lutTex);
      gl.uniform1i(uniforms.uLut, 1);

      gl.uniform1f(uniforms.uLutSize, LUT_SIZE);
      gl.uniform1f(uniforms.uStrength, strengthNorm);

      const preset = PRESETS[presetId];
      const grainNorm = applyGrain && preset.grain > 0
        ? (preset.grain / 100) * 0.14 * strengthNorm
        : 0;
      const grainCell = Math.max(1, Math.min(width, height) / 900);
      gl.uniform1f(uniforms.uGrainAmount, grainNorm);
      gl.uniform1f(uniforms.uGrainSeed, presetGrainSeed(presetId, width, height));
      gl.uniform2f(uniforms.uGrainScale, width / grainCell, height / grainCell);

      gl.bindVertexArray(vao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.bindVertexArray(null);
      return canvas;
    } catch (_) {
      disposeGlState();
      return null;
    }
  }

  // ─── CPU fallback (2D Canvas + ImageData + trilinear 3D LUT) ────────────────

  let cpuScratchCanvas = null;

  function hash2dCpu(x, y, seedInt) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + seedInt) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  }

  function renderCpu(source, width, height, presetId, strengthNorm, applyGrain, targetCanvas = null) {
    const lut = bakeLut3D(presetId, LUT_SIZE);
    if (!lut) return null;

    const canvas = targetCanvas || document.createElement('canvas');
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    const pixels = imgData.data;

    const preset = PRESETS[presetId];
    const grainAmp = applyGrain && preset.grain > 0
      ? (preset.grain / 100) * 0.14 * strengthNorm * 255
      : 0;
    const grainCell = Math.max(1, Math.min(width, height) / 900);
    const seedInt = Math.floor(presetGrainSeed(presetId, width, height) * 1000003) | 0;
    const inv255 = 1 / 255;
    const invStrength = 1 - strengthNorm;

    for (let y = 0; y < height; y += 1) {
      const gy = grainAmp > 0 ? Math.floor(y / grainCell) : 0;
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x += 1) {
        const i = rowOffset + x * 4;
        const r0 = pixels[i] * inv255;
        const g0 = pixels[i + 1] * inv255;
        const b0 = pixels[i + 2] * inv255;
        const [lr, lg, lb] = sampleLut3D(lut, LUT_SIZE, r0, g0, b0);

        let r = (r0 * invStrength + lr * strengthNorm) * 255;
        let g = (g0 * invStrength + lg * strengthNorm) * 255;
        let b = (b0 * invStrength + lb * strengthNorm) * 255;

        if (grainAmp > 0) {
          const gx = Math.floor(x / grainCell);
          const n = hash2dCpu(gx, gy, seedInt) + hash2dCpu(gx + 17, gy + 31, seedInt) - 1;
          const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) * inv255;
          const delta = n * grainAmp * 4 * luma * (1 - luma);
          r += delta;
          g += delta;
          b += delta;
        }

        pixels[i]     = r <= 0 ? 0 : (r >= 255 ? 255 : Math.round(r));
        pixels[i + 1] = g <= 0 ? 0 : (g >= 255 ? 255 : Math.round(g));
        pixels[i + 2] = b <= 0 ? 0 : (b >= 255 ? 255 : Math.round(b));
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return canvas;
  }

  // ─── Bounded LRU cache per (source, dimensions, preset, strength, grain) ────

  // Each entry: { sourceRef, variantKey, canvas, pixels }
  const lruEntries = [];
  const sourceIndex = new WeakMap();
  let cachedTotalPixels = 0;

  function releaseCanvas(canvas) {
    if (!canvas) return;
    try { canvas.width = 0; canvas.height = 0; } catch (_) {}
  }

  function removeEntry(entry) {
    const idx = lruEntries.indexOf(entry);
    if (idx !== -1) lruEntries.splice(idx, 1);
    const map = sourceIndex.get(entry.sourceRef);
    if (map) {
      map.delete(entry.variantKey);
      if (map.size === 0) sourceIndex.delete(entry.sourceRef);
    }
    cachedTotalPixels = Math.max(0, cachedTotalPixels - entry.pixels);
    releaseCanvas(entry.canvas);
  }

  function evictIfNeeded(incomingPixels) {
    while (
      lruEntries.length > 0 &&
      (lruEntries.length >= MAX_CACHE_ENTRIES || cachedTotalPixels + incomingPixels > MAX_CACHE_PIXELS)
    ) {
      removeEntry(lruEntries[0]);
    }
  }

  function getCachedCanvas(sourceRef, variantKey) {
    if (!sourceRef || typeof sourceRef !== 'object') return null;
    const map = sourceIndex.get(sourceRef);
    const entry = map?.get(variantKey);
    if (!entry) return null;
    const idx = lruEntries.indexOf(entry);
    if (idx !== -1 && idx !== lruEntries.length - 1) {
      lruEntries.splice(idx, 1);
      lruEntries.push(entry);
    }
    return entry.canvas;
  }

  function storeCachedCanvas(sourceRef, variantKey, canvas) {
    if (!sourceRef || typeof sourceRef !== 'object' || !canvas) return;
    const pixels = canvas.width * canvas.height;
    if (pixels <= 0 || pixels > MAX_CACHE_PIXELS) return;
    evictIfNeeded(pixels);
    let map = sourceIndex.get(sourceRef);
    if (!map) {
      map = new Map();
      sourceIndex.set(sourceRef, map);
    }
    const existing = map.get(variantKey);
    if (existing) removeEntry(existing);
    const entry = { sourceRef, variantKey, canvas, pixels };
    map.set(variantKey, entry);
    lruEntries.push(entry);
    cachedTotalPixels += pixels;
  }

  function invalidateSource(sourceRef) {
    if (!sourceRef || typeof sourceRef !== 'object') return;
    const map = sourceIndex.get(sourceRef);
    if (!map) return;
    for (const entry of [...map.values()]) removeEntry(entry);
  }

  function clearCache() {
    while (lruEntries.length > 0) removeEntry(lruEntries[0]);
  }

  function releaseScratch() {
    releaseCanvas(cpuScratchCanvas);
    cpuScratchCanvas = null;
    if (glState && glState.canvas) {
      releaseCanvas(glState.canvas);
    }
  }

  function releaseResources() {
    clearCache();
    releaseCanvas(cpuScratchCanvas);
    cpuScratchCanvas = null;
    disposeGlState();
  }

  function resolveSourceSize(source, sourceWidth, sourceHeight) {
    const w = sourceWidth || source.naturalWidth || source.videoWidth || source.displayWidth || source.width || 0;
    const h = sourceHeight || source.naturalHeight || source.videoHeight || source.displayHeight || source.height || 0;
    return [w, h];
  }

  /**
   * Apply the selected film preset to an image or video frame source.
   * Returns `source` untouched when filmPreset is 'off' or strength is 0.
   */
  function applyToSource(source, settings, {
    cache = true,
    cacheKeySource = null,
    applyGrain = true,
    sourceWidth = null,
    sourceHeight = null,
    forceCpu = false,
  } = {}) {
    if (!source || !isActive(settings)) return source;

    const presetId = normalizePresetId(settings.filmPreset);
    const strengthPct = normalizeStrength(settings.filmStrength);
    const strengthNorm = strengthPct / 100;
    const [width, height] = resolveSourceSize(source, sourceWidth, sourceHeight);
    if (!(width > 0 && height > 0)) return source;

    const grainFlag = applyGrain ? 1 : 0;
    const keySource = cacheKeySource || source;
    const variantKey = `${width}x${height}|${presetId}|${strengthPct}|${grainFlag}`;

    if (cache) {
      const cached = getCachedCanvas(keySource, variantKey);
      if (cached) return cached;
    }

    // Try WebGL2 first unless explicitly forced to CPU
    const glCanvas = forceCpu ? null : renderWebGL2(source, width, height, presetId, strengthNorm, applyGrain);

    if (!cache) {
      if (glCanvas) return glCanvas;
      if (!cpuScratchCanvas) cpuScratchCanvas = document.createElement('canvas');
      return renderCpu(source, width, height, presetId, strengthNorm, applyGrain, cpuScratchCanvas) || source;
    }

    let outputCanvas = null;
    if (glCanvas) {
      const pixels = width * height;
      if (pixels <= MAX_CACHE_PIXELS) {
        outputCanvas = document.createElement('canvas');
        outputCanvas.width = width;
        outputCanvas.height = height;
        const ctx = outputCanvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(glCanvas, 0, 0, width, height);
          storeCachedCanvas(keySource, variantKey, outputCanvas);
          return outputCanvas;
        }
        releaseCanvas(outputCanvas);
      }
      // Source exceeds cache budget: return the WebGL2 surface directly without retaining a duplicate.
      return glCanvas;
    }

    const pixels = width * height;
    const useCache = cache && pixels <= MAX_CACHE_PIXELS;
    outputCanvas = useCache
      ? renderCpu(source, width, height, presetId, strengthNorm, applyGrain)
      : renderCpu(source, width, height, presetId, strengthNorm, applyGrain, (cpuScratchCanvas ||= document.createElement('canvas')));
    if (!outputCanvas) return source;
    if (useCache) storeCachedCanvas(keySource, variantKey, outputCanvas);
    return outputCanvas;
  }

  return {
    LUT_SIZE,
    PRESET_IDS,
    PRESETS,
    normalizePresetId,
    normalizeStrength,
    isActive,
    createMonotoneCurve,
    evaluateFilmPixel,
    bakeLut3D,
    sampleLut3D,
    applyToSource,
    invalidateSource,
    clearCache,
    releaseScratch,
    releaseResources,
  };
})();

if (typeof window !== 'undefined') window.FilmLook = FilmLook;
if (typeof module !== 'undefined' && module.exports) module.exports = FilmLook;
