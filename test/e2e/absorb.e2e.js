// תרחישי הקליטה 9a-9h על סביבת-הדמה. הסקריפט האמיתי (dist/) רץ בכרום אמיתי.
// הדמה מדמה את ה-session של האתר (F1-F3): הדף הולך אחרי הלחיצה האחרונה בעץ, לא אחרי הכתובת.
// כל התעודות בדויות. הרצה: npm run test:e2e   (HEADED=1 להצגת הדפדפן)
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openSession, runAbsorb, readMockDb, readUserscript, URLS, SITE, ABSORB_SEL, waitForPanel, waitForRunDone, readResults, readReport, readLog, sleep, evalRetry, fillPasteBox } from './harness.js';

const NO_SESSION = { instituteId: null, studyTypeId: null };
import { ABSORB_STATUS } from '../../src/tools/absorb-report.js';

const T = '\t';
let browser;
let script;

// זורע אחסון-דפדפן (sessionStorage/localStorage) לפני הדף הנבדק: דף הבית ('other', בלי תור) לא מעלה כלום.
async function seedStorage(page, { session = {}, local = {} } = {}) {
  await page.goto(`${SITE}/`);
  await page.evaluate(({ session: s, local: l }) => {
    for (const [k, v] of Object.entries(s)) sessionStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
    for (const [k, v] of Object.entries(l)) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v));
  }, { session, local });
}

function trackNavigations(page) {
  const urls = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) urls.push(f.url()); });
  return urls;
}

const queueTask = (branch, studyType, identity, extra = {}) => Object.assign({ line: 2, branch, studyType, idType: 'tz', identity }, extra);

describe('קליטת תלמידים — סביבת דמה', () => {
  before(async () => { browser = await launch(); script = readUserscript(); });
  after(async () => { if (browser) await browser.close(); });

  async function session(scenario) {
    return openSession(browser, { scenario, script });
  }

  // סקירת ישן-חדש 1.11.2026: תאריך קליטה לא תקין נתפס לפני הריצה (כמו בעזיבה), ותאריך ריק נכתב במודאל במפורש כהיום
  test('תאריך קליטה: לא תקין נעצר לפני הריצה; ריק = היום נכתב במודאל', async () => {
    const { context, page } = await session();
    try {
      await page.goto(URLS.institute(99900));
      await waitForPanel(page);
      await fillPasteBox(page, ABSORB_SEL.input, `00${T}600${T}034567890`);
      await page.fill(ABSORB_SEL.startDate, '31/02/2026');
      await page.click(ABSORB_SEL.start);
      await sleep(400);
      assert.match(await page.textContent(ABSORB_SEL.status), /תאריך הקליטה לא תקין/, 'תאריך שגוי לא נתפס לפני הריצה');
      assert.equal(await page.$eval('#tt-absorb-steps .tt-step-on', (el) => el.textContent.trim()), 'הכנה', 'הריצה התחילה למרות תאריך שגוי');
      await page.fill(ABSORB_SEL.startDate, '');
      const run = await runAbsorb(page, `00${T}600${T}034567890`);
      assert.equal(run.results[0].status, 'נקלט', run.log);
      const d = new Date();
      const today = [String(d.getDate()).padStart(2, '0'), String(d.getMonth() + 1).padStart(2, '0'), d.getFullYear()].join('/');
      assert.match(run.log, new RegExp(`תאריך תחילת לימודים בחלון: "${today}"`), 'תאריך ריק לא נכתב כהיום: ' + run.log);
    } finally { await context.close(); }
  });

  test('9a תלמיד קיים → "כבר קיים" בלי ניסיון קליטה (מדף המוסד)', async () => {
    const { context, page, consoleLines } = await session();
    try {
      const run = await runAbsorb(page, `00${T}600${T}012345678`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results.length, 1, run.log);
      assert.equal(run.results[0].status, 'כבר קיים', run.log);
      const db = await readMockDb(page);
      assert.equal(db.enrolled['10002'].length, 2, 'לא נוספה שורה לגריד');
      assert.ok(!consoleLines.some((l) => l.startsWith('PAGEERROR')), consoleLines.filter((l) => l.startsWith('PAGEERROR')).join('\n'));
    } finally { await context.close(); }
  });

  // #4: מי שעזב וחוזר לאותו סוג לימוד. השורה הישנה (עם תאריך עזיבה) נשארת ברשימה, והיא לא "כבר קיים" ולא אימות.
  const LEFT_ROW = (id, left) => ({ id, idType: '1', first: 'ראובן', last: 'כהן', birth: '01/01/1990', accepted: '01/09/2025', left });
  const inDays = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return [String(d.getDate()).padStart(2, '0'), String(d.getMonth() + 1).padStart(2, '0'), d.getFullYear()].join('/'); };

  test('#4 עזב וחוזר לאותו סוג לימוד → נקלט, עם שורה פעילה חדשה; מי שיש לו גם שורה פעילה → "כבר קיים"', async () => {
    const { context, page } = await session({ enrolled: { 10002: [LEFT_ROW('012345678', '15/06/2026'), LEFT_ROW('023456789', '15/06/2026'), LEFT_ROW('023456789', '')] } });
    try {
      const run = await runAbsorb(page, `00${T}600${T}012345678\n00${T}600${T}023456789`, { startUrl: URLS.institute(99900) });
      assert.deepEqual(run.results.map((r) => r.status), ['נקלט', 'כבר קיים'], run.log);
      assert.match(run.log, /רישום קודם שהסתיים ב-15\/06\/2026/, 'היומן מספר למה ממשיכים לקליטה: ' + run.log);
      const db = await readMockDb(page);
      const of = (id) => db.enrolled['10002'].filter((s) => s.id === id);
      assert.deepEqual(of('012345678').map((s) => s.left || ''), ['15/06/2026', ''], 'נוספה שורה פעילה אחת ליד הישנה');
      assert.equal(of('023456789').length, 2, 'למי שכבר פעיל לא נוספה שורה');
    } finally { await context.close(); }
  });

  test('#4 האתר הודיע "הצלחה" אבל נשארה רק השורה הישנה → לא "נקלט"', async () => {
    const { context, page } = await session({ enrolled: { 10002: [LEFT_ROW('012345678', '15/06/2026')] }, confirmLost: ['012345678'] });
    try {
      const run = await runAbsorb(page, `00${T}600${T}012345678`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results[0].status, 'לא נמצא ברשימה אחרי הקליטה', run.log);
      assert.match(run.results[0].detail, /רק רישום קודם שהסתיים ב-15\/06\/2026/);
      assert.match(run.results[0].action, /שורה בלי תאריך עזיבה/);
    } finally { await context.close(); }
  });

  test('#4 תאריך עזיבה עתידי → "לבדוק ברשימה", בלי לקלוט', async () => {
    const left = inDays(5);
    const { context, page } = await session({ enrolled: { 10002: [LEFT_ROW('012345678', left)] } });
    try {
      const run = await runAbsorb(page, `00${T}600${T}012345678`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results[0].status, 'לבדוק ברשימה', run.log);
      assert.ok(run.results[0].detail.includes(left), run.results[0].detail);
      const db = await readMockDb(page);
      assert.equal(db.enrolled['10002'].length, 1);
      assert.ok(!(db.log || []).some((l) => /confirm 012345678/.test(l)), 'נלחץ "אישור" למרות עזיבה עתידית');
    } finally { await context.close(); }
  });

  test('#4 עזב סוג לימוד אחד וחוזר לסוג אחר → נקלט כמו קודם', async () => {
    const { context, page } = await session({ enrolled: { 10004: [LEFT_ROW('012345678', '15/06/2026')] } });
    try {
      const run = await runAbsorb(page, `00${T}600${T}012345678`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results[0].status, 'נקלט', run.log);
      const db = await readMockDb(page);
      assert.equal(db.enrolled['10002'].length, 1);
      assert.equal(db.enrolled['10004'][0].left, '15/06/2026', 'הרישום הישן לא השתנה');
    } finally { await context.close(); }
  });

  test('9b ת.ז. קצרה → ריפוד → "כבר קיים"', async () => {
    const { context, page } = await session();
    try {
      const run = await runAbsorb(page, `00${T}600${T}12345678`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results[0].status, 'כבר קיים', run.log);
      assert.equal(run.results[0].identity, '012345678');
    } finally { await context.close(); }
  });

  test('9c קליטה אמיתית של תלמיד מוכר → "נקלט" + אימות בגריד', async () => {
    const { context, page } = await session();
    try {
      const run = await runAbsorb(page, `00${T}600${T}034567890`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results[0].status, 'נקלט', run.log);
      const db = await readMockDb(page);
      assert.ok(db.enrolled['10002'].some((s) => s.id === '034567890'), 'התלמיד לא נמצא בגריד של הדמה');
    } finally { await context.close(); }
  });

  test('31.10.2026: אזהרת "רשום כבר במוסד אחר" כש"אשר המשך" בוטל → "נחסם: רשום במוסד אחר", בלי "המשך", התלמיד לא נקלט', async () => {
    const { context, page } = await session();
    try {
      const run = await runAbsorb(page, `00${T}600${T}056789012`, { startUrl: URLS.institute(99900), continueOther: false });
      assert.equal(run.results[0].status, 'נחסם: רשום במוסד אחר', run.log);
      assert.match(run.results[0].action, /סמן "אשר המשך"/, 'מה לעשות: לסמן ולהריץ שוב');
      // סבב רטוב 1.11.2026: לשורה שנחסמה לא הייתה שורת "◀" ביומן (רק "נקלט" נרשם), וזה הטעה בקריאת היומן
      assert.match(run.log, /◀ נחסם: רשום במוסד אחר/, 'היומן לא מסכם את השורה שנחסמה: ' + run.log);
      // הכרעת בעל-המערכת 1.11.2026 (א): משפט-הסיכום מופיע רק בתיבת-המצב; באזור התוצאות נשארות התגיות והטבלה
      assert.match(run.done.status, /הסתיים: 0 מתוך 1 הצליחו\. תלמיד אחד דורש טיפול/, run.done.status);
      assert.doesNotMatch(run.report, /הסתיים|הצליחו/, 'המשפט כפול באזור התוצאות: ' + run.report);
      assert.match(run.report, /דורשים טיפול 1/, 'התגיות נשארות: ' + run.report);
      // הכרעה ט: כפתור "סמן אשר המשך והרץ שוב" מוצג, ומריץ שוב רק את מי שנחסם
      const btn = await page.$('#tt-absorb-continue-rerun:not([hidden])');
      assert.ok(btn, 'כפתור "סמן אשר המשך והרץ שוב" לא מוצג');
      const db = await readMockDb(page);
      assert.ok(!(db.log || []).some((l) => /continue 056789012/.test(l)), `נלחץ "המשך" בלי אישור:\n${(db.log || []).join('\n')}`);
      assert.ok(!(db.enrolled['10002'] || []).some((s) => s.id === '056789012'), 'התלמיד נקלט למרות שלא אושר');
      await page.click('#tt-absorb-continue-rerun');
      await waitForRunDone(page);
      const again = await readResults(page);
      assert.equal(again.length, 1);
      assert.equal(again[0].status, 'נקלט', await readLog(page));
      assert.equal(await page.isChecked('#tt-absorb-continue-other'), true);
    } finally { await context.close(); }
  });

  test('31.10.2026: "אשר המשך" מסומן → "המשך" נלחץ, "הצלחה מעבר תלמיד הצליח", אימות בגריד → "נקלט"', async () => {
    const { context, page } = await session();
    try {
      await page.goto(URLS.institute(99900));
      await waitForPanel(page);
      await page.check('#tt-absorb-continue-other');
      await fillPasteBox(page, ABSORB_SEL.input, `00${T}600${T}056789012`);
      await page.click(ABSORB_SEL.start);
      await waitForRunDone(page);
      const results = await readResults(page);
      const log = await readLog(page);
      assert.equal(results[0].status, 'נקלט', log);
      // סבב רטוב 1.11.2026: היומן ספר גם את שורת-הקלט הריקה שהטבלה מוסיפה ("3 שורות" על 2 תלמידים)
      assert.match(log, /הדבקה[^:\n]*: 1 שורות/, 'היומן סופר רק שורות ממולאות: ' + log);
      assert.match(log, /"אשר המשך" מסומן/, 'היומן מספר שההמשך אושר על-ידי בעל-המערכת');
      assert.match(log, /הצלחה מעבר תלמיד הצליח/, 'הודעת האתר אחרי "המשך" ביומן');
      const db = await readMockDb(page);
      assert.ok((db.log || []).some((l) => /continue 056789012 → transferred/.test(l)), (db.log || []).join('\n'));
      assert.ok((db.enrolled['10002'] || []).some((s) => s.id === '056789012'), 'התלמיד לא נקלט בדמה');
    } finally { await context.close(); }
  });

  // #5: תלמיד שפעיל בסוג לימוד אחר באותו מוסד (700), ונקלט ל-600. "המשך" מסיים לו את הרישום הקודם.
  const SAME = { enrolled: { 10004: [LEFT_ROW('012345678', '')] } };
  const sameState = async (page) => {
    const db = await readMockDb(page);
    const active = (stId) => (db.enrolled[stId] || []).filter((s) => s.id === '012345678' && !s.left).length;
    return { old: active('10004'), now: active('10002'), pressed: (db.log || []).some((l) => /continue 012345678/.test(l)) };
  };

  test('#5 "רשום כבר במוסד זה": כבוי כברירת-מחדל, "אשר המשך" לא מאשר → "נחסם" והרישום הקודם נשאר; הכפתור מאשר ומריץ שוב → "נקלט"', async () => {
    const { context, page } = await session(SAME);
    try {
      const run = await runAbsorb(page, `00${T}600${T}012345678\n00${T}600${T}034567890`, { startUrl: URLS.institute(99900) });
      assert.deepEqual(run.results.map((r) => r.status), ['נחסם: רשום כבר במוסד זה', 'נקלט'], run.log);
      assert.equal(await page.isChecked('#tt-absorb-continue-other'), true, '"אשר המשך" היה מסומן');
      assert.match(run.results[0].action, /הלימודים הקודמים.*יסתיימו/);
      assert.match(run.results[0].action, /סמן "אשר מעבר סוג לימוד"/);
      assert.deepEqual(await sameState(page), { old: 1, now: 0, pressed: false });
      assert.equal(await page.$eval('#tt-absorb-continue-rerun', (b) => b.hidden), true, 'הכפתור של מוסד אחר לא מוצג');
      await page.click('#tt-absorb-same-rerun');
      assert.match(await page.textContent('#tt-absorb-same-rerun'), /לחץ שוב.*יסתיימו/, 'לחיצה ראשונה רק דורכת ואומרת מה יקרה');
      assert.equal((await sameState(page)).pressed, false);
      await page.click('#tt-absorb-same-rerun');
      await waitForRunDone(page);
      const again = await readResults(page);
      assert.deepEqual(again.map((r) => [r.identity, r.status]), [['012345678', 'נקלט']], await readLog(page));
      assert.deepEqual(await sameState(page), { old: 0, now: 1, pressed: true });
      assert.equal(await page.isChecked('#tt-absorb-continue-same'), false, 'האישור תקף לריצה אחת');
    } finally { await context.close(); }
  });

  test('#5 "אשר מעבר סוג לימוד" מסומן → "נקלט" ומה שהאתר ענה ביומן; הוא לא מאשר מעבר ממוסד אחר', async () => {
    const { context, page } = await session(SAME);
    try {
      const run = await runAbsorb(page, `00${T}600${T}012345678\n00${T}600${T}056789012`, { startUrl: URLS.institute(99900), approveSame: true, continueOther: false });
      assert.deepEqual(run.results.map((r) => r.status), ['נקלט', 'נחסם: רשום במוסד אחר'], run.log);
      assert.match(run.log, /\[הודעה\] אחרי המשך: הצלחה מעבר תלמיד הצליח/);
      assert.deepEqual(await sameState(page), { old: 0, now: 1, pressed: true });
    } finally { await context.close(); }
  });

  test('#5 אותו תלמיד פעמיים ברשימה (בוקר ואחה"צ) → האישור לא מסיים את הרישום שהריצה הזו עצמה יצרה', async () => {
    const { context, page } = await session();
    try {
      const run = await runAbsorb(page, `00${T}700${T}034567890\n00${T}720${T}034567890`, { startUrl: URLS.institute(99900), approveSame: true });
      assert.deepEqual(run.results.map((r) => r.status), ['נקלט', 'נחסם: רשום כבר במוסד זה'], run.log);
      assert.match(run.results[1].action, /מופיע ברשימה גם בסוג לימוד 700/);
      const db = await readMockDb(page);
      assert.deepEqual(db.enrolled['10004'].map((s) => s.left || ''), [''], 'הרישום הראשון נשאר פעיל');
    } finally { await context.close(); }
  });

  test('#5 פעיל ב-700 ומופיע ברשימה ב-600 וגם ב-700: בשני הסדרים, עם אישור ובלעדיו, הרישום ב-700 נשמר, והכפתור לא מציע לאשר', async () => {
    for (const [first, second, approveSame] of [['600', '700', true], ['700', '600', true], ['600', '700', false]]) {
      const { context, page } = await session(SAME);
      try {
        const run = await runAbsorb(page, `00${T}${first}${T}012345678\n00${T}${second}${T}012345678`, { startUrl: URLS.institute(99900), approveSame });
        const by = Object.fromEntries(run.results.map((r) => [r.studyType, r]));
        assert.deepEqual([by['600'].status, by['700'].status], ['נחסם: רשום כבר במוסד זה', 'כבר קיים'], run.log);
        assert.match(by['600'].action, /מופיע ברשימה גם בסוג לימוד 700/);
        assert.deepEqual(await sameState(page), { old: 1, now: 0, pressed: false });
        assert.equal(await page.$eval('#tt-absorb-same-rerun', (b) => b.hidden), true, 'הכפתור היה מסיים את הרישום שהרשימה מבקשת');
      } finally { await context.close(); }
    }
  });

  // #5: גם שורה שלא רצה (אדומה, או מוסתרת בסינון) אומרת שהתלמיד מופיע פעמיים. 123456782: ספרת ביקורת תקינה, כדי שהשורה תהיה "מוכנה".
  const TWICE = { enrolled: { 10004: [LEFT_ROW('123456782', '')] } };
  const active700 = async (page) => ((await readMockDb(page)).enrolled['10004'] || []).filter((s) => s.id === '123456782' && !s.left).length;
  for (const [name, rows, filter, clicks, why] of [
    ['אדומה (חסר סוג לימוד), אחרי לחיצה שנייה', [['600'], ['']], null, 2, /בשורה בלי סוג לימוד/],
    ['אדומה ומוסתרת בסינון "מוכנות", בלחיצה אחת', [['600'], ['']], 'ready', 1, /בשורה בלי סוג לימוד/],
    ['תקינה ומוסתרת בסינון "אזהרות"', [['600'], ['700'], ['600']], 'warn', 1, /גם בסוג לימוד 700/],
  ]) {
    test(`#5 השורה השנייה של התלמיד לא רצה: ${name} → האישור לא מסיים את הרישום הקיים`, async () => {
      const { context, page } = await session(TWICE);
      try {
        await page.goto(URLS.institute(99900));
        await waitForPanel(page);
        await page.check('#tt-absorb-continue-same');
        await fillPasteBox(page, ABSORB_SEL.input, rows.map(([st]) => `00${T}${st}${T}123456782`).join('\n'));
        if (filter) await page.click(`button[data-filter="${filter}"]:visible`);
        for (let i = 0; i < clicks; i++) await page.click(ABSORB_SEL.start);
        await waitForRunDone(page);
        const results = await readResults(page);
        assert.deepEqual(results.map((r) => [r.studyType, r.status]), [['600', 'נחסם: רשום כבר במוסד זה']], await readLog(page));
        assert.match(results[0].action, why);
        assert.equal(await active700(page), 1, 'הרישום הקיים נשאר פעיל');
      } finally { await context.close(); }
    });
  }

  test('#5 הרצה חוזרת אחרי "נחסם": ההגנה זוכרת את השורה השנייה, גם אחרי טעינת דף; "רשימה חדשה" עם שורה אחת מאפשרת לאשר', async () => {
    const { context, page } = await session(TWICE);
    try {
      await runAbsorb(page, `00${T}600${T}123456782\n00${T}700${T}123456782`, { startUrl: URLS.institute(99900), approveSame: true });
      for (const reload of [false, true]) {
        await page.click('#tt-absorb-keep-attention');
        if (reload) { await page.reload(); await waitForPanel(page); await page.waitForSelector(`${ABSORB_SEL.start}:visible`); }
        await page.check('#tt-absorb-continue-same');
        await page.click(ABSORB_SEL.start);
        await waitForRunDone(page);
        const [r] = await readResults(page);
        assert.equal(r.status, 'נחסם: רשום כבר במוסד זה', await readLog(page));
        assert.match(r.action, /גם בסוג לימוד 700/, 'ההסבר נשאר גם בהרצה החוזרת');
        assert.match(r.action, /"רשימה חדשה"/);
        assert.equal(await active700(page), 1);
      }
      for (let i = 0; i < 2; i++) await page.click('#tt-absorb-new-run'); // לחיצה שנייה מאשרת
      const run = await runAbsorb(page, `00${T}600${T}123456782`, { approveSame: true });
      assert.deepEqual(run.results.map((r) => r.status), ['נקלט'], run.log);
      assert.equal(await active700(page), 0, 'אחרי החלטה מפורשת המעבר מתבצע');
    } finally { await context.close(); }
  });

  test('#5 תלמיד שהוכנס פעם אחת, וסוג הלימוד שלו תוקן ב"תקן והרץ שוב" → לא נחשב כפול, והאישור עובד', async () => {
    const { context, page } = await session(TWICE);
    try {
      await runAbsorb(page, `00${T}600${T}123456782`, { startUrl: URLS.institute(99900) });
      await page.click('#tt-absorb-keep-attention');
      await page.fill('input[data-k="studyType"]:visible, select[data-k="studyType"]:visible', '720').catch(() => page.selectOption('select[data-k="studyType"]:visible', '720'));
      await page.check('#tt-absorb-continue-same');
      await page.click(ABSORB_SEL.start);
      await waitForRunDone(page);
      assert.deepEqual((await readResults(page)).map((r) => [r.studyType, r.status]), [['720', 'נקלט']], await readLog(page));
    } finally { await context.close(); }
  });

  test('#5 השורה הראשונה של התלמיד נקלטה אך לא אומתה → השנייה לא מסיימת אותה', async () => {
    const { context, page } = await session(SAME);
    try {
      const first = Object.assign(queueTask('00', '700', '012345678'), { status: 'לבדוק ברשימה', detail: '', action: '' });
      await seedStorage(page, { session: { 'talmud.absorb.queue': { queue: [queueTask('00', '700', '012345678'), queueTask('00', '600', '012345678', { line: 3 })], results: [first], curIdx: 1, continueSameInstitute: true, startedAt: new Date().toISOString() } } });
      await page.goto(URLS.institute(99900));
      await waitForRunDone(page);
      assert.equal((await readResults(page))[1].status, 'נחסם: רשום כבר במוסד זה', await readLog(page));
      assert.deepEqual(await sameState(page), { old: 1, now: 0, pressed: false });
    } finally { await context.close(); }
  });

  test('#5 "המשך" נלחץ ואז נטען דף זר → התיבה אומרת זאת, ו"בטל את השאר" מציג תוצאות עם האזהרה', async () => {
    const { context, page } = await session();
    try {
      await seedStorage(page, { session: { 'talmud.absorb.queue': { queue: [queueTask('00', '600', '012345678'), queueTask('00', '600', '034567890', { line: 3 })], results: [], curIdx: 0, continueSameInstitute: true, pendingConfirm: { idx: 0, identity: '012345678', endedPrevious: true }, startedAt: new Date().toISOString() } } });
      await page.goto(URLS.messages());
      await page.waitForSelector('#tt-absorb-stale:not([hidden])', { timeout: 10000 });
      assert.match(await page.textContent('#tt-absorb-stale'), /ייתכן שהלימודים הקודמים של תלמיד אחד כבר הסתיימו/);
      await page.click('#tt-absorb-stale-clear');
      await waitForRunDone(page);
      const res = await readResults(page);
      assert.deepEqual(res.map((r) => r.status), ['נעצר', 'נעצר']);
      assert.match(res[0].action, /ייתכן שהלימודים הקודמים .*כבר הסתיימו/);
      assert.doesNotMatch(res[1].action, /הלימודים הקודמים/);
      assert.equal(await page.evaluate(() => sessionStorage.getItem('talmud.absorb.queue')), null);
    } finally { await context.close(); }
  });

  test('#5 אחרי "המשך" הופיעה אזהרת "מוסד אחר" כש"אשר המשך" כבר מסומן → ההוראה לא אומרת לסמן אותו', async () => {
    const text = 'אזהרה תלמיד זה רשום כבר במוסד אחר. האם אתה בטוח?';
    const { context, page } = await session(Object.assign({ sameTransferLost: ['012345678'], afterSameContinue: { text, buttons: ['continue', 'no'] } }, SAME));
    try {
      const run = await runAbsorb(page, `00${T}600${T}012345678`, { startUrl: URLS.institute(99900), approveSame: true });
      assert.equal(run.results[0].status, 'נחסם: רשום במוסד אחר', run.log);
      assert.doesNotMatch(run.results[0].action, /סמן "אשר המשך"/);
    } finally { await context.close(); }
  });

  test('#5 נוסח לא מוכר (או בלי הודעה) אחרי "המשך" → הרשימה קובעת: שורה פעילה = "נקלט"', async () => {
    for (const msg of [{ text: 'התלמיד הועבר לסוג לימוד 600', buttons: ['continue'] }, null]) {
      const { context, page } = await session(Object.assign({ afterSameContinue: msg }, SAME));
      try {
        const run = await runAbsorb(page, `00${T}600${T}012345678`, { startUrl: URLS.institute(99900), approveSame: true });
        assert.equal(run.results[0].status, 'נקלט', run.log);
        assert.match(run.log, msg ? /אחרי המשך: התלמיד הועבר/ : /אחרי "המשך" לא הופיעה הודעה/);
      } finally { await context.close(); }
    }
  });

  test('#5 אחרי "המשך" אין שורה פעילה בסוג החדש → לא "נקלט", וההוראה מזהירה שהרישום הקודם אולי הסתיים', async () => {
    for (const [msg, status] of [[undefined, /^לא נמצא ברשימה אחרי הקליטה$/], [{ text: 'האם לעדכן גם את תאריך הזכאות?', buttons: ['continue', 'no'] }, /^נחסם: האם לעדכן/]]) {
      const { context, page } = await session(Object.assign({ sameTransferLost: ['012345678'] }, msg ? { afterSameContinue: msg } : {}, SAME));
      try {
        const run = await runAbsorb(page, `00${T}600${T}012345678`, { startUrl: URLS.institute(99900), approveSame: true });
        assert.match(run.results[0].status, status, run.log);
        assert.match(run.results[0].action, /ייתכן שהלימודים הקודמים .*כבר הסתיימו/);
      } finally { await context.close(); }
    }
  });

  test('#6 לחיצה בעץ נענית בדף לא מוכר → "הריצה נקטעה" עם ההסבר; "המשך" → "שגיאה" עם "ייתכן שלשונית אחרת", והאצווה מסתיימת', async () => {
    const { context, page } = await session({ treeHijacked: true });
    try {
      await page.goto(URLS.institute(99900));
      await waitForPanel(page);
      await fillPasteBox(page, ABSORB_SEL.input, `16${T}600${T}034567890`);
      await page.click(ABSORB_SEL.start);
      await page.waitForSelector('#tt-absorb-stale:not([hidden])', { timeout: 15000 });
      assert.match(await page.textContent('#tt-absorb-stale'), /ייתכן שלשונית אחרת של תלמו"ד פעילה באותה כניסה/);
      await page.click('#tt-absorb-stale-go');
      await waitForRunDone(page);
      const [r] = await readResults(page);
      assert.equal(r.status, 'שגיאה', await readLog(page));
      assert.match(r.action, /ייתכן שלשונית אחרת של תלמו"ד פעילה באותה כניסה\. סגור אותה והרץ שוב/);
    } finally { await context.close(); }
  });

  test('9d דרכון + ארץ לסניף אחר (16) מדף מוסד 00 → "נקלט"; העץ מנווט בלי לשנות את הכתובת (F2)', async () => {
    const { context, page } = await session();
    try {
      const urls = trackNavigations(page);
      const run = await runAbsorb(page, `16${T}600${T}AB1234567${T}${T}${T}05/05/1994${T}ארצות הברית`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results[0].status, 'נקלט', run.log);
      assert.ok(!urls.some((u) => /InstituteID=99916/.test(u)), `אסור לנווט לפי כתובת של הסניף; ניווטים: ${urls.join(' | ')}`);
      assert.ok(urls.some((u) => /InstituteID=99900/.test(u)), 'לחיצת העץ טענה מחדש את אותה כתובת (של 00)');
      assert.match(run.log, /לוחצים בעץ-הצד על סניף 16/, 'היומן מתעד ניווט דרך העץ');
      assert.match(run.log, /גריד סוגי-הלימוד: שורה 600/, 'ואז דרך הגריד');
      const db = await readMockDb(page);
      const row = (db.enrolled['99600'] || []).find((s) => s.id === 'AB1234567');
      assert.ok(row, 'הדרכון לא נקלט לסניף 16');
      assert.equal(row.country, '710');
    } finally { await context.close(); }
  });

  test('9e תלמיד חדש עם פרטים → דף תלמיד-חדש → שמירה → "נקלט (תלמיד חדש)"', async () => {
    const { context, page } = await session();
    try {
      const run = await runAbsorb(page, `00${T}600${T}067890123${T}משה${T}כהן${T}10/10/1990`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results[0].status, 'נקלט (תלמיד חדש)', run.log);
      const db = await readMockDb(page);
      const row = db.enrolled['10002'].find((s) => s.id === '067890123');
      assert.ok(row, 'התלמיד החדש לא נקלט');
      assert.equal(row.first, 'משה');
    } finally { await context.close(); }
  });

  test('9f תלמיד חדש בלי פרטים → לא שומר, שורת הוראה, ממשיך לתלמיד הבא', async () => {
    const { context, page } = await session();
    try {
      const run = await runAbsorb(page, `00${T}600${T}078901234\n00${T}600${T}045678901`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results.length, 2, run.log);
      assert.match(run.results[0].status, /^תלמיד חדש/, run.log);
      assert.equal(run.results[1].status, 'נקלט', run.log);
      const db = await readMockDb(page);
      assert.ok(!db.enrolled['10002'].some((s) => s.id === '078901234'), 'תלמיד חדש נשמר בלי פרטים!');
      assert.equal(db.pendingNewStudent, null, 'דף תלמיד-חדש נשאר "פתוח" בשרת');
      assert.match(run.results[0].action, /אם מדובר בדרכון/, 'רמז לדרכון שסומן כת.ז. (מספר שכולו ספרות)');
      // זרימת-התיקון (31.10.2026, סבב 2): "תקן והרץ שוב" → נשארת שורת התלמיד החדש, שורת-הפרטים שלה נפתחת
      await page.click('#tt-absorb-keep-attention');
      const kept = await page.$$eval('#tt-absorb-grid tr.tt-r-main[data-i] input[data-k="identifier"]', (els) => els.map((e) => e.value).filter(Boolean));
      assert.deepEqual(kept, ['078901234'], 'בטבלה צריכה להישאר רק שורת התלמיד החדש');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-sub[data-sub="0"]', (tr) => tr.hidden), false, 'שורת-הפרטים של תלמיד חדש נפתחה');
      assert.ok(await page.$('#tt-absorb-grid tr.tt-sub[data-sub="0"] input[data-k="firstName"]'), 'שדה שם פרטי מוצג');
      assert.match(await page.textContent('#tt-absorb-status'), /ממתין להשלמה/, 'שורת-המצב אומרת מה חסר');
      assert.match(await page.textContent('#tt-absorb-grid tr.tt-rowmsg[data-msg="0"]'), /תלמיד חדש: חסרים פרטים/, '"מה קרה" מתחת לשורה בטבלת-התיקון');
      assert.match(await page.textContent('#tt-absorb-grid tr.tt-rowmsg[data-msg="0"]'), /אם מדובר בדרכון/, '"מה לעשות" מתחת לשורה');
      // 4.0.2: השדות שההודעה מצביעה עליהם ("חסר: שם פרטי, שם משפחה, תאריך לידה") צבועים; השאר לא
      const flagged = () => page.$$eval('#tt-absorb-grid .tt-cell-flag', (els) => els.map((e) => (e.matches('input,select') ? e.dataset.k : e.querySelector('[data-k]').dataset.k)).sort());
      assert.deepEqual(await flagged(), ['birthDate', 'firstName', 'lastName']);
      assert.ok(await page.$('#tt-absorb-grid td.tt-cell-birthDate.tt-cell-flag'), 'התא של תאריך הלידה צבוע');
      assert.ok(await page.$('#tt-absorb-grid tr.tt-sub input[data-k="firstName"].tt-cell-flag'), 'שם פרטי בשורת-הפרטים צבוע');
      assert.equal(await page.$eval('#tt-absorb-zone-out', (el) => el.hidden), true, 'בשלב התיקון טבלת-התוצאות לא מוצגת');
      assert.equal(await page.$eval('#tt-absorb-zone-in-title', (el) => el.textContent.trim()), 'תיקון והרצה חוזרת');
      assert.match(await page.textContent('#tt-absorb-start'), /התחל קליטה חוזרת: תלמיד אחד/);
      assert.equal(await page.$eval('#tt-absorb-restart', (b) => b.hidden), false, '"התחלה מחדש" מוצג בשלב התיקון (הכרעת 2.11)');
      assert.equal(await page.$eval('#tt-absorb-clear', (b) => b.hidden), true, '"נקה" לא מוצג בשלב התיקון');
      // "חזרה לתוצאות" ו"קליטה חדשה" (הכרעת 2.11: מחיקת תוצאות דורשת לחיצה שנייה)
      await page.click('#tt-absorb-back');
      assert.equal(await page.$eval('#tt-absorb-zone-out', (el) => el.hidden), false);
      await page.click('#tt-absorb-new-run');
      assert.equal(await page.textContent('#tt-absorb-new-run'), 'לחץ שוב לרשימה חדשה', 'לחיצה ראשונה רק דורכת (נוסח סבב 5)');
      assert.ok(await page.$('#tt-absorb-results table'), 'התוצאות עדיין מוצגות אחרי לחיצה אחת');
      await page.click('#tt-absorb-new-run');
      assert.equal(await page.$eval('#tt-absorb-zone-in', (el) => el.hidden), false, 'קליטה חדשה חוזרת להכנה');
      assert.equal(await page.$('#tt-absorb-results table'), null, 'התוצאות נוקו');
      assert.equal(await page.$eval('#tt-absorb-start', (b) => b.disabled), true, 'טבלה ריקה: "התחל קליטה" לא פעיל');
    } finally { await context.close(); }
  });

  test('9g סוג לימוד לא קיים בסניף אחר → שגיאה ברורה, בלי לולאה; בסניף של הדף הנוכחי נתפס לפני הריצה (אדום)', async () => {
    const { context, page } = await session();
    try {
      // בסניף 00 הגריד מחולק לעמודים (ממצא ב-8): הרשימה לא נחשבת ידועה, השורה רצה ונכשלת בניווט עם הוראה
      const run = await runAbsorb(page, `00${T}900${T}034567890`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results.length, 1, run.log);
      assert.equal(run.results[0].status, 'שגיאה', run.log);
      assert.match(run.results[0].action, /900/, '"מה לעשות" מתחת לשורה מזכיר את סוג-הלימוד');
    } finally { await context.close(); }
    // סבב 2 (1.11.2026): בדף מוסד שהגריד שלו בעמוד אחד (16) הרשימה ידועה, והשורה אדומה לפני הריצה
    const s2 = await session({ session: { instituteId: '99916', studyTypeId: null } });
    try {
      await s2.page.goto(URLS.institute(99916));
      await waitForPanel(s2.page);
      await fillPasteBox(s2.page, ABSORB_SEL.input, `16${T}900${T}034567890`);
      assert.match(await s2.page.textContent('#tt-absorb-grid tr.tt-rowmsg[data-msg="0"]'), /סוג לימוד לא נמצא בסניף הזה/);
      assert.match(await s2.page.textContent('#tt-absorb-status'), /שורה אחת לא תרוץ/);
    } finally { await s2.context.close(); }
  });

  test('1.11.2026: ריצה שנגמרה אחרי טעינות-דף (תלמיד חדש בסניף אחר) → הטבלה ריקה; "השאר רק שורות שדורשות טיפול" בונה אותה מהתוצאות', async () => {
    const { context, page } = await session();
    try {
      const run = await runAbsorb(page, `16${T}600${T}078901234`, { startUrl: URLS.institute(99900), timeoutMs: 120000 });
      assert.match(run.results[0].status, /^תלמיד חדש/, run.log);
      // אחרי טעינות-דף הטבלה ממילא ריקה (שלב "תוצאות"): "תקן והרץ שוב" בונה אותה מהתוצאות
      await page.click('#tt-absorb-keep-attention');
      const kept = await page.$$eval('#tt-absorb-grid tr.tt-r-main[data-i] input[data-k="identifier"]', (els) => els.map((e) => e.value).filter(Boolean));
      assert.deepEqual(kept, ['078901234'], 'השורה נבנתה מהתוצאות');
      const branch = await page.$eval('#tt-absorb-grid tr.tt-r-main[data-i="0"] [data-k="branch"]', (e) => e.value);
      assert.equal(branch, '16');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-sub[data-sub="0"]', (tr) => tr.hidden), false, 'שורת-הפרטים של תלמיד חדש נפתחה');
    } finally { await context.close(); }
  });

  test('9h אצווה רב-סניפית: 00 → 16 → 05 → 00, כולל תלמיד חדש באמצע', async () => {
    const { context, page } = await session();
    try {
      const input = [
        `00${T}600${T}034567890`,
        `16${T}600${T}045678901`,
        `05${T}600${T}089012345${T}דוד${T}לוי${T}01/01/1985`,
        `00${T}300${T}012345678`,
      ].join('\n');
      const run = await runAbsorb(page, input, { startUrl: URLS.studyType(10002, 99900), timeoutMs: 150000, approveSame: true }); // השורה הרביעית: מעבר סוג לימוד באותו מוסד; האישור שורד טעינות-דף
      assert.equal(run.results.length, 4, run.log);
      assert.deepEqual(run.results.map((r) => r.status), ['נקלט', 'נקלט', 'נקלט (תלמיד חדש)', 'נקלט'], run.log);
    } finally { await context.close(); }
  });
});

// ממצאי ביקורת-הקוד 10.9.2026 (1, 3, 4, 5, 6, 11): תרחישי-דמה שמוכיחים כל תיקון.
describe('קליטת תלמידים: ממצאי הביקורת', () => {
  let browser3, script3;
  before(async () => { browser3 = await launch(); script3 = readUserscript(); });
  after(async () => { if (browser3) await browser3.close(); });

  async function session(scenario) {
    return openSession(browser3, { scenario, script: script3 });
  }

  // מלכודת F1/F3 (30.10.2026): המשתמש עומד על דף סוג-לימוד שהגיע אליו ב-GET ישיר עם InstituteID של סניף 16,
  // אך ה-session הוא של 00/600: פירורי-הלחם אומרים "16", התווית אומרת "00", ה-h1 ריק, והפקדים עובדים על 00/600.
  // שורה בתור ל-16/600: אסור לקלוט במקום. הסקריפט מנווט דרך העץ ל-16 ואז דרך הגריד, ו"נקלט" מגיע ל-16/600.
  test('F1/F3: דף סוג-לימוד ב-GET ישיר של 16 כש-session=00 → לא קולטים במקום; עץ ל-16, גריד, ונקלט ל-16/600', async () => {
    const { context, page } = await session({ session: { instituteId: '99900', studyTypeId: '10002' } });
    try {
      const urls = trackNavigations(page);
      const run = await runAbsorb(page, `16${T}600${T}034567890`, { startUrl: URLS.studyType(99600, 99916) });
      assert.equal(run.results.length, 1, run.log);
      assert.equal(run.results[0].status, 'נקלט', run.log);
      const db = await readMockDb(page);
      assert.ok((db.enrolled['99600'] || []).some((s2) => s2.id === '034567890'), 'התלמיד היה אמור להיקלט לסוג-הלימוד של סניף 16');
      assert.ok(!(db.enrolled['10002'] || []).some((s2) => s2.id === '034567890'), 'נקלט בטעות לסוג-הלימוד של סניף 00 (ה-session)');
      assert.match(run.log, /h1 ריק|לא מזוהה/, 'היומן מתעד שהדף לא זוהה (h1 ריק)');
      assert.match(run.log, /לוחצים בעץ-הצד על סניף 16/, 'הניווט עבר דרך העץ');
      assert.match(run.log, /גריד סוגי-הלימוד: שורה 600/, 'ואז דרך הגריד');
      assert.ok(!/\[חיפוש\][^\n]*\n[^\n]*דף institute/.test(run.log), 'לא חיפשו בדף של סניף 00 לפני הניווט');
      assert.ok(urls.some((u) => /InstitutesDetails\.aspx/.test(u)), `חובה מעבר דרך דף המוסד; ניווטים: ${urls.join(' | ')}`);
      assert.match(page.url(), /StudyTypeDetails\.aspx$/, 'דף סוג-הלימוד דרך הגריד הוא בלי query');
    } finally { await context.close(); }
  });

  test('F1: דף מוסד ב-GET ישיר בלי session (h1 ריק) → הסניף לא מזוהה, ניווט דרך העץ, ונקלט', async () => {
    const { context, page } = await session({ session: NO_SESSION });
    try {
      const urls = trackNavigations(page);
      await page.goto(URLS.institute(99916));
      await waitForPanel(page);
      const h1 = await page.textContent('h1');
      assert.equal(h1.trim(), '', 'בלי session ה-h1 ריק');
      const run = await runAbsorb(page, `00${T}600${T}034567890`);
      assert.equal(run.results[0].status, 'נקלט', run.log);
      assert.match(run.log, /דף institute(?! · סניף)/, 'בטעינה הראשונה אין סניף מזוהה');
      assert.ok(!urls.some((u) => /InstituteID=99900/.test(u)), `לא מנווטים לפי כתובת של הסניף; ניווטים: ${urls.join(' | ')}`);
      const db = await readMockDb(page);
      assert.ok(db.enrolled['10002'].some((s2) => s2.id === '034567890'));
    } finally { await context.close(); }
  });

  test('F3: דף סוג-לימוד 00/600 דרך הגריד (בלי query, התווית 00) → קליטה במקום בלי ניווט', async () => {
    const { context, page } = await session({ session: { instituteId: '99900', studyTypeId: '10002' } });
    try {
      const urls = trackNavigations(page);
      const run = await runAbsorb(page, `00${T}600${T}034567890`, { startUrl: URLS.studyTypeCurrent() });
      assert.equal(run.results[0].status, 'נקלט', run.log);
      assert.match(run.log, /דף studyType · סניף 00 \[label\] · סוג 600/, run.log);
      assert.equal(urls.filter((u) => !/StudyTypeDetails\.aspx$/.test(u)).length, 0, `לא היה צורך בניווט; ניווטים: ${urls.join(' | ')}`);
      assert.ok(!/בעץ-הצד|גריד סוגי-הלימוד/.test(run.log), 'לא נווט');
    } finally { await context.close(); }
  });

  test('ממצא 4: "שמירה" שטוענת מחדש את דף תלמיד-חדש → שמירה אחת בלבד, סטטוס סביר, בלי לולאה', async () => {
    const { context, page } = await session({ afterSave: 'reload' });
    try {
      const run = await runAbsorb(page, `00${T}600${T}067890123${T}משה${T}כהן${T}10/10/1990`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results.length, 1, run.log);
      assert.ok([ABSORB_STATUS.SAVED_UNVERIFIED, ABSORB_STATUS.OK_NEW].includes(run.results[0].status), `סטטוס: ${run.results[0].status}\n${run.log}`);
      const db = await readMockDb(page);
      assert.equal(db.enrolled['10002'].filter((s) => s.id === '067890123').length, 1, 'שמירה כפולה במסד-הדמה');
      assert.ok(!/לולאת ניווט/.test(run.log), 'הגענו לתקרת הנחיתות');
    } finally { await context.close(); }
  });

  // ממצא ב-6: "שמירה" שנשארת באותו מסמך משנה את hidStudentState (-1 → 1); הזרימה מזהה את הדף לפי הכתובת,
  // עוברת לרשימת התלמידים ומאמתת: "נקלט (תלמיד חדש)", לא "נשמר - לאמת ידנית".
  test('ממצא 4 + 12 + ב-6: "שמירה" עם חלונית-הצלחה (נשארים בדף) → שמירה אחת, אימות ברשימה, טקסט החלונית בפירוט', async () => {
    const { context, page } = await session({ afterSave: 'popup' });
    try {
      const run = await runAbsorb(page, `00${T}600${T}067890123${T}משה${T}כהן${T}10/10/1990`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results.length, 1, run.log);
      assert.equal(run.results[0].status, ABSORB_STATUS.OK_NEW, `סטטוס: ${run.results[0].status}\n${run.log}`);
      assert.match(run.results[0].detail, /הפרטים נשמרו/, `הפירוט: "${run.results[0].detail}"`);
      const db = await readMockDb(page);
      assert.equal(db.enrolled['10002'].filter((s) => s.id === '067890123').length, 1, 'שמירה כפולה במסד-הדמה');
    } finally { await context.close(); }
  });

  test('ממצא 4 + ב-6: "שמירה" שנשארת בדף בלי הודעה → שמירה אחת ואימות ברשימה: "נקלט (תלמיד חדש)"', async () => {
    const { context, page } = await session({ afterSave: 'stay' });
    try {
      const run = await runAbsorb(page, `00${T}600${T}067890123${T}משה${T}כהן${T}10/10/1990`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results.length, 1, run.log);
      assert.equal(run.results[0].status, ABSORB_STATUS.OK_NEW, `סטטוס: ${run.results[0].status}\n${run.log}`);
      const db = await readMockDb(page);
      assert.equal(db.enrolled['10002'].filter((s) => s.id === '067890123').length, 1, 'שמירה כפולה במסד-הדמה');
    } finally { await context.close(); }
  });

  // ─── ביקורת שנייה ───────────────────────────────────────────────────────────
  test('ממצא ב-2: פוסטבק מנווט כ-pageRedirect (beginRequest בלי endRequest) ששרת איטי עונה לו אחרי 9 שניות → "נקלט", לא "שגיאה"', async () => {
    const { context, page } = await session({ redirectFiresBeginRequest: true, redirectDelayMs: 9000 });
    try {
      const run = await runAbsorb(page, `00${T}600${T}034567890`, { startUrl: URLS.institute(99900), timeoutMs: 120000 });
      assert.equal(run.results.length, 1, run.log);
      assert.equal(run.results[0].status, 'נקלט', `סטטוס: ${run.results[0].status}\n${run.log}`);
      assert.ok(!/PRM timeout after 8000/.test(run.log), 'תקציב 8 שניות פג לפני שהדף נפרק');
      const db = await readMockDb(page);
      assert.ok(db.enrolled['10002'].some((s) => s.id === '034567890'));
    } finally { await context.close(); }
  });

  test('ממצא ב-3: החיפוש מדווח תוצאה אך עמודת המזהה אינה במקומה → "לאמת ידנית" עם פירוט, בלי "קליטה"', async () => {
    const { context, page } = await session({ gridIdColumnShifted: true });
    try {
      const run = await runAbsorb(page, `00${T}600${T}012345678`, { startUrl: URLS.institute(99900) });
      assert.equal(run.results.length, 1, run.log);
      assert.equal(run.results[0].status, ABSORB_STATUS.VERIFY, `סטטוס: ${run.results[0].status}\n${run.log}`);
      assert.match(run.results[0].detail, /הרשימה הציגה 1 תוצאות אך לא ניתן לקרוא בה מזהים/, run.results[0].detail);
      const db = await readMockDb(page);
      assert.equal(db.enrolled['10002'].length, 2, 'לא נוספה שורה');
      assert.ok(!(db.log || []).some((l) => /confirm /.test(l)), `נלחץ "קליטה"/"אישור" על תלמיד שאולי ברשימה:\n${(db.log || []).join('\n')}`);
    } finally { await context.close(); }
  });

  test('ממצא ב-8: הפייג\'ר של gvStudyType (טבלה מקוננת) אינו נקרא כסוגי-לימוד "1"/"12" ברשימת-הבחירה; ניווט לעמוד 2 (728) עובד', async () => {
    const { context, page } = await session();
    try {
      await page.goto(URLS.institute(99900));
      await waitForPanel(page);
      const options = await evalRetry(page, () => Array.from(document.querySelectorAll('#tt-absorb-dl-studytypes option')).map((o) => o.value));
      assert.ok(options.includes('300') && options.includes('725'), `הקודים מהגריד: ${options.join(',')}`);
      assert.ok(!options.includes('1') && !options.includes('2') && !options.includes('12'), `תאי הפייג'ר נקראו כקודים: ${options.join(',')}`);
      const run = await runAbsorb(page, `00${T}728${T}034567890`);
      // הגריד דפדף לעמוד 2 ו"עריכה" הביאה לדף סוג-הלימוד 728 (10009, "סגור": הקליטה נחסמת, וזה בסדר כאן)
      assert.match(run.log, /דף studyType · סניף 00 \[label\] · סוג 728/, run.log);
      assert.ok(!/לא נמצא בגריד/.test(run.log), run.log);
      const db = await readMockDb(page);
      assert.equal(db.session.studyTypeId, '10009', 'ה-session של הדמה עבר לסוג-הלימוד 728');
    } finally { await context.close(); }
  });

  test('ממצא 5: ריצה בלשונית א\' → "התחל" בלשונית ב\' מסורב עם הודעה, בלי ריצה', async () => {
    const { context, page } = await session();
    try {
      await page.goto(URLS.institute(99900));
      await waitForPanel(page);
      await fillPasteBox(page, ABSORB_SEL.input, [`00${T}600${T}034567890`, `00${T}600${T}045678901`, `00${T}600${T}012345678`].join('\n'));
      await page.click(ABSORB_SEL.start);
      await sleep(800);
      const pageB = await context.newPage();
      await pageB.goto(URLS.institute(99900));
      await waitForPanel(pageB);
      await fillPasteBox(pageB, ABSORB_SEL.input, `00${T}600${T}023456789`);
      await pageB.click(ABSORB_SEL.start);
      await sleep(700);
      const statusB = await pageB.textContent(ABSORB_SEL.status);
      assert.match(statusB, /לשונית אחרת/, `סטטוס בלשונית ב': "${statusB}"`);
      assert.equal((await readResults(pageB)).length, 0, 'לשונית ב\' לא הריצה כלום');
      const { waitForRunDone } = await import('./harness.js');
      await waitForRunDone(page, ABSORB_SEL, 120000);
      const resA = await readResults(page);
      assert.equal(resA.length, 3, await readLog(page));
      await pageB.close();
    } finally { await context.close(); }
  });

  test('ממצא 6: דגל-עצירה + תור שמור בטעינת דף → השארית "נעצר", הטבלה והדוח מוצגים, ושורדים טעינה נוספת', async () => {
    const { context, page } = await session();
    try {
      const done = { line: 2, branch: '00', studyType: '600', idType: 'tz', identity: '012345678', status: 'כבר קיים', detail: '', action: '' };
      await seedStorage(page, { session: {
        'talmud.absorb.queue': { queue: [queueTask('00', '600', '012345678'), queueTask('00', '600', '034567890', { line: 3 })], results: [done], curIdx: 1, startedAt: new Date().toISOString() },
        'talmud.absorb.stop': '1',
      } });
      await page.goto(URLS.institute(99900));
      await waitForPanel(page);
      await sleep(1200);
      let res = await readResults(page);
      assert.deepEqual(res.map((r) => r.status), ['כבר קיים', 'נעצר'], await readLog(page));
      let report = await readReport(page);
      assert.match(report, /לא רצו 1/, 'תגיות-הסיכום מוצגות');
      // טעינה נוספת: התוצאות של הריצה האחרונה עדיין מוצגות
      await page.reload();
      await waitForPanel(page);
      await sleep(800);
      res = await readResults(page);
      assert.deepEqual(res.map((r) => r.status), ['כבר קיים', 'נעצר'], 'תמונת-התוצאות האחרונה מוצגת אחרי טעינה');
      report = await readReport(page);
      assert.match(report, /לא רצו 1/);
      const saved = await page.evaluate(() => sessionStorage.getItem('talmud.absorb.queue'));
      assert.equal(saved, null, 'התור נוקה');
      // סבב רטוב 1.11.2026 (קטן): שלב "תיקון" חזר ל"תוצאות" אחרי טעינת-דף; עכשיו הוא שורד אותה
      await page.click('#tt-absorb-keep-attention');
      const stepText = () => page.$eval('#tt-absorb-steps .tt-step-on', (el) => el.textContent.trim());
      assert.equal(await stepText(), 'תיקון והרצה חוזרת');
      await page.reload();
      await waitForPanel(page);
      await sleep(800);
      assert.equal(await stepText(), 'תיקון והרצה חוזרת', 'שלב התיקון לא שרד טעינת-דף');
      assert.equal(await page.$$eval('#tt-absorb-grid tbody tr.tt-r-main', (rows) => rows.length), 1, 'שורת התיקון לא שוחזרה');
    } finally { await context.close(); }
  });

  test('ממצא 11: תור פתוח + דף ההודעות → אין ניווט אוטומטי; תיבת "יש תור פתוח" עם המשך/נקה', async () => {
    const { context, page } = await session();
    try {
      await seedStorage(page, { session: {
        'talmud.absorb.queue': { queue: [queueTask('00', '600', '034567890'), queueTask('00', '600', '045678901', { line: 3 })], results: [], curIdx: 0, startedAt: new Date().toISOString() },
      } });
      const urls = trackNavigations(page);
      await page.goto(URLS.messages());
      await waitForPanel(page);
      await sleep(3000);
      assert.match(page.url(), /Association\/Default\.aspx/, 'הסקריפט ניווט מדף ההודעות');
      assert.equal(urls.filter((u) => !/Association\/Default\.aspx/.test(u)).length, 0, `ניווטים: ${urls.join(' | ')}`);
      const box = await evalRetry(page, () => { const el = document.querySelector('#tt-absorb-stale'); return el && !el.hidden ? el.innerText : ''; });
      assert.match(box, /הריצה נקטעה/, `התיבה: "${box}"`);
      assert.match(box, /0 מתוך 2/, `התיבה: "${box}"`);
      assert.ok(await page.$('#tt-absorb-stale-go'), 'כפתור המשך');
      assert.ok(await page.$('#tt-absorb-stale-clear'), 'כפתור נקה');
      // 4.0.2: סרגל-השלבים אומר "ריצה (מושהית)", לא "הכנה"
      const stepOn = () => page.$eval('#tt-absorb-steps .tt-step-on', (el) => el.textContent.trim());
      assert.equal(await stepOn(), 'ריצה (מושהית)');
      assert.ok(await page.$('#tt-absorb-steps .tt-step-on.tt-step-paused'), 'השלב מודגש כמושהה');
      // "נקה" מוחק את התור
      await page.click('#tt-absorb-stale-clear');
      const saved = await page.evaluate(() => sessionStorage.getItem('talmud.absorb.queue'));
      assert.equal(saved, null);
      assert.equal(await stepOn(), 'הכנה', 'אחרי הביטול הסרגל חוזר להכנה');
      assert.deepEqual(await page.$$eval('#tt-absorb-steps .tt-step', (els) => els.map((e) => e.textContent.trim())), ['הכנה', 'ריצה', 'תוצאות', 'תיקון והרצה חוזרת'], 'התווית חזרה');
    } finally { await context.close(); }
  });
});

describe('קליטת תלמידים — טבלת ההזנה', () => {
  let browser2, script2;
  before(async () => { browser2 = await launch(); script2 = readUserscript(); });
  after(async () => { if (browser2) await browser2.close(); });

  test('מילוי ידני של שורה בטבלה (בלי הדבקה) → הרצה → "נקלט"; שורה ריקה חדשה נוספת מעצמה', async () => {
    const { context, page } = await openSession(browser2, { script: script2 });
    try {
      await page.goto(URLS.institute(99900));
      await page.waitForSelector('#tt-panel');
      const cell = (i, k) => `#tt-absorb-grid input[data-i="${i}"][data-k="${k}"]`;
      await page.selectOption(`#tt-absorb-grid select[data-i="0"][data-k="branch"]`, '00'); // סניף מרשימת העץ
      await page.fill(cell(0, 'studyType'), '600');
      await page.fill(cell(0, 'identifier'), '034567890');
      await page.waitForSelector('#tt-absorb-grid select[data-i="1"][data-k="branch"]');
      assert.equal(await page.$eval('#tt-absorb-grid select[data-i="0"][data-k="idType"]', (s) => s.value), 'tz');
      const status = await page.textContent('#tt-absorb-status');
      assert.match(status, /תלמיד אחד מוכן/);
      assert.match(await page.textContent('#tt-absorb-start'), /תלמיד אחד/, 'הכפתור אומר כמה ירוצו');
      // תגית-סינון פעילה: הכפתור אומר "(המוצגים)" ורק המוצגים ירוצו (הכרעת סבב 3)
      await page.click('#tt-absorb-tags [data-filter="warn"]');
      assert.match(await page.textContent('#tt-absorb-start'), /\(המוצגים\)/);
      await page.click('#tt-absorb-tags [data-filter="all"]');
      await page.click('#tt-absorb-start');
      const { waitForRunDone, readResults } = await import('./harness.js');
      await waitForRunDone(page);
      const res = await readResults(page);
      assert.equal(res.length, 1);
      assert.equal(res[0].status, 'נקלט');
    } finally { await context.close(); }
  });

  test('דרכון בטבלה פותח תאריך לידה וארץ; ארץ לא מוכרת מסומנת כשגיאה עם הסבר', async () => {
    const { context, page } = await openSession(browser2, { script: script2 });
    try {
      await page.goto(URLS.institute(99900));
      await page.waitForSelector('#tt-panel');
      const cell = (i, k) => `#tt-absorb-grid input[data-i="${i}"][data-k="${k}"]`;
      await page.selectOption('#tt-absorb-grid select[data-i="0"][data-k="branch"]', '16');
      await page.fill(cell(0, 'studyType'), '600');
      await page.fill(cell(0, 'identifier'), 'AB1234567');
      await page.fill(cell(0, 'birthDate'), '05/05/1994');
      await page.fill(cell(0, 'country'), 'אוסטר');
      assert.equal(await page.$eval('#tt-absorb-grid select[data-i="0"][data-k="idType"]', (s) => s.value), 'passport');
      const countryOff = await page.$eval('#tt-absorb-grid tr.tt-r-main[data-i="0"] .tt-cell-country', (td) => td.classList.contains('tt-cell-off'));
      assert.equal(countryOff, false, 'עמודת הארץ פעילה לדרכון');
      const msg = await page.textContent('#tt-absorb-grid tr.tt-rowmsg[data-msg="0"]');
      assert.match(msg, /ארץ לא ברשימה/, 'ההודעה כתובה מתחת לשורה');
      await page.fill(cell(0, 'country'), 'אוסטריה');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-rowmsg[data-msg="0"]', (tr) => tr.hidden), true, 'ההודעה נעלמת כשהארץ ברשימה');
      // דרכון שכולו ספרות: בחירה ידנית של "דרכון" פותחת לידה וארץ כחובה, והשורה אדומה עד שימולאו
      await page.selectOption('#tt-absorb-grid select[data-i="1"][data-k="branch"]', '16');
      await page.fill(cell(1, 'studyType'), '600');
      await page.fill(cell(1, 'identifier'), '777777777');
      await page.selectOption('#tt-absorb-grid select[data-i="1"][data-k="idType"]', 'passport');
      assert.match(await page.textContent('#tt-absorb-grid tr.tt-rowmsg[data-msg="1"]'), /דרכון: חסרים תאריך לידה, ארץ/);
      await page.fill(cell(1, 'birthDate'), '10/11/2003');
      await page.fill(cell(1, 'country'), 'ארה"ב');
      await page.press(cell(1, 'country'), 'Tab'); // change → כינוי הופך לשם מהרשימה
      assert.equal(await page.$eval(cell(1, 'country'), (e) => e.value), 'ארצות הברית');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-rowmsg[data-msg="1"]', (tr) => tr.hidden), true);
      assert.match(await page.textContent('#tt-absorb-status'), /2 תלמידים מוכנים/);
      // מיון בלחיצה על כותרת: לפי "מספר" יורד → 777777777 לפני AB1234567 (מספרים לפני אותיות בסדר עולה, ולכן יורד הפוך)
      await page.click('#tt-absorb-grid th[data-sort="identifier"]');
      const order1 = await page.$$eval('#tt-absorb-grid tr.tt-r-main[data-i] input[data-k="identifier"]', (els) => els.map((e) => e.value).filter(Boolean));
      await page.click('#tt-absorb-grid th[data-sort="identifier"]');
      const order2 = await page.$$eval('#tt-absorb-grid tr.tt-r-main[data-i] input[data-k="identifier"]', (els) => els.map((e) => e.value).filter(Boolean));
      assert.deepEqual(order2, order1.slice().reverse(), 'לחיצה שנייה הופכת את הסדר');
    } finally { await context.close(); }
  });

  test('2.11.2026: "הדבק מאקסל" קורא מהלוח; "התחל" לא פעיל כשאין מי שירוץ; לוח-השנה ממלא את השדה; "נקה" בשתי לחיצות', async () => {
    const { context, page } = await openSession(browser2, { script: script2 });
    try {
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: SITE });
      await page.goto(URLS.institute(99900));
      await page.waitForSelector('#tt-panel');
      const cell = (i, k) => `#tt-absorb-grid input[data-i="${i}"][data-k="${k}"]`;
      const startDisabled = () => page.$eval('#tt-absorb-start', (b) => b.disabled);
      const ids = () => page.$$eval('#tt-absorb-grid tr.tt-r-main[data-i] input[data-k="identifier"]', (els) => els.map((e) => e.value).filter(Boolean));
      assert.equal(await startDisabled(), true, 'טבלה ריקה: "התחל קליטה" לא פעיל (הכרעת 2.11)');
      assert.equal(await page.$eval('#tt-absorb-clear', (b) => b.hidden), true, '"נקה" מוסתר כשאין שורות');
      // "הדבק מאקסל" קורא מהלוח (עד עכשיו כוסה רק בסקריפט-הצילומים)
      await page.evaluate((t) => navigator.clipboard.writeText(t), `00${T}600${T}034567890\n16${T}600${T}AB1234567\n16${T}600${T}CD7654321`);
      await page.click('#tt-absorb-paste-btn');
      await page.waitForSelector(cell(2, 'studyType'));
      assert.deepEqual(await ids(), ['034567890', 'AB1234567', 'CD7654321'], 'הלוח מולא לטבלה');
      assert.equal(await page.$eval('#tt-absorb-pastebox', (b) => b.hidden), true, 'תיבת-ההדבקה נשארת סגורה כשהלוח נקרא');
      assert.match(await page.textContent('#tt-absorb-grid tr.tt-rowmsg[data-msg="1"]'), /דרכון: חסרים תאריך לידה, ארץ/);
      assert.equal(await startDisabled(), false);
      assert.match(await page.textContent('#tt-absorb-start'), /התחל קליטה: תלמיד אחד/);
      // תגית "לא ירוצו": רק אדומות מוצגות → אין מי שירוץ → לא פעיל, בלי מספר
      await page.click('#tt-absorb-tags [data-filter="bad"]');
      assert.equal(await startDisabled(), true, 'תגית שמציגה רק אדומות: "התחל" לא פעיל');
      assert.equal(await page.textContent('#tt-absorb-start'), 'התחל קליטה');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-r-main[data-i="0"]', (tr) => tr.hidden), true, 'השורה הירוקה מוסתרת תחת "לא ירוצו"');
      // ביקורת 2.11: השורה שעורכים לא נעלמת באמצע ההקלדה כשהיא מפסיקה להתאים לתגית
      await page.fill(cell(1, 'country'), 'צרפת');
      await page.fill(cell(1, 'birthDate'), '10/11/2003');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-rowmsg[data-msg="1"]', (tr) => tr.hidden), true, 'השורה תקינה עכשיו');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-r-main[data-i="1"]', (tr) => tr.hidden), false, 'השורה שבפוקוס נשארת גלויה גם כשאינה אדומה');
      assert.match(await page.textContent('#tt-absorb-tags [data-filter="bad"]'), /לא ירוצו 1/);
      await page.click('#tt-absorb-tags [data-filter="bad"]'); // הפוקוס עבר לתגית: עכשיו השורה שתוקנה מוסתרת
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-r-main[data-i="1"]', (tr) => tr.hidden), true);
      // ביקורת 2.11: כשהאדומה האחרונה תוקנה, התגית חוזרת ל"הכל" במקום להשאיר טבלה ריקה
      await page.fill(cell(2, 'country'), 'צרפת');
      await page.$eval('#tt-absorb-grid tr.tt-r-main[data-i="2"] .tt-cell-birthDate .tt-date-native', (n) => { n.value = '2003-11-10'; n.dispatchEvent(new Event('change', { bubbles: true })); });
      assert.equal(await page.$eval(cell(2, 'birthDate'), (e) => e.value), '10/11/2003', 'לוח-השנה מילא את תא תאריך-הלידה');
      assert.ok(await page.$eval('#tt-absorb-tags [data-filter="all"]', (b) => b.classList.contains('tt-tag-active')), 'התגית חזרה ל"הכל"');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-r-main[data-i="0"]', (tr) => tr.hidden), false);
      assert.equal(await startDisabled(), false);
      assert.match(await page.textContent('#tt-absorb-start'), /התחל קליטה: 3 תלמידים$/);
      // לוח-השנה של תאריך הקליטה: הבחירה בלוח של הדפדפן חוזרת לשדה-הטקסט כיום/חודש/שנה
      await page.click('#tt-absorb-zone-in [data-cal="tt-absorb-start-date"]'); // הכפתור לא זורק גם כשאין לוח גלוי
      await page.$eval('#tt-absorb-start-date', (inp) => { const n = inp.parentElement.querySelector('.tt-date-native'); n.value = '2026-09-01'; n.dispatchEvent(new Event('change', { bubbles: true })); });
      assert.equal(await page.$eval('#tt-absorb-start-date', (e) => e.value), '01/09/2026');
      // אפיון סעיף 5: שורת-המצב מתרעננת אחרי מחיקת שורה
      await page.click('#tt-absorb-grid button[data-del="0"]');
      assert.deepEqual(await ids(), ['AB1234567', 'CD7654321']);
      assert.match(await page.textContent('#tt-absorb-status'), /2 תלמידים מוכנים/);
      // ביקורת 2.11: תיבת-ההדבקה לא מוחקת את הטבלה על תו בודד, ולא על הדבקה בלי שורות (כותרת בלבד)
      await fillPasteBox(page, ABSORB_SEL.input, 'x');
      assert.deepEqual(await ids(), ['AB1234567', 'CD7654321'], 'תו בודד בתיבה לא מחק את הטבלה');
      await page.fill(ABSORB_SEL.input, `סניף${T}סוג לימוד${T}ת.ז./דרכון\n`);
      assert.deepEqual(await ids(), ['AB1234567', 'CD7654321'], 'כותרת בלבד לא מחקה את הטבלה');
      assert.match(await page.textContent('#tt-absorb-status'), /לא זוהו שורות/);
      await page.evaluate((s) => { const b = document.querySelector(s); if (b) b.hidden = true; }, '#tt-absorb-pastebox');
      // "נקה": לחיצה ראשונה דורכת ("כן, נקה"), שנייה מרוקנת
      assert.equal(await page.$eval('#tt-absorb-clear', (b) => b.hidden), false);
      await page.click('#tt-absorb-clear');
      assert.equal(await page.textContent('#tt-absorb-clear'), 'לחץ שוב לניקוי הטבלה');
      assert.match(await page.textContent('#tt-absorb-status'), /הטבלה תנוקה בלחיצה נוספת/);
      assert.deepEqual(await ids(), ['AB1234567', 'CD7654321'], 'לחיצה אחת לא מוחקת');
      await page.click('#tt-absorb-clear');
      assert.deepEqual(await ids(), [], 'לחיצה שנייה מרוקנת');
      assert.equal(await startDisabled(), true);
      assert.equal(await page.$eval('#tt-absorb-clear', (b) => b.hidden), true);
      assert.match(await page.textContent('#tt-absorb-status'), /הטבלה נוקתה/);
      // סבב 5 (הכרעה א): תיבת-סימון "תלמיד חדש" פותחת את שורת-הפרטים; ביטול עם פרטים מזהיר ורק ביטול שני מוחק
      await page.selectOption('#tt-absorb-grid select[data-i="0"][data-k="branch"]', '00');
      await page.fill(cell(0, 'studyType'), '600');
      await page.fill(cell(0, 'identifier'), '034567890');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-sub[data-sub="0"]', (tr) => tr.hidden), true, 'שורת-הפרטים סגורה כברירת-מחדל');
      await page.check('#tt-absorb-grid input[data-newcb="0"]');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-sub[data-sub="0"]', (tr) => tr.hidden), false, 'הסימון פותח את שורת-הפרטים');
      await page.fill('#tt-absorb-grid tr.tt-sub[data-sub="0"] input[data-k="firstName"]', 'משה');
      await page.click('#tt-absorb-grid input[data-newcb="0"]');
      assert.match(await page.textContent('#tt-absorb-status'), /בטל את הסימון שוב/, 'ביטול ראשון עם פרטים רק מזהיר');
      assert.equal(await page.$eval('#tt-absorb-grid input[data-newcb="0"]', (c) => c.checked), true, 'התיבה חוזרת למסומנת');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-sub[data-sub="0"] input[data-k="firstName"]', (e) => e.value), 'משה', 'הפרטים נשמרו');
      await page.click('#tt-absorb-grid input[data-newcb="0"]');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-sub[data-sub="0"]', (tr) => tr.hidden), true, 'ביטול שני סוגר');
      assert.equal(await page.$eval('#tt-absorb-grid tr.tt-sub[data-sub="0"] input[data-k="firstName"]', (e) => e.value), '', 'ומוחק את הפרטים');
      // אפיון סעיף 5: לשונית ההודעות בדף מוסד = תיבה עם "עבור לדף ההודעות"; הצד נזכר ב-localStorage
      await page.click('#tt-tab-messages');
      assert.ok(await page.$('#tt-messages-goto:not([hidden])'), 'כפתור "עבור לדף ההודעות" בדף מוסד');
      await page.click('#tt-side');
      const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('tt.ui') || '{}'));
      assert.equal(saved.side, 'right', 'הצד נשמר');
    } finally { await context.close(); }
  });

  test('ביקורת 2.11: דרכון שנחסם "רשום במוסד אחר" → "סמן אשר המשך והרץ שוב" שומר לידה וארץ, והריצה החוזרת יוצאת לדרך → "נקלט"', async () => {
    const warn = 'אזהרה תלמיד זה רשום כבר במוסד אחר. אם לתלמיד קיימים לימודים של בוקר, אחה"צ, שירות אזרחי או יום שלם - הם יסתיימו החל מרגע זה האם אתה בטוח שברצונך להמשיך ולרשום אותו במוסדך ?';
    const { context, page } = await openSession(browser2, { script: script2, scenario: { blocked: { AB1234567: warn } } });
    try {
      const run = await runAbsorb(page, `16${T}600${T}AB1234567${T}${T}${T}05/05/1994${T}צרפת`, { startUrl: URLS.institute(99900), continueOther: false });
      assert.equal(run.results[0].status, 'נחסם: רשום במוסד אחר', run.log);
      await page.click('#tt-absorb-continue-rerun');
      // השורה בשלב התיקון נבנית מהשורה שרצה (עם לידה וארץ), לא מהתוצאה הדלה; לכן אינה אדומה והריצה מתחילה
      // הריצה מתחילה מיד והטבלה מוסתרת בשלב "ריצה", ולכן קוראים את הערכים בלי לחכות לנראות
      const vals = await page.evaluate(() => ['identifier', 'birthDate', 'country'].map((k) => { const e = document.querySelector(`#tt-absorb-grid input[data-i="0"][data-k="${k}"]`); return e ? e.value : null; }));
      assert.deepEqual(vals, ['AB1234567', '05/05/1994', 'צרפת'], 'השורה בתיקון שומרת מספר, תאריך לידה וארץ');
      assert.doesNotMatch(await page.textContent('#tt-absorb-status'), /לא תרוץ/, 'הריצה החוזרת יצאה לדרך ולא נעצרה על שורה אדומה');
      await waitForRunDone(page);
      const again = await readResults(page);
      assert.equal(again[0].status, 'נקלט', await readLog(page));
    } finally { await context.close(); }
  });
});
