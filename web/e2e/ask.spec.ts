import { expectNoSeriousA11y } from './a11y';
import { expect, openEveningForm, riyadhToday, sharedStateTest as test, SYNC_TIMEOUT } from './fixtures';
import { expectNoHorizontalScroll, shot } from './shots';

// The first web consumer of the server AI, against the fake provider of the test server (no
// network, no key). Each test starts from a withdrawn consent so the dialog is always seen, and
// leaves the memory empty and the consent withdrawn for the tests after it. The consent is the
// user's, not a device's: `sharedStateTest` makes the tests of this file (and of review.spec) take
// turns when the suite runs with more than one worker.

const QUESTION = 'ما حالة أهدافي هذا الأسبوع؟';
const FAKE_LINES = ['ملخص تجريبي لليوم.', 'هذا رد ثابت من مزوّد وهمي للاختبار.'];

interface MemoryList {
  items: { kind: string; text: string }[];
}

test('the ask panel: the button, the consent dialog, then the answer of the provider', async ({ paired: page, api }) => {
  await api.send('DELETE', '/v1/ai/consent');
  await api.send('DELETE', '/v1/ai/memory');

  // What the app sends to /v1/ask, with the status it got: the question and the range, never a
  // context or sources. The body is read where the app hands it to fetch (it is a stream by then,
  // which the network log of the browser does not keep).
  //
  // After the reload the in-memory token is gone, and the first request waits on the cookie refresh.
  // On a slow machine /v1/ask goes out before the refresh is done: the server answers 401 and
  // `authedFetch` sends the same request again once the token is there (F-066). That 401 never
  // reaches the consent check or the provider, so it is not an ask: only answers other than 401 count.
  await page.addInitScript(() => {
    const seen: { body: string; status: number }[] = [];
    (window as unknown as { __asks: typeof seen }).__asks = seen;
    const original = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const isAsk = request.method === 'POST' && new URL(request.url).pathname === '/v1/ask';
      const body = isAsk ? await request.clone().text() : '';
      const response = await original(input, init);
      if (isAsk) seen.push({ body, status: response.status });
      return response;
    };
  });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();

  // The «سؤال» button of the header, on the desktop and on the phone (no key opens it, D-171).
  await page.getByRole('banner').getByRole('button', { name: 'سؤال' }).click();
  const panel = page.getByRole('dialog', { name: 'مساعد يومي' });
  await expect(panel).toBeVisible();
  const field = panel.getByLabel('السؤال');
  await expect(field).toBeFocused();
  await expect(panel.getByRole('radio', { name: 'آخر 7 أيام' })).toBeChecked();

  await field.fill(QUESTION);
  await panel.getByRole('button', { name: 'إرسال', exact: true }).click();

  // No consent yet: the dialog names the provider and keeps the personal-text key off.
  const consent = page.getByRole('dialog', { name: /Anthropic/ });
  await expect(consent).toBeVisible();
  await expect(consent.getByRole('checkbox', { name: /رسالتي/ })).not.toBeChecked();
  await expectNoSeriousA11y(page);
  await shot(page, 'ask-consent');
  await consent.getByRole('button', { name: 'موافقة' }).click();

  // The answer of the fake provider, with the cards of the sources and the days.
  await expect(panel.getByText(FAKE_LINES[0] as string)).toBeVisible();
  await expect(panel.getByText(FAKE_LINES[1] as string)).toBeVisible();
  // the sources are folded under «المصادر (n)» (V3-10A): opened, they show their cards and days
  await panel.getByText(/^المصادر \(\d+\)$/).click();
  await expect(panel.getByText(/^من أيام:/).or(panel.getByRole('list', { name: 'مصادر الجواب' })).first()).toBeVisible();
  const asks = await page.evaluate(() => (window as unknown as { __asks: { body: string; status: number }[] }).__asks);
  const answered = asks.filter((ask) => ask.status !== 401);
  // The first try is refused for want of a consent (403); after «موافقة» exactly one request goes
  // out and the provider answers it (200): the provider is asked once.
  expect(answered.map((ask) => ask.status)).toEqual([403, 200]);
  for (const ask of asks) {
    const body = JSON.parse(ask.body) as object;
    expect(body).toEqual({ question: QUESTION, range: '7d' });
    expect(Object.keys(body)).not.toContain('context');
    expect(Object.keys(body)).not.toContain('sources');
  }

  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'ask-answer');

  // Phase A writes nothing (D-171 #4, V3-10A fix round 1): no «حفظ في الذاكرة» under the answer, and the memory stays empty.
  await expect(panel.getByRole('button', { name: 'حفظ في الذاكرة' })).toHaveCount(0);
  expect((await api.get<MemoryList>('/v1/ai/memory')).items).toEqual([]);

  // Escape closes the panel.
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  // V3-10A: opened again, the conversation is still there; «توسيع إلى صفحة كاملة» moves it to /ask, which passes axe too.
  await page.getByRole('banner').getByRole('button', { name: 'سؤال' }).click();
  await expect(panel.getByText(FAKE_LINES[0] as string)).toBeVisible();
  await panel.getByRole('button', { name: 'توسيع إلى صفحة كاملة' }).click();
  await expect(page).toHaveURL(/\/ask$/);
  await expect(page.getByRole('main').getByText(FAKE_LINES[0] as string)).toBeVisible();
  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'ask-page');

  // V3-10A fix round 1 (item 6), measured in the browser (the unit test only proves which rules hold at each width).
  const viewport = page.viewportSize();
  if (viewport && viewport.width >= 900) {
    for (const width of [1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      const card = await page.locator('.ask-main').boundingBox();
      const scroller = await page.getByRole('region', { name: 'نص المحادثة' }).boundingBox();
      const thread = await page.locator('.ask-main .ask-turns').boundingBox();
      const composer = await page.locator('.ask-main .ask-composer').boundingBox();
      if (!card || !scroller || !thread || !composer) throw new Error('the /ask card is not laid out');
      // the card is about as tall as the window and ends inside it; the composer is in view, under the scrolling thread
      expect(card.height).toBeGreaterThan(900 * 0.66);
      expect(card.y + card.height).toBeLessThanOrEqual(900);
      expect(composer.y).toBeGreaterThanOrEqual(scroller.y + scroller.height - 1);
      expect(composer.y + composer.height).toBeLessThanOrEqual(card.y + card.height);
      // the reading width is capped on a wide screen
      expect(thread.width).toBeLessThanOrEqual(760);
      expect(composer.width).toBeLessThanOrEqual(760);
    }
    // the thread scrolls inside the card, and can take the focus to be scrolled by keyboard
    const body = page.getByRole('region', { name: 'نص المحادثة' });
    expect(await body.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');
    // a short window (review round 2): the card never outgrows it and the composer stays in view
    await page.setViewportSize({ width: 900, height: 400 });
    const shortCard = await page.locator('.ask-main').boundingBox();
    const shortComposer = await page.locator('.ask-main .ask-composer').boundingBox();
    if (!shortCard || !shortComposer) throw new Error('the /ask card is not laid out at 900 × 400');
    expect(shortCard.y + shortCard.height).toBeLessThanOrEqual(400);
    expect(shortComposer.y).toBeGreaterThanOrEqual(0);
    expect(shortComposer.y + shortComposer.height).toBeLessThanOrEqual(400);
    await expect(page.getByRole('main').getByLabel('السؤال')).toBeInViewport();
    // review round 3: the compact composer keeps the range and the send button in view, with nothing pushed sideways
    await expect(page.getByRole('main').getByRole('combobox', { name: 'نطاق البيانات' })).toBeInViewport();
    await expect(page.getByRole('main').getByRole('button', { name: 'إرسال' })).toBeInViewport();
    await expectNoHorizontalScroll(page);
    await page.setViewportSize(viewport);
  } else {
    // one column: «محادثة جديدة» is in the card header (the history column's own is hidden)
    await expect(page.getByRole('region', { name: 'المحادثة الحالية' }).getByRole('button', { name: 'محادثة جديدة' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'المحادثات السابقة' }).getByRole('button', { name: 'محادثة جديدة' })).toBeHidden();
  }

  await api.send('DELETE', '/v1/ai/memory');
  await api.send('DELETE', '/v1/ai/consent');
});

// V3-13: on a phone the panel is a sheet over the floating tabs and the round «+». Its surface is solid (V3-00's
// assistant is `var(--surface)`): a glass one let the blue of the tabs grey the bottom of the sheet, and «إعدادات
// الذكاء» fell to 4.14:1 there. axe cannot see through a backdrop filter, so the colours are read here.
test('at 390 the ask sheet is solid over the floating tabs, and «إعدادات الذكاء» keeps 4.5:1 on it', async ({ paired: page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await expect(page.locator('.bar-tabs')).toBeVisible();
  await page.getByRole('banner').getByRole('button', { name: 'سؤال' }).click();
  const panel = page.getByRole('dialog', { name: 'مساعد يومي' });
  await expect(panel).toBeVisible();
  const link = panel.locator('.ask-privacy-link');
  await expect(link).toBeVisible();
  const seen = await panel.evaluate((drawer) => {
    const rgba = (c: string): number[] => (c.match(/[\d.]+/g) ?? []).map(Number);
    const own = getComputedStyle(drawer);
    const before = getComputedStyle(drawer, '::before');
    const linkEl = drawer.querySelector('.ask-privacy-link') as HTMLElement;
    return {
      surface: rgba(own.backgroundColor),
      glass: before.content !== 'none' ? rgba(before.backgroundColor) : [0, 0, 0, 0],
      blur: before.content !== 'none' ? before.backdropFilter : 'none',
      ink: rgba(getComputedStyle(linkEl).color),
    };
  });
  const alpha = (c: number[]): number => (c.length > 3 ? (c[3] as number) : 1);
  expect(alpha(seen.surface), `the sheet's own colour is solid (${seen.surface.join(',')})`).toBe(1);
  expect(alpha(seen.glass), 'no translucent glass layer is drawn on the sheet').toBe(0);
  expect(seen.blur, 'no backdrop blur under the sheet').toBe('none');
  const lum = (c: number[]): number => {
    const [r, g, b] = c.slice(0, 3).map((v) => {
      const s = v / 255;
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [lum(seen.surface), lum(seen.ink)].sort((a, b) => b - a) as [number, number];
  expect((hi + 0.05) / (lo + 0.05), '«إعدادات الذكاء» on the sheet').toBeGreaterThanOrEqual(4.5);
  // the tabs and the «+» are still under the sheet, where the audit saw them through it
  const tabs = await page.locator('.bar-tabs').boundingBox();
  const sheet = await panel.boundingBox();
  expect(tabs && sheet && tabs.y < sheet.y + sheet.height, 'the floating tabs are under the sheet').toBe(true);
});

test('a slow refresh after the reload: the app waits for the token, sends no 401 try, and the provider is still asked once', async ({
  paired: page,
  api,
}) => {
  await api.send('DELETE', '/v1/ai/consent');
  await page.addInitScript(() => {
    const seen: number[] = [];
    (window as unknown as { __statuses: number[] }).__statuses = seen;
    const original = window.fetch.bind(window);
    window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      const response = await original(input, init);
      if (request.method === 'POST' && new URL(request.url).pathname === '/v1/ask') seen.push(response.status);
      return response;
    };
  });
  // The cookie refresh after the reload takes 1.5 s: with no token in memory the app refreshes first
  // and only then sends /v1/ask, so no unauthenticated try reaches the server (R-handover M-1).
  await page.route('**/v1/auth/refresh', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'الرئيسية' })).toBeVisible();
  await page.getByRole('banner').getByRole('button', { name: 'سؤال' }).click();
  const panel = page.getByRole('dialog', { name: 'مساعد يومي' });
  await panel.getByLabel('السؤال').fill(QUESTION);
  await panel.getByRole('button', { name: 'إرسال', exact: true }).click();
  await page.getByRole('dialog', { name: /Anthropic/ }).getByRole('button', { name: 'موافقة' }).click();
  await expect(panel.getByText(FAKE_LINES[0] as string)).toBeVisible();
  const statuses = await page.evaluate(() => (window as unknown as { __statuses: number[] }).__statuses);
  // the one refused for want of a consent, the one the provider answered; no 401 try (M-1)
  expect(statuses).toEqual([403, 200]);
  await api.send('DELETE', '/v1/ai/memory');
  await api.send('DELETE', '/v1/ai/consent');
});

test('closing the day with the consent in place shows the summary of the provider', async ({ paired: page, api }) => {
  await api.send('PUT', '/v1/ai/consent', { provider: 'anthropic', personal_text: false });
  await page.goto('/day/evening');
  await openEveningForm(page);
  await expect(page.getByRole('heading', { name: 'يومية المساء' })).toBeVisible();

  // The day may already hold a summary (the other project closed it): the region then shows that one
  // until this closing replaces it with «جارٍ الحفظ». So the lines are read only after this closing
  // has run its course: the window of «تراجع» (five seconds), the events, then the summary request.
  const eventsSent = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/v1/events' && r.request().method() === 'POST',
    { timeout: SYNC_TIMEOUT },
  );
  const summaryAsked = page.waitForResponse(
    (r) => new URL(r.url()).pathname === '/v1/day/close' && r.request().method() === 'POST',
    { timeout: SYNC_TIMEOUT },
  );
  await page.getByRole('button', { name: 'إغلاق اليوم' }).click();
  expect((await eventsSent).status()).toBe(200);
  // The journal of the day reached the server before the summary was asked for.
  const today = riyadhToday();
  const { entries } = await api.get<{ entries: { part: string }[] }>(`/v1/journal?from=${today}&to=${today}`);
  expect(entries.some((e) => e.part === 'evening')).toBe(true);
  expect((await summaryAsked).status()).toBe(200);

  const summary = page.getByRole('region', { name: 'ملخص اليوم من الذكاء' });
  await expect(summary.getByText(FAKE_LINES[0] as string)).toBeVisible();
  await expect(summary.getByText(FAKE_LINES[1] as string)).toBeVisible();

  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'evening-summary');
  await api.send('DELETE', '/v1/ai/consent');
});

test('taking the closing back within its window sends nothing and asks for no summary', async ({ paired: page, api }) => {
  await api.send('PUT', '/v1/ai/consent', { provider: 'anthropic', personal_text: false });
  const requests: string[] = [];
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === 'POST' && (path === '/v1/day/close' || path === '/v1/events')) requests.push(path);
  });
  // A fake clock instead of a wait: the page's timers (the five-second send, the polling of the
  // queue) are run past the window at once, so a summary that should not be asked for would be.
  await page.clock.install();
  await page.goto('/day/evening');
  await openEveningForm(page);
  await expect(page.getByRole('heading', { name: 'يومية المساء' })).toBeVisible();
  // Different in every run: only this closing could put it on the server.
  const marker = `إنجاز تراجع ${Date.now()}`;
  await page.getByLabel('إنجاز اليوم').fill(marker);
  await page.getByRole('button', { name: 'إغلاق اليوم' }).click();
  // one status line while it waits (R-handover C-4)
  await expect(page.getByText('أُغلق اليوم على الجهاز · لم يُرسل بعد')).toBeVisible();
  await page.getByRole('button', { name: 'تراجع' }).click();
  await expect(page.getByText('أُلغي الحفظ')).toBeVisible();
  // Ten seconds later by the page's clock: nothing went out and no summary was asked for.
  await page.clock.fastForward(10_000);
  await page.waitForLoadState('networkidle');
  expect(requests).toEqual([]);
  const today = riyadhToday();
  const { entries } = await api.get<{ entries: { part: string; answers: { win?: string | null } }[] }>(`/v1/journal?from=${today}&to=${today}`);
  expect(entries.some((e) => e.answers.win === marker)).toBe(false);
  await api.send('DELETE', '/v1/ai/consent');
});

test('the AI settings: consent, style, a lens and the visible memory', async ({ paired: page, api }) => {
  await api.send('DELETE', '/v1/ai/memory');
  await api.send('PUT', '/v1/ai/consent', { provider: 'anthropic', personal_text: false });
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'الإعدادات' })).toBeVisible();

  const ai = page.getByRole('region', { name: 'الذكاء الاصطناعي' });
  await expect(ai.getByRole('button', { name: 'سحب الموافقة' })).toBeVisible();

  // A lens: written, listed, and part of what goes with every request.
  await page.getByLabel('عدسة جديدة').fill('ركّز على الأسبوع لا اليوم');
  await page.getByRole('button', { name: 'إضافة عدسة' }).click();
  const lenses = page.getByRole('list', { name: 'العدسات' });
  await expect(lenses.getByText('ركّز على الأسبوع لا اليوم')).toBeVisible();
  await expect(page.getByRole('region', { name: 'الذاكرة' }).getByText('ما يُرفق بكل طلب')).toBeVisible();

  // The style is saved at once.
  await page.getByRole('radio', { name: 'سطر واحد' }).click();
  await expect(page.getByRole('region', { name: 'أسلوب الرد' }).getByText('تم الحفظ')).toBeVisible();
  await page.getByRole('radio', { name: 'سطران' }).click();
  await expect(page.getByRole('radio', { name: 'سطران' })).toBeChecked();

  await expectNoSeriousA11y(page);
  await expectNoHorizontalScroll(page);
  await shot(page, 'settings-ai');

  // The full reset asks first.
  await page.getByRole('button', { name: 'إعادة ضبط كاملة' }).click();
  await page.getByRole('dialog', { name: 'إعادة ضبط الذاكرة' }).getByRole('button', { name: 'حذف كل البنود' }).click();
  await expect(lenses).toBeHidden();
  expect((await api.get<MemoryList>('/v1/ai/memory')).items).toEqual([]);

  await api.send('DELETE', '/v1/ai/consent');
});
