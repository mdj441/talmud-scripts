import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ABSORB_STATUS, ABSORB_TSV_HEADER, ABSORB_CSV_HEADER, ABSORB_TEMPLATE_HEADER,
  analyzeGrid, absorbDepartColumn, isAbsorbSuccess, absorbStatusKey, absorbRowsNeedingAttention,
  buildResultsTsv, buildResultsCsvRows, buildRemainingReport, summarizeAbsorbResults,
  absorbParsePostbackFromHref, absorbParseCount, absorbQueueIsStale, makeAbsorbResult,
  absorbShouldRecord, absorbPrecheckDecision, absorbBranchSourceTrusted, absorbNavTimeoutIsNavigation,
  absorbTodayDMY, absorbIsValidDate, absorbResolveStartDate, absorbQueueLastActivity,
} from '../src/tools/absorb-report.js';
import { maskId, maskIdsInText, log, getLogText, clearLog } from '../src/core/log.js';
import { toCsv } from '../src/core/csv.js';

// כל הת.ז. כאן בדויות בעליל (999999998 / 111111118 / 1111118): מספרי דוגמה, לא של אדם אמיתי.

// ─── smoke: import ב-Node בלי DOM ────────────────────────────────────────────
test('smoke: absorb-report.js נטען ב-Node והיצוא הטהור הוא פונקציות', () => {
  for (const fn of [analyzeGrid, isAbsorbSuccess, absorbStatusKey,
    buildResultsTsv, buildRemainingReport, summarizeAbsorbResults]) {
    assert.equal(typeof fn, 'function');
  }
  assert.equal(typeof ABSORB_STATUS, 'object');
  assert.ok(Array.isArray(ABSORB_TSV_HEADER));
  assert.ok(Array.isArray(ABSORB_TEMPLATE_HEADER));
});

test('smoke: main.js (נקודת הכניסה המאוחדת) נטען ב-Node בלי לגעת ב-DOM', async () => {
  const mod = await import('../src/main.js');
  assert.equal(typeof mod.initTalmudTools, 'function');
});

test('תבנית האקסל = כותרות Task 4', () => {
  assert.deepEqual(ABSORB_TEMPLATE_HEADER,
    ['סניף', 'סוג לימוד', 'ת.ז./דרכון', 'שם פרטי', 'שם משפחה', 'תאריך לידה', 'ארץ', 'מגדר', 'מצב משפחתי']);
});

// ─── analyzeGrid (טהורה: שורות-תאים פנימה, {found, matchType} החוצה) ─────────
const GRID_TWO = [
  ['', '1', 'תעודת זהות', '001111118', 'משה', 'כהן', '01/01/1990'],
  ['', '2', 'תעודת זהות', '999999998', 'יוסי', 'לוי', '02/02/1991'],
];

test('analyzeGrid: התאמה מדויקת עם ת.ז. מרופדת', () => {
  assert.deepEqual(analyzeGrid(GRID_TWO, '001111118'), { found: true, matchType: 'exact' });
});

test('analyzeGrid: ת.ז. לא-מרופדת בקלט מול מרופדת בגריד = התאמה מדויקת', () => {
  assert.deepEqual(analyzeGrid(GRID_TWO, '1111118'), { found: true, matchType: 'exact' });
});

test('analyzeGrid: אין התאמה (2 שורות, אף אחת לא תואמת)', () => {
  assert.deepEqual(analyzeGrid(GRID_TWO, '111111118'), { found: false, matchType: null });
});

// ממצא 10: "התאמה לפי שורה יחידה" מותרת רק כשהתא מכיל את ספרות המזהה (אחרי נרמול), למשל
// תא עם תוספת ("ID 999999998"). שורה יחידה עם מזהה *אחר* אינה הצלחה: {found:false, singleOther}.
test('analyzeGrid (ממצא 10): fallback לשורה יחידה רק כשהתא מכיל את ספרות המזהה', () => {
  const rows = [['', '1', 'תעודת זהות', 'ID 999999998', 'משה', 'כהן']];
  assert.deepEqual(analyzeGrid(rows, '999999998', 1), { found: true, matchType: 'single-row-fallback' });
  assert.deepEqual(analyzeGrid(rows, '999999998'), { found: true, matchType: 'single-row-fallback' });
});

test('analyzeGrid (ממצא 10): שורה יחידה עם מזהה אחר → לא נמצא, עם המזהה שבתא ב-singleOther', () => {
  const rows = [['', '1', 'תעודת זהות', '000000123', 'משה', 'כהן']];
  assert.deepEqual(analyzeGrid(rows, '999999998', 1), { found: false, matchType: null, singleOther: '000000123' });
  assert.deepEqual(analyzeGrid(rows, '999999998', null), { found: false, matchType: null, singleOther: '000000123' });
  assert.deepEqual(analyzeGrid(rows, '999999998'), { found: false, matchType: null, singleOther: '000000123' });
  // עם count=2+ אין fallback וגם אין singleOther (הגריד לא תואם את התווית)
  assert.deepEqual(analyzeGrid(rows, '999999998', 2), { found: false, matchType: null });
});

test('ABSORB_STATUS.VERIFY (ממצא 10): "לבדוק ברשימה" קיים ואינו הצלחה', () => {
  assert.equal(ABSORB_STATUS.VERIFY, 'לבדוק ברשימה');
  assert.equal(isAbsorbSuccess(ABSORB_STATUS.VERIFY), false);
});

test('absorbBranchSourceTrusted (F3): רק התווית lblInstituteBranchNumber (label) מספיקה לקליטה במקום', () => {
  assert.equal(absorbBranchSourceTrusted('label'), true);
  assert.equal(absorbBranchSourceTrusted('breadcrumb'), false, 'פירורי-הלחם מטעים (סניף מהכתובת)');
  assert.equal(absorbBranchSourceTrusted('h1'), false, 'בדף סוג-לימוד ה-h1 הוא הקוד, לא הסניף');
  assert.equal(absorbBranchSourceTrusted('institute'), false);
  assert.equal(absorbBranchSourceTrusted('map'), false);
  assert.equal(absorbBranchSourceTrusted('intent'), false);
  assert.equal(absorbBranchSourceTrusted(null), false);
});

test('analyzeGrid: גריד ריק = לא נמצא', () => {
  assert.deepEqual(analyzeGrid([], '999999998'), { found: false, matchType: null });
  assert.deepEqual(analyzeGrid(null, '999999998'), { found: false, matchType: null });
});

test('analyzeGrid: דרכון לא מרופד ולא רגיש לרישיות', () => {
  const rows = [
    ['', '1', 'דרכון', 'AB1234567', 'משה', 'כהן'],
    ['', '2', 'דרכון', 'CD7654321', 'יוסי', 'לוי'],
  ];
  assert.deepEqual(analyzeGrid(rows, 'ab1234567'), { found: true, matchType: 'exact' });
  // דרכון קצר יותר לא "מרופד" ולכן לא תואם (2 שורות → אין fallback)
  assert.deepEqual(analyzeGrid(rows, 'AB12345'), { found: false, matchType: null });
});

test('analyzeGrid: שורת-כותרת לא נספרת כשורת-נתונים', () => {
  const rows = [
    ['', 'סדר קליטה', 'סוג מזהה', 'ת.ז. / דרכון', 'שם', 'שם משפחה'],
    ['', '1', 'תעודת זהות', 'ID 999999998', 'משה', 'כהן'],
  ];
  assert.deepEqual(analyzeGrid(rows, '999999998'), { found: true, matchType: 'single-row-fallback' });
});

// ─── תאריך עזיבה (#4): מי שעזב וחוזר לאותו סוג לימוד אינו "כבר קיים" ───────────
// 11 עמודות כמו באתר: מזהה באינדקס 3, תאריך עזיבה באינדקס 9. "היום" מוזרק (asOf) כדי שהבדיקה לא תלויה ביום ההרצה.
const ROW11 = (id, left) => ['', '1', 'תעודת זהות', id, 'משה', 'כהן', '01/01/1990', '600', '01/09/2025', left, ''];
const ASOF = { asOf: '10/11/2026' };

test('analyzeGrid (#4): רק שורה עם תאריך עזיבה שעבר → לא "קיים", ended עם התאריך', () => {
  const r = analyzeGrid([ROW11('999999998', '01/11/2026')], '999999998', 1, ASOF);
  assert.deepEqual(r, { found: false, matchType: null, ended: true, departDate: '01/11/2026' });
});

test('analyzeGrid (#4): שורה שעזבה ולידה שורה פעילה → "קיים", בכל סדר', () => {
  const ended = ROW11('999999998', '01/11/2026');
  const active = ROW11('999999998', '');
  for (const rows of [[ended, active], [active, ended]]) {
    assert.deepEqual(analyzeGrid(rows, '999999998', 2, ASOF), { found: true, matchType: 'exact' });
  }
});

test('analyzeGrid (#4): כמה רישומים שהסתיימו → ended עם התאריך המאוחר', () => {
  const rows = [ROW11('999999998', '15/06/2026'), ROW11('999999998', '01/09/2026'), ROW11('999999998', '30/12/2025')];
  assert.deepEqual(analyzeGrid(rows, '999999998', 3, ASOF), { found: false, matchType: null, ended: true, departDate: '01/09/2026' });
});

test('analyzeGrid (#4): עזיבה מהיום = הסתיים; עזיבה עתידית = leaving (עדיין רשום), גם ליד רישום ישן שהסתיים', () => {
  assert.equal(analyzeGrid([ROW11('999999998', '10/11/2026')], '999999998', 1, ASOF).ended, true);
  const leaving = { found: false, matchType: null, leaving: true, departDate: '11/11/2026' };
  assert.deepEqual(analyzeGrid([ROW11('999999998', '11/11/2026')], '999999998', 1, ASOF), leaving);
  assert.deepEqual(analyzeGrid([ROW11('999999998', '11/11/2026'), ROW11('999999998', '15/06/2026')], '999999998', 2, ASOF), leaving);
});

test('analyzeGrid (#4): תוכן לא מוכר בעמודת העזיבה אינו "קיים" ואינו "הסתיים" → leaving, לבדיקה', () => {
  assert.deepEqual(analyzeGrid([ROW11('999999998', 'במעבר')], '999999998', 1, ASOF), { found: false, matchType: null, leaving: true, departDate: 'במעבר' });
});

test('analyzeGrid (#4): תלמיד אחר שעזב לא משפיע; התאמה לפי שורה יחידה מתחשבת גם היא בעזיבה', () => {
  assert.deepEqual(analyzeGrid([ROW11('001111118', '01/11/2026'), ROW11('999999998', '')], '999999998', 2, ASOF), { found: true, matchType: 'exact' });
  assert.deepEqual(analyzeGrid([ROW11('001111118', '01/11/2026'), ROW11('023456789', '')], '999999998', 2, ASOF), { found: false, matchType: null });
  assert.equal(analyzeGrid([ROW11('ID 999999998', '01/11/2026')], '999999998', 1, ASOF).ended, true);
});

test('analyzeGrid (#4): מיקום העמודה נמסר מהכותרת (departCol); בלי תאריך-היום משתמשים בהיום האמיתי', () => {
  const row = ROW11('999999998', '01/11/2026');
  row.splice(7, 1); // רשימה בלי עמודת "סוג לימוד": תאריך העזיבה זז לאינדקס 8
  assert.equal(analyzeGrid([row], '999999998', 1, { departCol: 8, asOf: '10/11/2026' }).ended, true);
  assert.equal(analyzeGrid([ROW11('999999998', '01/01/2020')], '999999998', 1).ended, true);
  assert.equal(analyzeGrid([ROW11('999999998', '01/01/2199')], '999999998', 1).leaving, true);
});

test('absorbDepartColumn (#4): לפי טקסט הכותרת "תאריך עזיבה"; בלי כותרת → null', () => {
  assert.equal(absorbDepartColumn(['', 'סדר קליטה', 'סוג מזהה', 'ת.ז. / דרכון', 'שם', 'שם משפחה', 'תאריך לידה', 'סוג לימוד', 'תאריך קליטה', ' תאריך  עזיבה ', 'מצב אישור']), 9);
  assert.equal(absorbDepartColumn(['', 'ת.ז.', 'תאריך קליטה']), null);
  assert.equal(absorbDepartColumn([]), null);
  assert.equal(absorbDepartColumn(null), null);
});

// ─── סטטוסים ─────────────────────────────────────────────────────────────────
test('isAbsorbSuccess: נקלט/כבר קיים = הצלחה; נחסם/שגיאה = לא', () => {
  assert.equal(isAbsorbSuccess(ABSORB_STATUS.OK), true);
  assert.equal(isAbsorbSuccess(ABSORB_STATUS.OK_NEW), true);
  assert.equal(isAbsorbSuccess(ABSORB_STATUS.EXISTS), true);
  assert.equal(isAbsorbSuccess(ABSORB_STATUS.ERROR), false);
  assert.equal(isAbsorbSuccess(`${ABSORB_STATUS.BLOCKED}: התלמיד קיים במוסד אחר`), false);
  assert.equal(isAbsorbSuccess(ABSORB_STATUS.STOPPED), false);
});

test('absorbStatusKey: חותך את הפירוט אחרי הנקודתיים', () => {
  assert.equal(absorbStatusKey('נחסם: הודעת מערכת'), 'נחסם');
  assert.equal(absorbStatusKey('נקלט'), 'נקלט');
});

// ─── TSV להדבקה לאקסל ────────────────────────────────────────────────────────
const RESULTS = [
  { line: 1, branch: '01', studyType: '600', idType: 'tz', identity: '001111118', status: 'נקלט', detail: '', action: '' },
  { line: 2, branch: '02', studyType: '720', idType: 'tz', identity: '999999998', status: 'שגיאה', detail: 'כפתור קליטה לא נמצא', action: 'בצע ידנית באתר' },
  { line: 3, branch: '02', studyType: '720', idType: 'tz', identity: '111111118', status: 'כבר קיים', detail: '', action: '' },
];

test('buildResultsTsv: כותרת + שורה לכל תוצאה, 5 עמודות בכל שורה', () => {
  const tsv = buildResultsTsv(RESULTS);
  const lines = tsv.split('\n');
  assert.equal(lines.length, 4);
  assert.equal(lines[0], ABSORB_TSV_HEADER.join('\t'));
  assert.equal(lines[0], 'סניף\tסוג לימוד\tת.ז./דרכון\tסטטוס\tמה לעשות');
  for (const line of lines) assert.equal(line.split('\t').length, 5);
  assert.equal(lines[2], '02\t720\t999999998\tשגיאה\tבצע ידנית באתר');
});

test('buildResultsTsv: טאב/שורה חדשה בתוך תא מנוקים (לא שוברים עמודות)', () => {
  const tsv = buildResultsTsv([{ branch: '01', studyType: '600', identity: '1', status: 'a\tb', action: 'c\nd' }]);
  const lines = tsv.split('\n');
  assert.equal(lines.length, 2);
  assert.equal(lines[1].split('\t').length, 5);
  assert.equal(lines[1], '01\t600\t1\ta b\tc d');
});

test('buildResultsTsv: בלי תוצאות = כותרת בלבד', () => {
  assert.equal(buildResultsTsv([]), ABSORB_TSV_HEADER.join('\t'));
});

// ─── דוח "מה נשאר" ───────────────────────────────────────────────────────────
test('buildRemainingReport: רק מה שלא הצליח, עם "מה לעשות"', () => {
  const rep = buildRemainingReport(RESULTS);
  assert.equal(rep.lines.length, 1);
  const line = rep.lines[0];
  for (const part of ['02', '720', '999999998', 'שגיאה', 'בצע ידנית באתר']) {
    assert.ok(line.includes(part), `חסר "${part}" בשורה: ${line}`);
  }
  assert.ok(!rep.lines.join('\n').includes('001111118'), 'הצלחה לא אמורה להופיע בדוח');
});

test('buildRemainingReport: סיכום עם ספירה לכל סטטוס', () => {
  const rep = buildRemainingReport(RESULTS);
  assert.equal(rep.counts['נקלט'], 1);
  assert.equal(rep.counts['שגיאה'], 1);
  assert.equal(rep.counts['כבר קיים'], 1);
  assert.ok(rep.summary.includes('נקלט=1'));
  assert.ok(rep.summary.includes('שגיאה=1'));
  assert.ok(rep.summary.includes('כבר קיים=1'));
});

test('buildRemainingReport: הכל הצליח = אין שורות', () => {
  const rep = buildRemainingReport([RESULTS[0], RESULTS[2]]);
  assert.equal(rep.lines.length, 0);
  assert.equal(rep.summary.includes('נקלט=1'), true);
});

test('summarizeAbsorbResults: מקבץ לפי מפתח-סטטוס (בלי הפירוט)', () => {
  const counts = summarizeAbsorbResults([
    { status: 'נחסם: הודעה א' }, { status: 'נחסם: הודעה ב' }, { status: 'נקלט' },
  ]);
  assert.equal(counts['נחסם'], 2);
  assert.equal(counts['נקלט'], 1);
});

// ─── maskId (פרטיות: לוגים בלבד) ─────────────────────────────────────────────
test('maskId: מחרוזת קצרה מ-5 תווים לא משתנה', () => {
  assert.equal(maskId(''), '');
  assert.equal(maskId('12'), '12');
  assert.equal(maskId('1234'), '1234');
});

test('maskId: מ-5 תווים ומעלה — 3 אחרונים נשמרים, השאר כוכביות', () => {
  assert.equal(maskId('12345'), '**345');
  assert.equal(maskId('999999998'), '******998');
  assert.equal(maskId('AB1234567'), '******567');
});

// ─── לוג (ring buffer) ───────────────────────────────────────────────────────
test('log/getLogText/clearLog: טבעת של 400 שורות (נשמרת ב-sessionStorage כשיש)', () => {
  clearLog();
  for (let i = 0; i < 520; i++) log('שורה ' + i);
  const lines = getLogText().split('\n');
  assert.equal(lines.length, 400);
  assert.ok(lines[lines.length - 1].includes('שורה 519'));
  // 520 נרשמו, 400 נשמרו → השורה הראשונה שנותרה היא "שורה 120".
  assert.ok(lines[0].endsWith('שורה 120'), `שורה ראשונה לא צפויה: ${lines[0]}`);
  assert.ok(!getLogText().includes('שורה 19\n'), 'שורות ישנות היו אמורות ליפול מהטבעת');
  clearLog();
  assert.equal(getLogText(), '');
});

// ─── CSV ─────────────────────────────────────────────────────────────────────
test('toCsv: מצטט תאים עם פסיק/מרכאות/שורה חדשה בלבד', () => {
  const csv = toCsv([['a', 'b'], ['c,d', 'e"f'], ['g\nh', 'i']]);
  assert.equal(csv, 'a,b\r\n"c,d","e""f"\r\n"g\nh",i');
});

test('toCsv: ערכים ריקים/חסרים = תא ריק', () => {
  assert.equal(toCsv([['a', '', null, undefined]]), 'a,,,');
});

test('toCsv: בלי שורות = מחרוזת ריקה', () => {
  assert.equal(toCsv([]), '');
});

// ─── buildResultsCsvRows (כותרת + פירוט) ─────────────────────────────────────
test('buildResultsCsvRows: כותרת + שורה אחת עם עמודת פירוט', () => {
  const rows = buildResultsCsvRows([RESULTS[1]]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], ABSORB_CSV_HEADER);
  assert.deepEqual(rows[0], ['סניף', 'סוג לימוד', 'ת.ז./דרכון', 'סטטוס', 'פירוט', 'מה לעשות']);
  assert.deepEqual(rows[1], ['02', '720', '999999998', 'שגיאה', 'כפתור קליטה לא נמצא', 'בצע ידנית באתר']);
});

test('buildResultsCsvRows: בלי תוצאות = כותרת בלבד; detail/action חסרים = תא ריק', () => {
  assert.deepEqual(buildResultsCsvRows([]), [ABSORB_CSV_HEADER]);
  const rows = buildResultsCsvRows([{ branch: '01', studyType: '600', identity: '001111118', status: 'נקלט' }]);
  assert.deepEqual(rows[1], ['01', '600', '001111118', 'נקלט', '', '']);
});

// ─── absorbParsePostbackFromHref (אם נשבר — הוולידציה לא רצה, C1/I5) ─────────
test('absorbParsePostbackFromHref: WebForm_DoPostBackWithOptions → target + קבוצת ולידציה', () => {
  const href = 'javascript:WebForm_DoPostBackWithOptions(new WebForm_PostBackOptions("ctl00$ContentPlaceHolder1$x$LinkButton1", "", true, "grpX", "", false, true))';
  assert.deepEqual(absorbParsePostbackFromHref(href), {
    target: 'ctl00$ContentPlaceHolder1$x$LinkButton1', arg: '', group: 'grpX', validate: true,
  });
});

test('absorbParsePostbackFromHref: __doPostBack ישיר → בלי קבוצה ובלי ולידציה', () => {
  assert.deepEqual(absorbParsePostbackFromHref("javascript:__doPostBack('ctl00$ContentPlaceHolder1$btnX','arg1')"), {
    target: 'ctl00$ContentPlaceHolder1$btnX', arg: 'arg1', group: '', validate: false,
  });
});

test('absorbParsePostbackFromHref: href שאינו postback → null', () => {
  assert.equal(absorbParsePostbackFromHref('#'), null);
  assert.equal(absorbParsePostbackFromHref('https://talmud.edu.gov.il/x.aspx'), null);
  assert.equal(absorbParsePostbackFromHref(''), null);
  assert.equal(absorbParsePostbackFromHref(null), null);
  assert.equal(absorbParsePostbackFromHref(undefined), null);
});

// ─── absorbParseCount (עדות שהחיפוש באמת רץ — C4; בלי fallback רופף — M-c) ──
test('absorbParseCount: "נמצאו N" → N, כולל 0', () => {
  assert.equal(absorbParseCount('נמצאו 3 רשומות'), 3);
  assert.equal(absorbParseCount('נמצאו 0 רשומות'), 0);
  assert.equal(absorbParseCount('נמצאו  12  רשומות'), 12);
});

test('absorbParseCount: תווית ריקה/חסרה → null (אין עדות שהחיפוש רץ)', () => {
  assert.equal(absorbParseCount(''), null);
  assert.equal(absorbParseCount(null), null);
  assert.equal(absorbParseCount(undefined), null);
  assert.equal(absorbParseCount('רשומות'), null);
});

test('absorbParseCount: ספרה בלי "נמצאו" → null (לא לוקחים כל מספר בטקסט)', () => {
  assert.equal(absorbParseCount('5 רשומות'), null);
  assert.equal(absorbParseCount('סה"כ: 7'), null);
  assert.equal(absorbParseCount('עמוד 1 מתוך 3'), null);
  assert.equal(absorbParseCount('נמצאו 4 רשומות'), 4);
});

// ─── makeAbsorbResult (מקור אחד לרשומת התוצאה — M2) ─────────────────────────
test('makeAbsorbResult: ת.ז. מרופדת ל-9, detail/action ריקים כברירת מחדל', () => {
  assert.deepEqual(makeAbsorbResult({ line: 3, branch: '01', studyType: '600', idType: 'tz', identity: '1111118' }, ABSORB_STATUS.OK), {
    line: 3, branch: '01', studyType: '600', idType: 'tz', identity: '001111118',
    status: 'נקלט', detail: '', action: '',
  });
});

test('makeAbsorbResult: דרכון לא מרופד; detail/action עוברים כמו שהם', () => {
  assert.deepEqual(makeAbsorbResult({ line: 7, branch: '12', studyType: '720', idType: 'passport', identity: ' AB1234567 ' }, ABSORB_STATUS.ERROR, 'פירוט', 'מה לעשות'), {
    line: 7, branch: '12', studyType: '720', idType: 'passport', identity: 'AB1234567',
    status: 'שגיאה', detail: 'פירוט', action: 'מה לעשות',
  });
});

// ─── absorbQueueIsStale (אין resume אוטומטי לתור ישן — M5) ──────────────────
test('absorbQueueIsStale: מתחת לגיל המרבי = לא ישן, מעליו = ישן', () => {
  const t0 = '2026-09-10T10:00:00.000Z';
  const base = Date.parse(t0);
  const halfHour = 30 * 60 * 1000;
  assert.equal(absorbQueueIsStale(t0, base + 29 * 60 * 1000, halfHour), false);
  assert.equal(absorbQueueIsStale(t0, base + halfHour, halfHour), false);
  assert.equal(absorbQueueIsStale(t0, base + 31 * 60 * 1000, halfHour), true);
});

test('absorbQueueIsStale: חותמת חסרה/פגומה = לא ישן (לא חוסמים המשך)', () => {
  assert.equal(absorbQueueIsStale(null, Date.now(), 1000), false);
  assert.equal(absorbQueueIsStale('', Date.now(), 1000), false);
  assert.equal(absorbQueueIsStale('לא-תאריך', Date.now(), 1000), false);
});

// ─── maskIdsInText (פרטיות: ת.ז. בתוך משפט חופשי) ───────────────────────────
test('maskIdsInText: ממסך רצף של 5+ ספרות בתוך טקסט עברי, משאיר מספרים קצרים', () => {
  assert.equal(maskIdsInText('התלמיד 999999998 קיים במוסד אחר'), 'התלמיד ******998 קיים במוסד אחר');
  assert.equal(maskIdsInText('סניף 01 סוג לימוד 600 — אין שינוי'), 'סניף 01 סוג לימוד 600 — אין שינוי');
  assert.equal(maskIdsInText('קוד 12345 וקוד 1234'), 'קוד **345 וקוד 1234');
  assert.equal(maskIdsInText(null), '');
});

// ─── analyzeGrid עם ספירה (שער הספירה של v3.2 — ממצא #4) ────────────────────
test('analyzeGrid: count=0 → לא נמצא, גם כששורה תואמת עדיין בגריד (גריד ישן)', () => {
  assert.deepEqual(analyzeGrid(GRID_TWO, '001111118', 0), { found: false, matchType: null });
  const single = [['', '1', 'תעודת זהות', '000000123', 'משה', 'כהן']];
  assert.deepEqual(analyzeGrid(single, '999999998', 0), { found: false, matchType: null });
});

test('analyzeGrid: count=0 חוסם גם התאמה מדויקת בשורה יחידה (שער v3.2 — מכוון)', () => {
  // מתועד בכוונה: כשהתווית אומרת "נמצאו 0" הגריד אינו מקור-אמת (הוא עלול להיות ישן),
  // ולכן גם שורה תואמת בדיוק לא נספרת. מחיר: התאמה אמיתית בגריד מרוענן עם תווית 0
  // תיקרא "לא נמצא" — ההתנהגות של v3.2, ונשמרת עד לאימות מול הדף החי.
  const single = [['', '1', 'תעודת זהות', '001111118', 'משה', 'כהן']];
  assert.deepEqual(analyzeGrid(single, '001111118', 0), { found: false, matchType: null });
  assert.deepEqual(analyzeGrid(single, '1111118', 0), { found: false, matchType: null });
});

test('analyzeGrid: count=1 → fallback לשורה יחידה מותר (כשהתא מכיל את המזהה)', () => {
  const single = [['', '1', 'תעודת זהות', '999999998 ', 'משה', 'כהן']];
  assert.deepEqual(analyzeGrid(single, '999999998', 1), { found: true, matchType: 'exact' });
  const prefixed = [['', '1', 'תעודת זהות', 'ID 999999998', 'משה', 'כהן']];
  assert.deepEqual(analyzeGrid(prefixed, '999999998', 1), { found: true, matchType: 'single-row-fallback' });
});

test('analyzeGrid: count=2+ → רק התאמה מדויקת, בלי fallback', () => {
  const single = [['', '1', 'תעודת זהות', 'ID 999999998', 'משה', 'כהן']];
  assert.deepEqual(analyzeGrid(single, '999999998', 2), { found: false, matchType: null });
  assert.deepEqual(analyzeGrid(GRID_TWO, '001111118', 2), { found: true, matchType: 'exact' });
});

test('analyzeGrid: count=null/undefined → התנהגות תואמת-אחורה (fallback מותר כשהתא מכיל את המזהה)', () => {
  const single = [['', '1', 'תעודת זהות', 'ID 999999998', 'משה', 'כהן']];
  assert.deepEqual(analyzeGrid(single, '999999998', null), { found: true, matchType: 'single-row-fallback' });
  assert.deepEqual(analyzeGrid(single, '999999998', undefined), { found: true, matchType: 'single-row-fallback' });
  assert.deepEqual(analyzeGrid(single, '999999998'), { found: true, matchType: 'single-row-fallback' });
});

// ─── absorbShouldRecord (רישום אידמפוטנטי לכל שורה בתור — ממצא #5) ───────────
test('absorbShouldRecord: שורה חדשה נרשמת, אותה שורה פעם שנייה לא', () => {
  assert.equal(absorbShouldRecord(-1, 0), true);
  assert.equal(absorbShouldRecord(3, 4), true);
  assert.equal(absorbShouldRecord(3, 3), false);
  assert.equal(absorbShouldRecord(3, 2), false);
});

test('absorbShouldRecord: אינדקס לא-חוקי לא נרשם; lastIdx חסר = הכול חדש', () => {
  assert.equal(absorbShouldRecord(-1, -1), false);
  assert.equal(absorbShouldRecord(0, null), false);
  assert.equal(absorbShouldRecord(0, 'x'), false);
  assert.equal(absorbShouldRecord(null, 0), true);
  assert.equal(absorbShouldRecord(undefined, 5), true);
});

// ─── absorbNavStateRestore (שחזור מצב-ניווט אחרי ניווט שנכשל — ממצא #1) ──────
test('absorbPrecheckDecision: חיפוש שרץ והגריד התרענן → ניתוח הגריד', () => {
  assert.equal(absorbPrecheckDecision({ executed: true, refreshed: true, count: 0 }), 'analyze');
  assert.equal(absorbPrecheckDecision({ executed: true, refreshed: true, count: 1 }), 'analyze');
  assert.equal(absorbPrecheckDecision({ executed: true, refreshed: true, count: 3 }), 'analyze');
  assert.equal(absorbPrecheckDecision({ executed: true, refreshed: true, count: null }), 'analyze');
});

test('absorbPrecheckDecision: תווית טרייה "נמצאו 0" בלי ריענון גריד → ניתוח (תוצאה ריקה לגיטימית)', () => {
  assert.equal(absorbPrecheckDecision({ executed: true, refreshed: false, countFresh: true, count: 0 }), 'analyze');
});

// ‏A2: זה ה-state הנפוץ ביותר — חיפוש שלא מצא כלום *לא* מרנדר גריד כלל. בלי עד-טריות
// על תווית-הספירה, "נמצאו 0" ישן של התלמיד הקודם היה מכריע "לא נמצא" ולוחץ "קליטה".
test('absorbPrecheckDecision: תווית ישנה שאומרת 0 (בלי עדות טריות) → שגיאה, לא "קליטה"', () => {
  assert.equal(absorbPrecheckDecision({ executed: true, refreshed: false, countFresh: false, count: 0 }), 'error');
  assert.equal(absorbPrecheckDecision({ executed: true, refreshed: false, count: 0 }), 'error');
});

test('absorbPrecheckDecision: תווית טרייה עם 1+ תוצאות אך הגריד לא התרענן → ניסיון חוזר, לא "לא נמצא"', () => {
  assert.equal(absorbPrecheckDecision({ executed: true, refreshed: false, countFresh: true, count: 1 }), 'retry');
  assert.equal(absorbPrecheckDecision({ executed: true, refreshed: false, countFresh: true, count: 7 }), 'retry');
});

test('absorbPrecheckDecision: תווית ישנה עם 1+ תוצאות → שגיאה (אין ממה להסיק)', () => {
  assert.equal(absorbPrecheckDecision({ executed: true, refreshed: false, countFresh: false, count: 1 }), 'error');
});

test('absorbPrecheckDecision: אין עדות שהחיפוש רץ → שגיאה (לא לוחצים "קליטה")', () => {
  assert.equal(absorbPrecheckDecision({ executed: false, refreshed: false, countFresh: true, count: 1 }), 'error');
  assert.equal(absorbPrecheckDecision({ executed: false, refreshed: true, countFresh: true, count: 0 }), 'error');
  assert.equal(absorbPrecheckDecision({ executed: true, refreshed: false, countFresh: true, count: null }), 'error');
  assert.equal(absorbPrecheckDecision(null), 'error');
  assert.equal(absorbPrecheckDecision(undefined), 'error');
  assert.equal(absorbPrecheckDecision('x'), 'error');
});

// ─── W1/W2: אמון בסניף השמור לפי provenance (בדיקה רטובה 10.9.2026) ──────────
// בדף סוג-לימוד אין סניף ב-DOM. הסניף השמור נסמך רק כשנקרא מ-h1 של דף מוסד בטאב הזה
// ושום ניווט לא דרס אותו ('h1'). 'pending' = gotoBranch כתב לפני ירי שאולי נבלע (F2).
// ─── ממצא ב-3 (ביקורת שנייה): ספירה 1+ אך אף תא לא זוהה כמזהה → הרשימה לא קריאה, לא "לא נמצא" ──
test('analyzeGrid (ממצא ב-3): count>=1 ו-0 שורות-מזהה → {found:false, unreadable:true}; count=0/null → כמו קודם', () => {
  const shifted = [['', '1', 'תעודת זהות', 'משה', '999999998', 'כהן']]; // עמודה 3 אינה המזהה
  assert.deepEqual(analyzeGrid(shifted, '999999998', 1), { found: false, matchType: null, unreadable: true });
  assert.deepEqual(analyzeGrid([], '999999998', 2), { found: false, matchType: null, unreadable: true });
  assert.deepEqual(analyzeGrid(shifted, '999999998', 0), { found: false, matchType: null });
  assert.deepEqual(analyzeGrid(shifted, '999999998', null), { found: false, matchType: null });
  assert.deepEqual(analyzeGrid(shifted, '999999998'), { found: false, matchType: null });
  // יש שורת-מזהה אחת (אחרת): לא "לא קריא" אלא singleOther כמו קודם
  const other = [['', '1', 'תעודת זהות', '000000123', 'משה', 'כהן']];
  assert.deepEqual(analyzeGrid(other, '999999998', 1), { found: false, matchType: null, singleOther: '000000123' });
});

// ─── ממצא ב-2: פוסטבק מנווט שפג זמנו אחרי שהדף התחיל להיפרק הוא ניווט, לא כשל ──────────
test('absorbNavTimeoutIsNavigation (ממצא ב-2): רק timeout עם unloadSeen; כשל אחר או בלי פריקה → false', () => {
  assert.equal(absorbNavTimeoutIsNavigation({ ok: false, timeout: true, reason: 'PRM timeout after 25000ms' }, true), true);
  assert.equal(absorbNavTimeoutIsNavigation({ ok: false, timeout: true }, false), false);
  assert.equal(absorbNavTimeoutIsNavigation({ ok: false, reason: 'PRM: server error' }, true), false);
  assert.equal(absorbNavTimeoutIsNavigation({ ok: true }, true), false);
  assert.equal(absorbNavTimeoutIsNavigation(null, true), false);
});

test('absorbRowsNeedingAttention (31.10.2026): משאיר רק שורות שתוצאתן אינה הצלחה; תלמיד-חדש פותח עמודות; שורה בלי תוצאה נשארת', () => {
  const rows = [
    { fields: { branch: '16', studyType: '600', identifier: '123456789' } },      // נקלט → יוצא
    { fields: { branch: '16', studyType: '600', identifier: '1111118' } },        // כבר קיים (ת.ז. בלי ריפוד) → יוצא
    { fields: { branch: '2', studyType: '600', identifier: '234567890' } },       // נחסם (סניף בלי אפס) → נשאר
    { fields: { branch: '02', studyType: '600', identifier: '345678901' } },      // תלמיד חדש → נשאר + needsExtra
    { fields: { branch: '02', studyType: '720', identifier: '456789012' } },      // בלי תוצאה (לא רץ) → נשאר
    { fields: { branch: '', studyType: '', identifier: '' } },                    // ריקה → יוצאת
  ];
  const results = [
    { branch: '16', studyType: '600', identity: '123456789', status: ABSORB_STATUS.OK },
    { branch: '16', studyType: '600', identity: '001111118', status: ABSORB_STATUS.EXISTS },
    { branch: '02', studyType: '600', identity: '234567890', status: `${ABSORB_STATUS.BLOCKED}: אזהרה` },
    { branch: '02', studyType: '600', identity: '345678901', status: ABSORB_STATUS.NEW_STUDENT_MISSING },
  ];
  const r = absorbRowsNeedingAttention(rows, results);
  assert.deepEqual(r.rows.map((x) => x.fields.identifier), ['234567890', '345678901', '456789012']);
  assert.equal(r.needsExtra, true);
  const r2 = absorbRowsNeedingAttention(rows.slice(0, 3), results);
  assert.equal(r2.needsExtra, false);
  assert.deepEqual(absorbRowsNeedingAttention([], []).rows, []);
});

// ─── סבב רטוב 1.11.2026, סקירת ישן-חדש: תאריך קליטה ריק נכתב במפורש כ"היום" (כמו בסקריפט הישן; המודאל של האתר זוכר
// תאריך קודם), אימות תאריך לפני ריצה (כמו בעזיבה), ו"ישן" לפי הפעילות האחרונה ולא לפי תחילת הריצה ───────────────
test('absorbTodayDMY / absorbIsValidDate / absorbResolveStartDate', () => {
  assert.match(absorbTodayDMY(), /^\d{2}\/\d{2}\/\d{4}$/);
  assert.equal(absorbIsValidDate('01/11/2026'), true);
  assert.equal(absorbIsValidDate('31/02/2026'), false);
  assert.equal(absorbIsValidDate('1/11/2026'), false);
  assert.equal(absorbIsValidDate(''), false);
  assert.equal(absorbResolveStartDate('05/11/2026'), '05/11/2026');
  assert.equal(absorbResolveStartDate(''), absorbTodayDMY(), 'ריק = היום, במפורש');
  assert.equal(absorbResolveStartDate('  '), absorbTodayDMY());
});

test('absorbQueueLastActivity: הפעילות האחרונה (savedAt) ולא תחילת הריצה; בלי savedAt חוזרים ל-startedAt', () => {
  assert.equal(absorbQueueLastActivity({ startedAt: '2026-11-01T10:00:00.000Z', savedAt: '2026-11-01T10:40:00.000Z' }), '2026-11-01T10:40:00.000Z');
  assert.equal(absorbQueueLastActivity({ startedAt: '2026-11-01T10:00:00.000Z' }), '2026-11-01T10:00:00.000Z');
  assert.equal(absorbQueueLastActivity(null), null);
  // ריצה של 40 דקות שעדיין פעילה אינה "ישנה" (30 דקות נמדדות מהשמירה האחרונה)
  const now = Date.parse('2026-11-01T10:41:00.000Z');
  assert.equal(absorbQueueIsStale(absorbQueueLastActivity({ startedAt: '2026-11-01T10:00:00.000Z', savedAt: '2026-11-01T10:40:00.000Z' }), now), false);
  assert.equal(absorbQueueIsStale(absorbQueueLastActivity({ startedAt: '2026-11-01T10:00:00.000Z' }), now), true);
});
