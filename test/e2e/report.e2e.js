// דיווח חודשי: תרחישי e2e על סביבת-הדמה. הסקריפט האמיתי (dist/) רץ בכרום אמיתי; הריצה חוצה
// טעינות-דף (ניווט בין סניפים) וממשיכה אחרי כל טעינה. הרצה: npm run build && node --test "test/e2e/report.e2e.js"
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { launch, openSession, readMockDb, readUserscript, URLS, SITE, sleep } from './harness.js';

const SEL = {
  panel: '#tt-panel',
  tab: '#tt-tab-report',
  start: '#tt-report-start',
  stop: '#tt-report-stop',
  status: '#tt-report-status',
  results: '#tt-report-results',
  report: '#tt-report-report',
};
const STATE_KEY = 'talmud.report.state';

let browser;
let script;

// evaluate בסבלנות: טעינת דף באמצע משמידה את ההקשר, ואז מנסים שוב.
async function evalPatient(page, fn, arg, timeoutMs = 10000) {
  const t0 = Date.now();
  let last;
  while (Date.now() - t0 < timeoutMs) {
    try { return await page.evaluate(fn, arg); } catch (e) { last = e; await sleep(150); }
  }
  throw last || new Error('evalPatient: timeout');
}

// ממתין לסיום (שורת-המצב "הסתיים. …"), חוצה ניווטים מלאים. סבב רטוב 1.11.2026: תיבת "מה נשאר" (#tt-report-report)
// מוצגת רק כשיש שגיאות או נעצרים, ולכן הסיום נקבע לפי שורת-המצב ולא לפי התיבה.
async function waitForReportDone(page, timeoutMs = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const st = await page.evaluate((s) => {
        const rep = document.querySelector(s.report);
        const status = document.querySelector(s.status);
        return {
          done: !!status && /^הסתיים/.test(status.textContent),
          reportText: rep && !rep.hidden ? rep.innerText : '',
          reportHidden: !rep || rep.hidden,
          status: status ? status.textContent : '',
        };
      }, SEL);
      if (st.done) return st;
    } catch (e) { /* ניווט באמצע */ }
    await sleep(100);
  }
  throw new Error(`waitForReportDone: timeout after ${timeoutMs}ms`);
}

async function readReportRows(page) {
  return evalPatient(page, (s) => Array.from(document.querySelectorAll(`${s.results} table tbody tr[data-row]`)).map((tr) => {
    const c = Array.from(tr.querySelectorAll('td')).map((td) => td.textContent.trim());
    return { branch: c[0], status: c[1], detail: c[2] };
  }), SEL);
}

async function waitForRows(page, n, timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const count = await page.evaluate((s) => document.querySelectorAll(`${s.results} table tbody tr[data-row]`).length, SEL);
      if (count >= n) return count;
    } catch (e) { /* ניווט באמצע */ }
    await sleep(100);
  }
  throw new Error(`waitForRows(${n}): timeout`);
}

async function readLog(page) {
  return evalPatient(page, () => { const el = document.querySelector('#tt-log'); return el ? el.textContent : ''; });
}

// 4.0.2: ריצה שנקטעה אחרי סניף 00 (נשלח) ונפתח דף ההודעות: התיבה מוצגת, בלי ניווט ובלי שליחה
async function openInterruptedOnMessages(page) {
  await page.goto(`${SITE}/`);
  await page.evaluate((k) => sessionStorage.setItem(k, JSON.stringify({
    running: true, branches: ['00', '05', '16'], curIdx: 1, results: [{ branch: '00', status: 'נשלח', detail: '', action: '' }],
    stop: false, landings: null, pendingSend: null, startedAt: new Date().toISOString(), lastStepAt: Date.now(),
  })), STATE_KEY);
  await page.goto(URLS.messages());
  await page.waitForSelector(SEL.panel, { timeout: 10000 });
  await page.waitForSelector('#tt-report-stale:not([hidden])', { timeout: 5000 });
  await sleep(2500); // דיווח שממשיך לבד היה כבר מנווט
  assert.match(page.url(), /Association\/Default\.aspx/, 'הדיווח ניווט לבד מדף ההודעות');
  const box = await page.$eval('#tt-report-stale', (el) => el.innerText);
  assert.match(box, /הריצה נקטעה/, box);
  assert.match(box, /1 מתוך 3 סניפים/, box);
  assert.match(box, /הדף הזה אינו חלק מהדיווח/, box);
  assert.equal(await page.textContent('#tt-report-stale-go'), 'המשך מהסניף הבא');
  assert.equal(await page.textContent('#tt-report-stale-clear'), 'בטל את השאר');
  assert.equal(await page.$eval('#tt-report-steps .tt-step-on', (el) => el.textContent.trim()), 'ריצה (מושהית)');
  assert.equal(await page.$eval('#tt-report-fit', (el) => el.hidden), true, 'תיבת "עבור לדף המוסדות" מוסתרת כשיש החלטה פתוחה');
  assert.equal(await page.$eval('#tt-report-new-run', (el) => el.hidden), true, '"דיווח חדש" לא מוצג: היה מוחק ריצה שאפשר להמשיך');
  assert.equal(await page.$eval('#tt-report-zone-run', (el) => el.hidden), true, 'לא נראה כריצה פעילה');
  assert.equal((await readMockDb(page)).log.filter((l) => /monthly report sent/.test(l)).length, 0, 'נשלח דיווח בלי "המשך"');
}

// דף מוסד → לשונית "דיווח חודשי" → "התחל"
async function startReport(page, url) {
  await page.goto(url);
  await page.waitForSelector(SEL.panel, { timeout: 10000 });
  await page.click(SEL.tab);
  await page.waitForSelector(`${SEL.start}:not([disabled])`, { timeout: 10000 });
  await page.click(SEL.start);
}

describe('דיווח חודשי: סביבת דמה', () => {
  before(async () => { browser = await launch(); script = readUserscript(); });
  after(async () => { if (browser) await browser.close(); });

  test('1. שלושה סניפים, 16 כבר דווח → 00 נשלח, 05 נשלח, 16 דולג; המסד מסומן; הריצה חוצה טעינות-דף', async () => {
    const { context, page, consoleLines } = await openSession(browser, { scenario: { reported: { '99916': true } }, script });
    try {
      await startReport(page, URLS.institute(99900));
      const done = await waitForReportDone(page);
      const rows = await readReportRows(page);
      const logText = await readLog(page);
      assert.deepEqual(rows.map((r) => [r.branch, r.status]), [['00', 'נשלח'], ['05', 'נשלח'], ['16', 'דולג (כבר דווח)']], logText);
      assert.match(done.status, /הסתיים\. נשלחו 2, דולגו 1, שגיאות 0/);
      // הערת בעל-המערכת 1.11.2026: הסיכום בתיבה הצהובה כפל את שורת-המצב ואת הטבלה; בלי שגיאות ונעצרים אין תיבה
      assert.equal(done.reportHidden, true, 'תיבת "מה נשאר" מוצגת למרות שאין שגיאות או נעצרים: ' + done.reportText);
      // סבב רטוב 1.11.2026: קו-החיבור של השלב האחרון גלש מעבר לסרגל ויצר גלילה אופקית בחלונית
      const steps = await page.$eval('#tt-report-steps', (el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
      assert.ok(steps.scroll <= steps.client + 1, `סרגל-השלבים גולש: scrollWidth ${steps.scroll} > clientWidth ${steps.client}`);

      const db = await readMockDb(page);
      assert.equal(db.reported['99900'], true, 'סניף 00 (99900) לא סומן כדווח');
      assert.equal(db.reported['4200'], true, 'סניף 05 (4200) לא סומן כדווח');
      assert.equal(db.reported['99916'], true, 'סניף 16 (99916) היה אמור להישאר מסומן');
      assert.equal(db.log.filter((l) => /monthly report sent/.test(l)).length, 2, db.log.join('\n'));

      // חצה טעינות-דף: התחלנו ב-99900 וסיימנו בדף של סניף 16 (F2: הכתובת לא משתנה, ה-h1 כן)
      assert.match(page.url(), /InstituteID=99900/);
      assert.match(await page.textContent('h1'), /סניף 16/);
      assert.match(logText, /לוחצים "המשך"/, 'שורת-יומן על לחיצת "המשך" חסרה');
      assert.match(logText, /\[המשך\] סניף 2\/3/, 'ההמשך אחרי טעינת דף לא נרשם ביומן');
      // המצב השמור נוקה בסיום
      assert.equal(await evalPatient(page, (k) => sessionStorage.getItem(k), STATE_KEY), null);
      const errors = consoleLines.filter((l) => l.startsWith('PAGEERROR'));
      assert.equal(errors.length, 0, errors.join('\n'));
      // סבב 5 (ד3): בתוצאות אזור ההכנה מוסתר, "עצור" מוסתר, ו"דיווח חדש" (לחיצה שנייה) חוזר להכנה בלי תוצאות
      assert.equal(await page.$eval('#tt-report-zone-in', (el) => el.hidden), true, 'אזור ההכנה לא מוצג בתוצאות');
      assert.equal(await page.$eval('#tt-report-zone-run', (el) => el.hidden), true, 'שורת-הריצה עם "עצור" מוסתרת אחרי הריצה');
      assert.equal(await page.$eval('#tt-report-new-run', (b) => b.hidden), false);
      await page.click('#tt-report-new-run');
      assert.equal(await page.textContent('#tt-report-new-run'), 'לחץ שוב לדיווח חדש');
      assert.ok(await page.$('#tt-report-results table'), 'לחיצה אחת לא מוחקת');
      await page.click('#tt-report-new-run');
      assert.equal(await page.$eval('#tt-report-zone-in', (el) => el.hidden), false, '"דיווח חדש" חוזר להכנה');
      assert.equal(await page.$eval('#tt-report-zone-out', (el) => el.hidden), true);
      assert.equal(await page.$('#tt-report-results table'), null, 'התוצאות נוקו');
      assert.equal(await page.$eval('#tt-report-start', (b) => b.disabled), false);
    } finally { await context.close(); }
  });

  test('2. עצירה אחרי הסניף הראשון → 00 נשלח, 05 ו-16 "נעצר"; הסיכום מוצג; המסד לא נגע ב-05', async () => {
    const { context, page } = await openSession(browser, { script });
    try {
      await startReport(page, URLS.institute(99900));
      await waitForRows(page, 1);
      // דגל העצירה במצב השמור (כמו שכפתור "עצור" עושה), עמיד גם כשהדף באמצע טעינה
      const flagged = await evalPatient(page, (k) => {
        const st = JSON.parse(sessionStorage.getItem(k) || 'null');
        if (!st) return false;
        st.stop = true;
        sessionStorage.setItem(k, JSON.stringify(st));
        return true;
      }, STATE_KEY);
      assert.equal(flagged, true, 'לא נמצא מצב שמור לסמן בו עצירה');
      try { await page.click(SEL.stop, { timeout: 1500 }); } catch (e) { /* הדף באמצע טעינה: הדגל כבר נשמר */ }

      const done = await waitForReportDone(page);
      const rows = await readReportRows(page);
      const logText = await readLog(page);
      assert.deepEqual(rows.map((r) => [r.branch, r.status]), [['00', 'נשלח'], ['05', 'נעצר'], ['16', 'נעצר']], logText);
      assert.match(done.status, /נשלחו 1, דולגו 0, שגיאות 0, נעצרו 2/);
      assert.match(done.reportText, /מה נשאר לעשות/, 'כשיש נעצרים מוצגת תיבת "מה נשאר": ' + done.reportText);
      assert.doesNotMatch(done.reportText, /סיכום:/, 'שורת "סיכום:" בתיבה כופלת את שורת-המצב');
      assert.match(done.reportText, /סניף 05/);
      assert.match(done.reportText, /סניף 16/);

      const db = await readMockDb(page);
      assert.equal(db.reported['99900'], true);
      assert.notEqual(db.reported['4200'], true, 'סניף 05 נשלח למרות העצירה');
      assert.notEqual(db.reported['99916'], true, 'סניף 16 נשלח למרות העצירה');
      assert.equal(await evalPatient(page, (k) => sessionStorage.getItem(k), STATE_KEY), null);
    } finally { await context.close(); }
  });

  test('3. כל הסניפים כבר דווחו → שלושה "דולג", בלי שליחה', async () => {
    const { context, page } = await openSession(browser, { scenario: { reported: { '99900': true, '4200': true, '99916': true } }, script });
    try {
      await startReport(page, URLS.institute(99900));
      const done = await waitForReportDone(page);
      const rows = await readReportRows(page);
      assert.deepEqual(rows.map((r) => r.status), ['דולג (כבר דווח)', 'דולג (כבר דווח)', 'דולג (כבר דווח)']);
      assert.match(done.status, /נשלחו 0, דולגו 3, שגיאות 0/);
      const db = await readMockDb(page);
      assert.equal(db.log.filter((l) => /monthly report sent/.test(l)).length, 0, 'נשלח דיווח לסניף שכבר דווח');
    } finally { await context.close(); }
  });

  test('4. התחלה מדף של סניף 16 (session=16): הסדר נשאר 00, 05, 16 (ניווט הלוך וחזור) והכל נשלח', async () => {
    const { context, page } = await openSession(browser, { scenario: { session: { instituteId: '99916', studyTypeId: null } }, script });
    try {
      await startReport(page, URLS.institute(99916));
      const done = await waitForReportDone(page, 120000);
      const rows = await readReportRows(page);
      const logText = await readLog(page);
      assert.deepEqual(rows.map((r) => [r.branch, r.status]), [['00', 'נשלח'], ['05', 'נשלח'], ['16', 'נשלח']], logText);
      assert.match(done.status, /נשלחו 3, דולגו 0, שגיאות 0/);
      const db = await readMockDb(page);
      assert.deepEqual([db.reported['99900'], db.reported['4200'], db.reported['99916']], [true, true, true]);
    } finally { await context.close(); }
  });

  // סבב רטוב 1.11.2026: 14 סניפים אמיתיים קיבלו "דולג (כבר דווח)" כשבאתר כתוב "מצב תמיכה במוסד: לא מאושר לדיווח".
  test('5. סניף "לא מאושר לדיווח" (05) → "דולג (לא מאושר לדיווח)" עם הסיבה מהאתר, לא "כבר דווח"; הסיכום מבחין', async () => {
    const { context, page } = await openSession(browser, { scenario: { notApproved: { '4200': true }, reported: { '99916': true } }, script });
    try {
      await startReport(page, URLS.institute(99900));
      const done = await waitForReportDone(page);
      const rows = await readReportRows(page);
      const logText = await readLog(page);
      assert.deepEqual(rows.map((r) => [r.branch, r.status]), [['00', 'נשלח'], ['05', 'דולג (לא מאושר לדיווח)'], ['16', 'דולג (כבר דווח)']], logText);
      assert.match(rows[1].detail, /לא מאושר לדיווח/, rows[1].detail);
      assert.match(done.status, /נשלחו 1, דולגו 2, שגיאות 0.*לא מאושר/);
      assert.match(logText, /סניף 05: .*לא מאושר לדיווח/, logText);
      const db = await readMockDb(page);
      assert.notEqual(db.reported['4200'], true, 'סניף 05 לא היה אמור להישלח');
    } finally { await context.close(); }
  });

  test('6. ריצה שנקטעה + דף ההודעות → תיבת "הריצה נקטעה" בלי ניווט; "המשך מהסניף הבא" עובר לסניף ומשלים', async () => {
    const { context, page, consoleLines } = await openSession(browser, { script });
    try {
      await openInterruptedOnMessages(page);
      await page.click('#tt-report-stale-go');
      const done = await waitForReportDone(page, 120000);
      const rows = await readReportRows(page);
      const logText = await readLog(page);
      assert.deepEqual(rows.map((r) => [r.branch, r.status]), [['00', 'נשלח'], ['05', 'נשלח'], ['16', 'נשלח']], logText);
      assert.match(done.status, /נשלחו 3, דולגו 0, שגיאות 0/);
      const db = await readMockDb(page);
      assert.deepEqual([db.reported['4200'], db.reported['99916']], [true, true]);
      assert.equal(db.log.filter((l) => /monthly report sent/.test(l)).length, 2, 'סניף 00 נשלח לפני הקטיעה: לא שולחים שוב');
      assert.equal(await page.$eval('#tt-report-steps .tt-step-on', (el) => el.textContent.trim()), 'תוצאות');
      assert.deepEqual(await page.$$eval('#tt-report-steps .tt-step', (els) => els.map((e) => e.textContent.trim())), ['הכנה', 'ריצה', 'תוצאות'], 'התווית חזרה');
      assert.equal(await evalPatient(page, (k) => sessionStorage.getItem(k), STATE_KEY), null);
      assert.equal(consoleLines.filter((l) => l.startsWith('PAGEERROR')).length, 0, consoleLines.join('\n'));
    } finally { await context.close(); }
  });

  test('7. ריצה שנקטעה + דף ההודעות → "בטל את השאר": השאר "נעצר", התוצאות מוצגות, ואין שליחה', async () => {
    const { context, page } = await openSession(browser, { script });
    try {
      await openInterruptedOnMessages(page);
      await page.click('#tt-report-stale-clear');
      const done = await waitForReportDone(page, 5000);
      const rows = await readReportRows(page);
      assert.deepEqual(rows.map((r) => [r.branch, r.status]), [['00', 'נשלח'], ['05', 'נעצר'], ['16', 'נעצר']]);
      assert.match(done.status, /נשלחו 1, דולגו 0, שגיאות 0, נעצרו 2/);
      assert.match(done.reportText, /מה נשאר לעשות/);
      assert.match(page.url(), /Association\/Default\.aspx/, 'הביטול לא מנווט');
      assert.equal(await page.$eval('#tt-report-stale', (el) => el.hidden), true);
      assert.equal(await evalPatient(page, (k) => sessionStorage.getItem(k), STATE_KEY), null);
      const db = await readMockDb(page);
      assert.equal(db.log.filter((l) => /monthly report sent/.test(l)).length, 0);
      // "דיווח חדש" חוזר לתיבת-ההתאמה של הדף הזה
      await page.click('#tt-report-new-run');
      await page.click('#tt-report-new-run');
      assert.equal(await page.$eval('#tt-report-fit', (el) => el.hidden), false);
      assert.equal(await page.$eval('#tt-report-zone-out', (el) => el.hidden), true);
    } finally { await context.close(); }
  });

  test('8. (#6) הלחיצה בעץ נענית בדף לא מוכר → "הריצה נקטעה" עם ההסבר; "המשך" → "שגיאה" עם "ייתכן שלשונית אחרת", והריצה מסתיימת', async () => {
    const institutes = { 99900: { branch: '00', name: 'מוסד לדוגמה' }, 99916: { branch: '16', name: 'מוסד לדוגמה' } };
    const { context, page } = await openSession(browser, { script, scenario: { treeHijacked: true, institutes } });
    try {
      await startReport(page, URLS.institute(99900));
      await page.waitForSelector('#tt-report-stale:not([hidden])', { timeout: 30000 });
      assert.match(await page.textContent('#tt-report-stale'), /ייתכן שלשונית אחרת של תלמו"ד פעילה באותה כניסה/);
      await page.click('#tt-report-stale-go');
      const done = await waitForReportDone(page);
      assert.deepEqual((await readReportRows(page)).map((x) => [x.branch, x.status]), [['00', 'נשלח'], ['16', 'שגיאה']], await readLog(page));
      assert.match(done.reportText, /ייתכן שלשונית אחרת של תלמו"ד פעילה באותה כניסה\. סגור אותה והרץ שוב/);
    } finally { await context.close(); }
  });
});
