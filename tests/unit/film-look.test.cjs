const test = require('node:test');
const assert = require('node:assert/strict');
const FilmLook = require('../../js/film-look.js');

const ACTIVE_PRESETS = ['pro400h', 'superia', 'classic-neg', 'c200'];

test('film preset off and strength 0 are exact identity', () => {
  const samples = [
    [0, 0, 0],
    [1, 1, 1],
    [0.5, 0.5, 0.5],
    [0.85, 0.42, 0.19],
    [0.12, 0.68, 0.91],
    [0.64, 0.25, 0.77],
  ];

  for (const [r, g, b] of samples) {
    assert.deepEqual(FilmLook.evaluateFilmPixel(r, g, b, 'off', 1), [r, g, b]);
    assert.deepEqual(FilmLook.evaluateFilmPixel(r, g, b, 'unknown', 1), [r, g, b]);
    for (const presetId of ACTIVE_PRESETS) {
      assert.deepEqual(FilmLook.evaluateFilmPixel(r, g, b, presetId, 0), [r, g, b]);
    }
  }

  assert.equal(FilmLook.isActive({ filmPreset: 'off', filmStrength: 100 }), false);
  assert.equal(FilmLook.isActive({ filmPreset: 'pro400h', filmStrength: 0 }), false);
  assert.equal(FilmLook.isActive({ filmPreset: 'pro400h', filmStrength: 100 }), true);
});

test('monotone cubic curve interpolation hits every control point and stays monotone', () => {
  for (const presetId of ACTIVE_PRESETS) {
    const { curves } = FilmLook.PRESETS[presetId];
    for (const [channel, points] of Object.entries(curves)) {
      const fn = FilmLook.createMonotoneCurve(points);
      for (const [x, y] of points) {
        const actual = fn(x / 255);
        assert.ok(
          Math.abs(actual - y / 255) < 1e-6,
          `${presetId} ${channel} knot (${x},${y}) expected ${y / 255}, got ${actual}`
        );
      }

      let prev = -Infinity;
      for (let step = 0; step <= 255; step += 1) {
        const val = fn(step / 255);
        assert.ok(val >= prev - 1e-9, `${presetId} ${channel} dropped at ${step}: ${prev} -> ${val}`);
        assert.ok(val >= 0 && val <= 1, `${presetId} ${channel} out of [0,1] at ${step}: ${val}`);
        prev = val;
      }
    }
  }

  // Flat plateau + steep ramp synthetic curve must not overshoot
  const steep = FilmLook.createMonotoneCurve([[0, 0], [64, 0], [128, 220], [192, 220], [255, 255]]);
  let prev = -Infinity;
  for (let i = 0; i <= 512; i += 1) {
    const val = steep(i / 512);
    assert.ok(val >= prev - 1e-9, `synthetic curve non-monotone at ${i}`);
    prev = val;
  }
  assert.equal(steep(64 / 255), 0);
  assert.ok(Math.abs(steep(128 / 255) - 220 / 255) < 1e-6);
  assert.ok(Math.abs(steep(192 / 255) - 220 / 255) < 1e-6);
});

test('neutral gray ramp stays near-neutral without green cast for every preset', () => {
  for (const presetId of ACTIVE_PRESETS) {
    for (let v = 0; v <= 255; v += 8) {
      const n = v / 255;
      const [r, g, b] = FilmLook.evaluateFilmPixel(n, n, n, presetId, 1);
      const greenCast = Math.abs(g - (r + b) / 2);
      assert.ok(
        greenCast < 0.04,
        `${presetId} green cast too large at gray=${v}: |G-(R+B)/2|=${greenCast.toFixed(4)} rgb=(${r.toFixed(3)},${g.toFixed(3)},${b.toFixed(3)})`
      );
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      assert.ok(
        spread < 0.08,
        `${presetId} chroma spread too large at gray=${v}: spread=${spread.toFixed(4)}`
      );
    }
  }
});

test('33^3 LUT baking and trilinear lookup accurately match direct pixel evaluation', () => {
  const testColors = [
    [0.0, 0.0, 0.0],
    [1.0, 1.0, 1.0],
    [0.5, 0.5, 0.5],
    [0.82, 0.48, 0.31],
    [0.18, 0.52, 0.78],
    [0.35, 0.65, 0.28],
  ];

  for (const presetId of ACTIVE_PRESETS) {
    const lut = FilmLook.bakeLut3D(presetId);
    assert.equal(lut.length, FilmLook.LUT_SIZE ** 3 * 4);
    for (const [r, g, b] of testColors) {
      const direct = FilmLook.evaluateFilmPixel(r, g, b, presetId, 1);
      const looked = FilmLook.sampleLut3D(lut, FilmLook.LUT_SIZE, r, g, b);
      for (let ch = 0; ch < 3; ch += 1) {
        assert.ok(
          Math.abs(direct[ch] - looked[ch]) < 0.015,
          `${presetId} LUT mismatch on (${r},${g},${b}) ch=${ch}: direct=${direct[ch]} lut=${looked[ch]}`
        );
      }
    }
  }
});

test('strength blends linearly between original and full preset output', () => {
  const [r, g, b] = [0.72, 0.44, 0.29];
  for (const presetId of ACTIVE_PRESETS) {
    const full = FilmLook.evaluateFilmPixel(r, g, b, presetId, 1);
    const half = FilmLook.evaluateFilmPixel(r, g, b, presetId, 0.5);
    for (let ch = 0; ch < 3; ch += 1) {
      const expected = ([r, g, b][ch] + full[ch]) * 0.5;
      assert.ok(Math.abs(half[ch] - expected) < 1e-6);
    }
  }
});
