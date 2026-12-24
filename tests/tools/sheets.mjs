// Pictures of what the round in look.mjs does not open: menu, help, the list of clues, a solo round with
// the stickers and the text field out, a long clue. Needs a server on PORT (production build).
//   PLAYWRIGHT=.../index.mjs OUT=dir PORT=3961 node tests/tools/sheets.mjs <tr|en>
const { chromium } = await import(process.env.PLAYWRIGHT || 'playwright');
const LANG = process.argv[2] || 'en', OUT = process.env.OUT || 'shots', url = `http://127.0.0.1:${process.env.PORT || 3961}/?lang=${LANG}`, sleep = ms => new Promise(r => setTimeout(r, ms));
const DEV = { desk: { viewport: { width: 1280, height: 720 } }, tab: { viewport: { width: 820, height: 1180 }, hasTouch: true }, phone: { viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, land: { viewport: { width: 740, height: 360 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true } };
const b = await chromium.launch(), errors = [];
await Promise.all(Object.entries(DEV).map(async ([k, d]) => {
  const p = await (await b.newContext(d)).newPage(), shot = n => p.screenshot({ path: `${OUT}/s-${LANG}-${n}-${k}.png` }); p.setDefaultTimeout(8000); p.on('pageerror', e => errors.push(`${k}: ${e.message}`));
  const act = async (n, f) => { try { await f(); await sleep(350); await shot(n); } catch (e) { errors.push(`${k} ${n}: ${e.message.split('\n')[0]}`); } };
  await p.goto(url); await sleep(400);
  await act('menu', () => p.click('#menuButton')); await p.click('#closeMenu'); await act('help', () => p.click('#howTo')); await p.click('#gotIt');
  await p.click('#roleGuess'); await p.click('#playNow'); await sleep(2500); await shot('solo');
  await act('stickers', () => p.click('#throwToggle')); await p.click('#throwToggle').catch(() => {});
  await act('typing', async () => { if (await p.locator('#talkToggle').isVisible()) await p.click('#talkToggle'); await p.fill('#sayInput', 'Bence bu kart, çünkü ipucuna en yakın olan'); });
  await act('clues', () => p.click('#sideBlue .score'));
}));
console.log('errors', errors); await b.close();
