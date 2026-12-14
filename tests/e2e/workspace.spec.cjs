const { test, expect } = require('@playwright/test');
const { createJpeg } = require('./fixtures.cjs');

for (const viewport of [
  { width: 320, height: 568 },
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 844, height: 390 },
]) {
  test(`workspace remains usable at ${viewport.width}x${viewport.height}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.goto('/');
    await expect(page.locator('#mobileTopBar')).toBeVisible();
    await expect(page.locator('#fileInput')).toBeAttached();
    await expect(page.locator('.preview-empty-cta')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);
    if (viewport.width === 375 && viewport.height === 667) {
      const emptyScroll = await page.locator('#dropZone').evaluate(el => ({
        scrollHeight: el.scrollHeight,
        clientHeight: el.clientHeight,
      }));
      expect(emptyScroll.scrollHeight).toBeLessThanOrEqual(emptyScroll.clientHeight);
    }

    await page.locator('#fileInput').setInputFiles({ name: 'workspace.jpg', mimeType: 'image/jpeg', buffer: createJpeg() });
    await expect(page.locator('#livePreviewCanvas')).toBeVisible();
    await expect(page.locator('#mobileToolStrip')).toBeVisible();
    await expect(page.locator('#sectionFilm')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width);

    // Switching tool tabs keeps the live preview visible
    await page.locator('#toolBtnFrame').click();
    await expect(page.locator('#sectionFrame')).toBeVisible();
    await expect(page.locator('#bg-color')).toBeChecked();
    await expect(page.locator('#livePreviewCanvas')).toBeVisible();

    // One-tap download from the mobile top bar
    const download = page.waitForEvent('download');
    await page.locator('#mobileDownloadBtn').click();
    expect((await download).suggestedFilename()).toMatch(/workspace_frame\.jpe?g$/i);

    // One-tap Photos sheet access
    await page.locator('#mobilePhotosBtn').click();
    await expect(page.locator('#photosPanel')).toBeVisible();
    await expect(page.locator('#preview-1')).toBeVisible();
    await page.locator('#mobilePhotosCloseBtn').click();
    await expect(page.locator('#photosPanel')).toBeHidden();
  });
}

test('short landscape keeps an accessible heading without experimental branding', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'InstaFrame', level: 1 })).toHaveCount(1);
  await expect(page.locator('body')).not.toContainText('EXPERIMENTAL');
  await expect(page).toHaveTitle('InstaFrame by lingmulongtai');
});

test('mouse-wheel steps animate in the sidebar while precise and nested scrolling stays native', async ({ page }) => {
  await page.goto('/');
  const panel = page.locator('#sidebarScroll');
  const result = await panel.evaluate(async element => {
    element.scrollTop = 0;
    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 });
    element.dispatchEvent(wheel);
    const start = element.scrollTop;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return { prevented: wheel.defaultPrevented, start, moving: element.scrollTop };
  });
  expect(result.prevented).toBe(true);
  expect(result.start).toBe(0);
  expect(result.moving).toBeGreaterThan(0);
  expect(result.moving).toBeLessThan(120);
  await expect.poll(() => panel.evaluate(element => element.scrollTop)).toBe(120);
  const native = await panel.evaluate(element => {
    const precise = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 8.5 });
    element.dispatchEvent(precise);
    const nested = document.createElement('div');
    nested.style.cssText = 'height: 40px; overflow-y: auto';
    const content = document.createElement('div');
    content.style.height = '200px';
    nested.append(content);
    element.append(nested);
    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 });
    nested.dispatchEvent(wheel);
    nested.remove();
    return { precisePrevented: precise.defaultPrevented, nestedPrevented: wheel.defaultPrevented };
  });
  expect(native).toEqual({ precisePrevented: false, nestedPrevented: false });
});

test('reduced motion leaves mouse wheel scrolling to the browser', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  const panel = page.locator('#sidebarScroll');
  const prevented = await panel.evaluate(element => {
    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 });
    element.dispatchEvent(wheel);
    return wheel.defaultPrevented;
  });
  expect(prevented).toBe(false);
});


test('desktop wheel scrolls the sidebar in both directions', async ({ page }) => {
  await page.goto('/');
  const panel = page.locator('#sidebarScroll');
  await panel.hover({ position: { x: 8, y: 30 } });
  await page.mouse.wheel(0, 120);
  await page.mouse.wheel(0, 120);
  await expect.poll(() => panel.evaluate(element => element.scrollTop)).toBe(240);
  await page.mouse.wheel(0, -120);
  await expect.poll(() => panel.evaluate(element => element.scrollTop)).toBe(120);
});

test('reversing the wheel stops the previous direction immediately', async ({ page }) => {
  await page.goto('/');
  const panel = page.locator('#sidebarScroll');
  await panel.evaluate(element => {
    element.scrollTop = 300;
    element.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 300 }));
    element.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -100 }));
  });
  await expect.poll(() => panel.evaluate(element => element.scrollTop)).toBe(200);
});

test('closed font picker does no positioning work during sidebar scrolling', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    const original = document.getElementById.bind(document);
    window.fontPickerLookups = 0;
    document.getElementById = id => {
      if (id === 'fontFamily' || id === 'fontFamilyList') window.fontPickerLookups += 1;
      return original(id);
    };
  });
  const countScrollLookups = () => page.evaluate(() => {
    window.fontPickerLookups = 0;
    document.querySelector('#sidebarScroll').dispatchEvent(new Event('scroll'));
    return window.fontPickerLookups;
  });
  expect(await countScrollLookups()).toBe(0);
  const picker = page.locator('#fontFamily');
  await picker.click();
  await expect(picker).toHaveAttribute('aria-expanded', 'true');
  expect(await countScrollLookups()).toBeGreaterThan(0);
  await picker.press('Escape');
  await expect(picker).toHaveAttribute('aria-expanded', 'false');
  expect(await countScrollLookups()).toBe(0);
});

test('mobile touch scroll retains native movement and horizontal slider control', async ({ browser, browserName }) => {
  test.skip(browserName !== 'chromium', 'CDP touch input is available in Chromium');
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  try {
    await page.goto('/');
    await page.locator('#fileInput').setInputFiles({ name: 'touch-slider.jpg', mimeType: 'image/jpeg', buffer: createJpeg() });
    await expect(page.locator('#livePreviewCanvas')).toBeVisible();
    await page.locator('#toolBtnFrame').click();
    await expect(page.locator('#sidebarScroll')).toBeVisible();
    const cdp = await context.newCDPSession(page);
    const swipe = async (x, y, dx, dy) => {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let step = 1; step <= 10; step += 1) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * step / 10, y: y + dy * step / 10 }] });
        await page.waitForTimeout(16);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const panel = page.locator('#sidebarScroll');
    const bounds = await panel.boundingBox();
    await swipe(bounds.x + 20, bounds.y + bounds.height * 0.7, 0, -180);
    await expect.poll(() => panel.evaluate(element => element.scrollTop)).toBeGreaterThan(40);
    await panel.evaluate(element => { element.scrollTop = 0; });
    const slider = page.locator('#thicknessRange');
    const before = await slider.inputValue();
    const box = await slider.boundingBox();
    await swipe(box.x + box.width * 0.5, box.y + box.height / 2, 70, 0);
    await expect.poll(() => slider.inputValue()).not.toBe(before);
    // Preview stayed visible throughout the edit
    await expect(page.locator('#livePreviewCanvas')).toBeVisible();
  } finally {
    await context.close();
  }
});

test('mobile live preview stays visible and updates while dragging tool sliders', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.locator('#fileInput').setInputFiles({ name: 'live-mobile.jpg', mimeType: 'image/jpeg', buffer: createJpeg() });
  const canvas = page.locator('#livePreviewCanvas');
  await expect(canvas).toBeVisible();

  // Select a film preset via 1-tap mobile chip and adjust strength
  await page.locator('#filmPresetChips .film-preset-chip[data-preset="classic-neg"]').click();
  await expect(page.locator('#filmStrengthRow')).toBeVisible();
  const canvasBoxFilm = await canvas.boundingBox();
  const dockBoxFilm = await page.locator('#sidebarScroll').boundingBox();
  expect(canvasBoxFilm.height).toBeGreaterThan(100);
  expect(canvasBoxFilm.y + canvasBoxFilm.height).toBeLessThanOrEqual(dockBoxFilm.y);

  const sampleCanvas = () => canvas.evaluate(el => el.toDataURL('image/png'));
  const atFullStrength = await sampleCanvas();

  await page.locator('#filmStrengthRange').evaluate(el => {
    el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    el.value = '20';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  });
  await expect.poll(sampleCanvas).not.toBe(atFullStrength);
  await expect(canvas).toBeVisible();

  // Switch to Frame tool and verify thickness slider updates the visible preview live
  await page.locator('#toolBtnFrame').click();
  await expect(page.locator('#sectionFrame')).toBeVisible();
  const beforeThickness = await sampleCanvas();
  await page.locator('#thicknessRange').evaluate(el => {
    el.value = '1.8';
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect.poll(sampleCanvas).not.toBe(beforeThickness);
  await expect(canvas).toBeVisible();
});
