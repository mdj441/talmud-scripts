// ==UserScript==
// @name         תלמוד - קליטת תלמידים v3.3
// @namespace    https://github.com/mdj441/talmud-scripts
// @version      3.3.2
// @description  קליטת תלמידים באצווה לתלמו"ד — v3.3 מודולרי
// @author       מרדכי יאקאב
// @match        https://talmud.edu.gov.il/*
// @grant        none
// @require      https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js
// @run-at       document-idle
// @updateURL    https://github.com/mdj441/talmud-scripts/raw/refs/heads/main/dist/talmud-%D7%A7%D7%9C%D7%99%D7%98%D7%AA-%D7%AA%D7%9C%D7%9E%D7%99%D7%93%D7%99%D7%9D.user.js
// @downloadURL  https://github.com/mdj441/talmud-scripts/raw/refs/heads/main/dist/talmud-%D7%A7%D7%9C%D7%99%D7%98%D7%AA-%D7%AA%D7%9C%D7%9E%D7%99%D7%93%D7%99%D7%9D.user.js
// @supportURL   https://github.com/mdj441/talmud-scripts/issues
// ==/UserScript==

(function () {
  'use strict';

// ─── src/core/dom.js ───
// עוזרי DOM כלליים — פורט מ"תלמוד - עזיבת תלמידים" v5 (‏$el:44, sleep:45, waitFor:135, isVisible:279).
// חשוב: אין גישה ל-document/window ברמת המודול — רק בתוך גופי הפונקציות, כדי שהמודול
// יהיה ניתן ל-import ב-Node (בדיקות) בלי סביבת דפדפן.

function $el(id) {
  return document.getElementById(id);
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

// getClientRects().length, לא offsetParent: ה-ModalPopupExtender מציג את החלונית עם
// position:fixed, ועבורה offsetParent הוא תמיד null גם כשהיא גלויה לגמרי.
// getClientRects() מחזיר תיבות לאלמנטים מעובדים (כולל fixed) וכלום ל-display:none —
// בדיוק האות שאנחנו רוצים.
function isVisible(el) {
  if (!el) return false;
  if (el.getClientRects().length === 0) return false;
  const s = window.getComputedStyle(el);
  return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
}

// בודק predicate בפולינג ומתממש (resolve) עם הערך האמת ברגע שהוא מתקבל.
// בניגוד ל-depart-v5 (שם waitFor פותר true/false ולעולם לא נדחה), כאן timeout נדחה
// (reject) עם Error בשם - הכרעת הבקר למודול הזה, כדי שהקורא יבחין במפורש בין "המתנה
// הצליחה" ל"פג הזמן" דרך catch/then ולא ילך לפרש false כערך legitmate של predicate.
function waitFor(predicate, { timeout = 5000, interval = 30 } = {}) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    (function check() {
      let ok;
      try { ok = predicate(); } catch (e) { ok = false; }
      if (ok) return resolve(ok);
      if (Date.now() - t0 >= timeout) {
        return reject(new Error(`waitFor: timeout after ${timeout}ms`));
      }
      setTimeout(check, interval);
    })();
  });
}

// ─── src/core/csv.js ───
// ייצוא/העתקה — פורט מ"תלמוד - קליטת תלמידים" v3.2 (exportCSV:713, copyLog:735).
// toCsv טהורה (נבדקת ביחידה); downloadText/copyTextToClipboard נוגעות ב-DOM ולכן
// כל הגישה ל-document/window/navigator היא רק בתוך גופי הפונקציות (import תקין ב-Node).

// BOM כדי שאקסל יקרא עברית ב-UTF-8 (בלעדיו "×¢×‘×¨×™×ª").
const CSV_BOM = '﻿';
const CSV_EOL = '\r\n';

// טהורה: מערך-שורות של תאים → טקסט CSV. מצטט רק תאים שדורשים זאת (פסיק / מרכאות /
// שורה חדשה), ומכפיל מרכאות פנימיות — RFC 4180.
function toCsv(rows) {
  if (!Array.isArray(rows)) return '';
  return rows.map((row) => (Array.isArray(row) ? row : [row]).map(csvCell).join(',')).join(CSV_EOL);
}

function csvCell(value) {
  const s = value == null ? '' : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// מוריד טקסט כקובץ (Blob + <a download>). לעולם לא זורק — מחזיר false בכישלון.
function downloadText(filename, text, mime = 'text/plain;charset=utf-8') {
  try {
    const url = URL.createObjectURL(new Blob([text], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) { /* noop */ } }, 1000);
    return true;
  } catch (e) {
    return false;
  }
}

// CSV לאקסל: BOM + ציטוט תקני.
function downloadCsv(filename, rows) {
  return downloadText(filename, CSV_BOM + toCsv(rows), 'text/csv;charset=utf-8');
}

// Promise<boolean> — לעולם לא נדחה. clipboard API ואם הוא חסום — textarea+execCommand.
function copyTextToClipboard(text) {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(() => true, () => csvCopyFallback(text));
    }
  } catch (e) { /* נופלים ל-fallback */ }
  return Promise.resolve(csvCopyFallback(text));
}

function csvCopyFallback(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return !!ok;
  } catch (e) {
    return false;
  }
}

// ─── src/core/log.js ───
// יומן פעילות משותף — פורט מ"תלמוד - קליטת תלמידים" v3.2 (log:674, copyLog:735).
// טבעת של 500 שורות בזיכרון + מאזין אחד לרינדור בפאנל. maskId חוסם דליפת ת.ז. ללוג
// (global-constraints, "פרטיות"): הלוג ממוסך תמיד — טבלת התוצאות והדוח מציגים מזהה מלא.
// אין גישה ל-document/window ברמת המודול — רק בתוך גופי הפונקציות (import תקין ב-Node).


const LOG_MAX_LINES = 500;
const logLines = [];
let logListener = null;

// ת.ז. אמיתית לעולם לא נכתבת ללוג מלאה. מתחת ל-5 תווים אין מה למסך (אין די אנטרופיה
// כדי שהמיסוך יועיל, ומחיקה מלאה רק מקשה על אבחון) — מוחזר כמות שהוא.
function maskId(id) {
  const s = String(id == null ? '' : id);
  if (s.length < 5) return s;
  return '*'.repeat(s.length - 3) + s.slice(-3);
}

// לטקסט חופשי (הודעות מערכת/ולידציה) שעלול להכיל ת.ז. — ממסך כל רצף של 5+ ספרות.
function maskIdsInText(text) {
  return String(text == null ? '' : text).replace(/\d{5,}/g, (m) => maskId(m));
}

function log(msg) {
  const stamp = new Date().toTimeString().slice(0, 8);
  const line = `${stamp} ${msg}`;
  logLines.push(line);
  while (logLines.length > LOG_MAX_LINES) logLines.shift();
  // console רק בדפדפן — כדי ש-node --test יישאר נקי.
  if (typeof document !== 'undefined' && typeof console !== 'undefined') {
    console.log('[TM-Absorb]', msg);
  }
  if (logListener) { try { logListener(line); } catch (e) { /* אצווה לא נתקעת */ } }
  return line;
}

function getLogText() {
  return logLines.join('\n');
}

function clearLog() {
  logLines.length = 0;
  if (logListener) { try { logListener(''); } catch (e) { /* אצווה לא נתקעת */ } }
}

// מאזין יחיד (הפאנל). null מנתק.
function setLogListener(fn) {
  logListener = typeof fn === 'function' ? fn : null;
}

function copyLog() {
  return copyTextToClipboard(getLogText());
}

// ─── src/core/prm.js ───
// המתנה ל-postback א-סינכרוני של MS AJAX ScriptManager — פורט מ"תלמוד - עזיבת תלמידים"
// v5 (‏getPRM:83, waitPRM:87). מבוסס-event (add_beginRequest/add_endRequest), לא פולינג.
// אין גישה ל-Sys/window ברמת המודול — רק בתוך גופי הפונקציות (import תקין גם ב-Node).

function getPRM() {
  try {
    return Sys.WebForms.PageRequestManager.getInstance();
  } catch (e) {
    return null;
  }
}

// שינוי סמנטי מכוון מול depart-v5 (שם waitPRM נדחה/reject בשגיאת postback): כאן
// לעולם לא נזרק/נדחה — "אצווה לא נתקעת" (global-constraints). תמיד resolve עם
// {ok:true} או {ok:false, reason}, כדי שהקורא ידווח ויימשך לפריט הבא בלי try/catch חוסם.
// ‏`started` (תוספת) = האם נצפה beginRequest בפועל. {ok:true, started:false} פירושו
// "הפעולה לא הפעילה שום בקשה לשרת" — לחיצה שנבלעה, ולא ניווט/עדכון שהצליח. בלעדיו
// אי-אפשר להבחין בין השניים, וזה מקור באגים C1/C4 (ניווט מדומה, חיפוש שלא רץ).
function waitPRM({ startTimeoutMs = 2500, totalTimeoutMs = 20000 } = {}) {
  return new Promise((resolve) => {
    const prm = getPRM();
    if (!prm) { setTimeout(() => resolve({ ok: true, started: false }), 200); return; }

    let started = false, done = false;

    function onBegin() { started = true; clearTimeout(startTimer); }

    function onEnd(s, e) {
      const err = e && e.get_error && e.get_error();
      if (err && e.set_errorHandled) e.set_errorHandled(true);
      finish(err ? { ok: false, reason: 'PRM: ' + (err.message || 'postback error') } : { ok: true });
    }

    function finish(result) {
      if (done) return;
      done = true;
      prm.remove_beginRequest(onBegin);
      prm.remove_endRequest(onEnd);
      clearTimeout(startTimer);
      clearTimeout(totalTimer);
      resolve(Object.assign({ started }, result));
    }

    prm.add_beginRequest(onBegin);
    prm.add_endRequest(onEnd);

    const startTimer = setTimeout(() => {
      if (!started && !prm._isInAsyncPostBack) {
        finish({ ok: true }); // הפעולה שנורתה לא הפעילה postback — ממשיכים
      }
    }, startTimeoutMs);

    const totalTimer = setTimeout(() => {
      // מפסיקים להמתין לתלמיד הזה בלי לזרוק, כדי לא לסכן postback שני מעל אחד שעדיין בטיסה.
      finish({ ok: false, reason: `PRM timeout after ${totalTimeoutMs}ms` });
    }, totalTimeoutMs);
  });
}

// יורה postback עם סדר קשיח (global-constraints, "postback מקוד strict"): רושמים
// את ההמתנה (וה-add_endRequest שבתוכה) *לפני* ש-__doPostBack נקרא, והקריאה עצמה
// נדחית ל-setTimeout(fn, 0) כדי שה-handlers כבר יהיו רשומים כש-PRM מתחיל postback.
function firePostback(target, arg = '', opts) {
  const wait = waitPRM(opts); // (1) registers wait — add_endRequest is wired synchronously inside
  setTimeout(() => { window.__doPostBack(target, arg); }, 0); // (2) deferred, after registration
  return wait;
}

// ─── src/core/navigate.js ───
// זיהוי דף + ניווט אמין לסוג-לימוד דרך גריד "סוגי לימוד למוסד" (לא עץ-הצד השבור).
// לכידה-01 (דף מוסד), לכידה-02 (דף סוג-לימוד), לכידה-03 (דף תלמיד-חדש) — סעיפים מצוינים בהערות.
// אין גישה ל-document/window/sessionStorage ברמת המודול — רק בתוך גופי הפונקציות (import תקין ב-Node).


const NAV_KEY = 'talmud.absorb.nav';

// ─── sessionStorage: מצב-ניווט (לכידה-02 §1 — סניף לא ידוע בדף סוג-לימוד) ───

function saveNavState(obj) {
  try { sessionStorage.setItem(NAV_KEY, JSON.stringify(obj)); } catch (e) { /* אצווה לא נתקעת */ }
}

// תמיד מחזיר אובייקט, לעולם לא זורק (חסר / JSON פגום / sessionStorage לא קיים => {}).
function loadNavState() {
  try {
    const raw = sessionStorage.getItem(NAV_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return (parsed && typeof parsed === 'object') ? parsed : {};
  } catch (e) {
    return {};
  }
}

function clearNavState() {
  try { sessionStorage.removeItem(NAV_KEY); } catch (e) { /* אצווה לא נתקעת */ }
}

// ─── W4: מפת סניף→InstituteID (localStorage — נלמדת לצמיתות, לא לפי-טאב) ─────
// F1 (בדיקה רטובה 10.9.2026): לכל סניף דף-מוסד משלו,
// Institutes/InstitutesDetails.aspx?InstituteID=<id> (‏00→99900, 16→99916). ניווט לסניף
// מוכר = location.href ישיר — עוקף את עץ-הצד (F2: לא אמין מדף סוג-לימוד, ולא מנווט
// כלל מדף תלמיד-חדש). המפה נלמדת אוטומטית ב-getPage: דף מוסד עם h1 "סניף NN" +
// InstituteID ב-URL. ה-seed הוא רק נקודת-פתיחה; מה שנלמד דורס אותו.
const NAV_BRANCH_IDS_KEY = 'talmud.absorb.branchIds';
const NAV_BRANCH_IDS_SEED = { '00': '99900', '16': '99916' };
const NAV_INSTITUTE_PAGE = 'https://talmud.edu.gov.il/Institutes/InstitutesDetails.aspx?InstituteID=';

// טהורה: InstituteID מה-URL (לא רגיש לרישיות — ASP.NET לא מבחין). אין/לא-מספרי => null.
function parseInstituteId(url) {
  if (typeof url !== 'string') return null;
  const m = /[?&]InstituteID=(\d+)(?:&|#|$)/i.exec(url);
  return m ? m[1] : null;
}

// טהורה: מפה חדשה עם הזוג (סניף מרופד לשתי ספרות → id כמחרוזת). קלט לא-תקין => עותק זהה.
function mergeBranchIds(map, branch, id) {
  const out = Object.assign({}, map && typeof map === 'object' && !Array.isArray(map) ? map : {});
  const b = String(branch == null ? '' : branch).trim();
  const i = String(id == null ? '' : id).trim();
  if (!/^\d{1,2}$/.test(b) || !/^\d+$/.test(i)) return out;
  out[b.padStart(2, '0')] = i;
  return out;
}

// טהורה (I1): מפה חדשה בלי הסניף (מחיקת מיפוי שגוי). סניף לא-תקין/לא-קיים => עותק זהה.
function forgetBranchId(map, branch) {
  const out = Object.assign({}, map && typeof map === 'object' && !Array.isArray(map) ? map : {});
  const b = String(branch == null ? '' : branch).trim();
  if (/^[0-9]{1,2}$/.test(b)) delete out[b.padStart(2, '0')];
  return out;
}

// טהורה: URL דף-המוסד של InstituteID. id לא-מספרי => null (לא יורים ניווט ל-"undefined").
function institutePageUrl(id) {
  const i = String(id == null ? '' : id).trim();
  return /^\d+$/.test(i) ? NAV_INSTITUTE_PAGE + i : null;
}

// מה שנלמד בלבד (בלי seed); localStorage חסר/פגום => {}. לעולם לא זורק.
function loadLearnedBranchIds() {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(NAV_BRANCH_IDS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
    }
  } catch (e) { /* אצווה לא נתקעת */ }
  return {};
}

// תמיד מחזיר מפה (seed + מה שנלמד); localStorage חסר/פגום => seed בלבד. לעולם לא זורק.
function loadBranchIds() {
  return Object.assign({}, NAV_BRANCH_IDS_SEED, loadLearnedBranchIds());
}

// ‏I1: מוחק מיפוי שנלמד (ה-seed אינו נמחק — עובדה מהבדיקה הרטובה). מחזיר true רק כשהסניף
// באמת נעלם מהמפה הממוזגת.
function unlearnBranchId(branch) {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(NAV_BRANCH_IDS_KEY, JSON.stringify(forgetBranchId(loadLearnedBranchIds(), branch)));
    return loadBranchIds()[String(branch).padStart(2, '0')] === undefined;
  } catch (e) {
    return false;
  }
}

// לומד זוג אחד. כותב רק כשמשהו באמת השתנה (getPage נקרא בפולינג). מחזיר true כשנכתב.
function learnBranchId(branch, id) {
  try {
    const cur = loadBranchIds();
    const next = mergeBranchIds(cur, branch, id);
    const key = String(branch == null ? '' : branch).trim().padStart(2, '0');
    if (!next[key] || next[key] === cur[key]) return false;
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(NAV_BRANCH_IDS_KEY, JSON.stringify(next));
    return true;
  } catch (e) {
    return false;
  }
}

// ‏W1+W4: דף מוסד עם h1 קריא הוא האמת — נרשמת ל-nav state עם provenance 'h1' (ומחליפה
// כל 'pending' של ניווט קודם), יחד עם URL/InstituteID של הדף, והמפה לומדת את הזוג.
// כותב רק כשמשהו השתנה — getPage נקרא בפולינג (חתימת-דף) ואין טעם לכתוב כל 200ms.
function navRememberInstitutePage(nav, branch, url) {
  const instituteId = parseInstituteId(url);
  // ‏I1 ריפוי-עצמי: gotoBranch(NN) ניווט ל-URL שהמפה הבטיחה ל-NN, ונחתנו על דף של סניף אחר →
  // המיפוי NN→id שגוי (נלמד פעם מרינדור-במקום) ונמחק; אחרת כל ניווט ל-NN היה נכשל לנצח (דולג).
  if (nav.branchSource === 'pending' && nav.currentBranch && nav.currentBranch !== branch && instituteId
      && loadBranchIds()[nav.currentBranch] === instituteId && unlearnBranchId(nav.currentBranch)) {
    log(`[ניווט] מיפוי סניף ${nav.currentBranch} → InstituteID שגוי נמחק`);
  }
  if (nav.currentBranch !== branch || nav.branchSource !== 'h1' || nav.instituteUrl !== url || nav.instituteId !== instituteId) {
    saveNavState(Object.assign({}, nav, { currentBranch: branch, branchSource: 'h1', instituteId, instituteUrl: url }));
  }
  // ‏I1: לומדים רק כשה-URL באמת השתנה מדף-המוסד האחרון. קליק-עץ שמרנדר את הדף במקום (POST לאותו
  // URL: h1 "סניף 16", URL עדיין InstituteID=99900) אסור שילמד 16→99900. נחיתה ראשונה
  // (instituteUrl לא מוגדר) עדיין לומדת.
  if (instituteId && url !== nav.instituteUrl) learnBranchId(branch, instituteId);
}

// ─── זיהוי דף ────────────────────────────────────────────────────────────────

// טהורה: מיון ראשוני לפי URL בלבד ("מועמד" — newStudent עדיין דורש אימות hidStudentState ב-getPage).
function classifyUrl(url) {
  if (typeof url !== 'string') return 'other';
  if (url.includes('InstitutesDetails.aspx')) return 'institute';
  if (url.includes('StudyTypeDetails.aspx')) return 'studyType';
  if (url.includes('Students/StudentsDetails.aspx')) return 'newStudent';
  return 'other';
}

// טהורה (A1): מספר הסניף מתוך טקסט ה-h1 של דף המוסד ("<מוסד> סניף NN", לכידה-01 §5),
// מרופד לשתי ספרות. אין התאמה / קלט לא-מחרוזת => null.
function parseBranchFromH1(text) {
  if (typeof text !== 'string') return null;
  const m = /סניף\s*(\d+)/.exec(text);
  return m ? String(m[1]).padStart(2, '0') : null;
}

// ‏A1: ‏`branchSource` אומר מאין הגיע `branch`:
//   'h1'     — נקרא מה-h1 של דף המוסד = אמת מאומתת מול הדף שמולנו;
//   'stored' — הגיע מ-sessionStorage (הצהרה של ניווט קודם, לא ראיה על הדף הנוכחי);
//   null     — אין סניף כלל.
// הקורא שמחליט "אנחנו בסניף הנכון" חייב לדרוש 'h1'; 'stored' עלול להיות של סניף אחר
// לגמרי (ניווט שנבלע, ניווט ידני של המשתמש) והתלמיד ייקלט לסניף השגוי בלי שום סימן.
// ‏W1: ‏`navSource` = ה-provenance הרשום ב-nav state עצמו ('h1' | 'pending' | null):
//   'h1'      — הסניף השמור נקרא מ-h1 של דף מוסד בטאב הזה, ושום ניווט לא דרס אותו מאז;
//   'pending' — gotoBranch כתב אותו לפני ירי ניווט שטרם אומת (ואולי נבלע) — לא לסמוך;
//   null      — מצב ישן/ריק. בדף סוג-לימוד/תלמיד-חדש `branch` הוא תמיד 'stored' מבחינת
//   הדף, ורק navSource==='h1' מצדיק מסלול-מהיר (absorb.js, absorbStoredBranchTrusted).
function getPage() {
  const url = (typeof location !== 'undefined' && location.href) || '';
  const kind0 = classifyUrl(url);

  if (kind0 === 'institute') {
    // לכידה-01 §5: זיהוי סניף מ-h1 "<מוסד> סניף NN"; נופל חזרה למצב שמור אם ה-h1 לא נמצא/לא תואם.
    const h1 = typeof document !== 'undefined' ? document.querySelector('h1') : null;
    const fromH1 = parseBranchFromH1((h1 && h1.textContent) || '');
    const nav = loadNavState();
    const stored = nav.currentBranch || null;
    const branch = fromH1 || stored;
    const branchSource = fromH1 ? 'h1' : (stored ? 'stored' : null);
    if (fromH1) navRememberInstitutePage(nav, fromH1, url); // W1+W4: אמת מה-h1 → nav state + מפה
    const navSource = fromH1 ? 'h1' : (nav.branchSource || null);
    return { kind: 'institute', branch, branchSource, navSource, studyType: null, url };
  }

  if (kind0 === 'studyType') {
    // לכידה-02 §1: אין מספר סניף בדף הזה כלל (לא ב-h1, לא ב-breadcrumb) — המקור היחיד: sessionStorage.
    const nav = loadNavState();
    const branch = nav.currentBranch || null;
    // לכידה-02 §1: h1 = "סוג לימוד 600 - כולל אברכים יום שלם" — הקוד המספרי הראשון אחרי "סוג לימוד".
    const h1 = typeof document !== 'undefined' ? document.querySelector('h1') : null;
    const m = h1 && /סוג לימוד\s*(\d+)/.exec(h1.textContent || '');
    const studyType = m ? m[1] : null;
    return { kind: 'studyType', branch, branchSource: branch ? 'stored' : null, navSource: nav.branchSource || null, studyType, url };
  }

  if (kind0 === 'newStudent') {
    // לכידה-03 §1/§2: אותו URL גם לבאג-הניווט מהעץ (דף ריק) וגם לתלמיד-חדש אמיתי —
    // ההבחנה היחידה המתועדת: SD~hidStudentState == -1 (SD~ = ContentPlaceHolder1_TabsStudent_
    // StudentDetails1_ucStudentDetails_, לכידה-03 §2).
    const hid = $el('ContentPlaceHolder1_TabsStudent_StudentDetails1_ucStudentDetails_hidStudentState');
    const isNewStudent = !!hid && String(hid.value).trim() === '-1';
    if (isNewStudent) {
      const nav = loadNavState();
      const branch = nav.currentBranch || null;
      return { kind: 'newStudent', branch, branchSource: branch ? 'stored' : null, navSource: nav.branchSource || null, studyType: null, url };
    }
    return { kind: 'other', branch: null, branchSource: null, navSource: null, studyType: null, url };
  }

  return { kind: 'other', branch: null, branchSource: null, navSource: null, studyType: null, url };
}

// ─── גריד "סוגי לימוד למוסד" (gvStudyType) — לכידה-02 §2 ────────────────────

// טהורה, ללא DOM. `rows`: מערך של מערכי-תאים (מחרוזות, לא בהכרח trimmed).
// סמנטיקת האינדקס המוחזר — הכרעה מפורשת (הבקר, סעיף 2 בהנחיה):
//   האינדקס יחסי ל**שורות-נתונים בלבד** (0-based), אחרי דילוג על שורות-כותרת
//   (td[0] שאינו מספרי, למשל "קוד סוג לימודים"). כותרת לא נספרת ולא משפיעה על האינדקס.
//   זה בדיוק מה ש-selectedRowStudyType(rowIndex) מצפה לו על הדף החי (לכידה-02 §2:
//   "שורה = onclick=selectedRowStudyType('N')", N הוא אינדקס שורת-הנתונים בעמוד הנוכחי) —
//   הקוד שקורא לפונקציה הזו (gotoStudyTypeFromInstitute) חייב להעביר את האינדקס
//   הזה כמות-שהוא ל-window.selectedRowStudyType, בלי לחבר/לחסר בשביל הכותרת.
function findStudyTypeRow(rows, code) {
  if (!Array.isArray(rows)) return -1;
  const target = String(code).trim();
  let dataIndex = -1;
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const first = String(row[0] ?? '').trim();
    if (!/^\d+$/.test(first)) continue; // שורת-כותרת (או שורת-פייג'ר) — מדולגת, לא נספרת
    dataIndex++;
    if (first === target) return dataIndex;
  }
  return -1;
}

// טהורה (B5): מיקום השורה **במערך** (כולל שורות-כותרת/פייג'ר), להבדיל מ-findStudyTypeRow
// שמחזיר את אינדקס שורת-הנתונים. ‏gridToRows ממפה tr אחד לכל איבר, ולכן המיקום הזה הוא
// גם האינדקס של ה-<tr> המתאים — כך אפשר לקרוא את ה-onclick של השורה עצמה.
function findStudyTypeRowPosition(rows, code) {
  if (!Array.isArray(rows)) return -1;
  const target = String(code).trim();
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (!Array.isArray(row)) continue;
    const first = String(row[0] ?? '').trim();
    if (!/^\d+$/.test(first)) continue;
    if (first === target) return i;
  }
  return -1;
}

// טהורה (B5): האינדקס שהדף עצמו מצהיר עליו — onclick="selectedRowStudyType('N')"
// (לכידה-02 §2). עדיף על ספירה שלנו: הוא בדיוק מה ש-hidStudyTypeID יקבל.
function parseSelectedRowIndex(onclickText) {
  if (typeof onclickText !== 'string') return null;
  const m = /selectedRowStudyType\s*\(\s*['"]?(\d+)['"]?\s*\)/.exec(onclickText);
  if (!m) return null;
  const n = parseInt(m[1], 10);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// טהורה (B5): חתימת-עמוד לגילוי "הפייג'ר לא התקדם". התא הראשון של כל שורת-נתונים
// (הקוד) + מספרן — אם אלה זהים אחרי דפדוף, לא עברנו עמוד ואין טעם להמשיך.
function gridPageSignature(rows) {
  if (!Array.isArray(rows)) return '';
  const codes = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const first = String(row[0] ?? '').trim();
    if (/^\d+$/.test(first)) codes.push(first);
  }
  return `${codes.length}|${codes.join(',')}`;
}

// DOM-touching, לא נבדק ביחידה: ממיר <table> ל-מערך-שורות של טקסטי-תאים (trimmed).
function gridToRows(table) {
  if (!table || typeof table.querySelectorAll !== 'function') return [];
  return Array.from(table.querySelectorAll('tr')).map(
    (tr) => Array.from(tr.querySelectorAll('td,th')).map((cell) => (cell.textContent || '').trim())
  );
}

// NEEDS_CONTEXT (לבדיקה רטובה, Task 9): לכידה-01/02 לא מתעדות את מנגנון-ההפעלה המדויק
// של הטאב ("$find(...).set_activeTabIndex(1)" מול פשוט הקלקה על כותרת הטאב), ולא את ה-ID
// המלא של ה-TabContainer. מנחת-הבטיחות כאן: איתור כותרת הטאב לפי הטקסט שלה תחת
// מוסכמת-ה-CSS הסטנדרטית של AjaxControlToolkit (ajax__tab_header/ajax__tab_tab) או
// role="tab" גנרי; אם לכותרת יש href בפורמט __doPostBack יורים אותו דרך firePostback.
// ‏B6: הלכידות חלוקות על הסיומת ("סוגי לימוד למוסד" מול "סוגי לימוד") — מתאימים לפי
// הקידומת המשותפת, ומעדיפים כותרת שמתחילה ב"סוגי לימוד" על פני כזו שרק מכילה אותו.
// ‏B2: גם לחיצה "צד-לקוח" עוברת בסדר הקשיח — waitPRM נרשם *לפני*, הלחיצה ב-setTimeout(0);
// מעבר-טאב שאינו postback פשוט יחזיר started=false מהר, וזה בסדר גמור.
const STUDY_TYPE_TAB_LABEL = 'סוגי לימוד';

function tabText(el) {
  return String((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
}

async function activateStudyTypeTab() {
  try {
    if (typeof document === 'undefined') return { ok: false, reason: 'אין document (סביבת בדיקה?)' };
    const headers = Array.from(document.querySelectorAll('.ajax__tab_header a, .ajax__tab_tab, [role="tab"]'));
    const tab = headers.find((el) => tabText(el).startsWith(STUDY_TYPE_TAB_LABEL))
      || headers.find((el) => tabText(el).includes(STUDY_TYPE_TAB_LABEL));
    if (!tab) return { ok: false, reason: 'לא נמצא טאב "סוגי לימוד למוסד" בעמוד המוסד' };

    const href = typeof tab.getAttribute === 'function' ? tab.getAttribute('href') : null;
    const parsed = href ? parsePostbackHref(href) : null;
    if (parsed) return firePostback(parsed.target, parsed.arg);

    const wait = waitPRM({ startTimeoutMs: 800, totalTimeoutMs: 8000 }); // (1) נרשם קודם
    setTimeout(() => { try { tab.click(); } catch (e) { /* אצווה לא נתקעת */ } }, 0); // (2) נדחה
    const res = await wait;
    if (res && res.ok === false) {
      return { ok: false, reason: 'מעבר לטאב סוגי הלימוד נכשל: ' + (res.reason || 'postback לא הושלם') };
    }
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'שגיאה בהפעלת טאב סוגי הלימוד: ' + (e && e.message) };
  }
}

// NEEDS_CONTEXT (Task 9): ה-ID המלא של gvStudyType לא מופיע בלכידה (רק סיומת
// "...InsStudyTypes_ucStudyTypeSearch_gvStudyType") — לכן איתור לפי סיומת ID, לא ID מדויק.
// NEEDS_CONTEXT (Task 9): פורמט קישורי הפייג'ר (Page$Next / Page$<n> — מוסכמת GridView
// סטנדרטית) לא מאומת מול הדף החי; הלולאה חסומה גם ע"י תקרה קשיחה כדי שלעולם לא תיתקע.
// ‏B5: ‏`opts.shouldAbort` (אופציונלי) — פרדיקט שנבדק לפני כל דפדוף. הקורא (absorb.js)
// מעביר "הדור שלי כבר לא הנוכחי, או שהמשתמש ביקש לעצור"; אנחנו לא זורקים אלא מחזירים
// ‏{ok:false, aborted:true} — הקורא ימות בגבול-השלב שלו (checkStop) ולא באמצע לולאה כאן.
const STUDY_TYPE_MAX_PAGE_FLIPS = 25; // תקרת-ביטחון: לכל היותר 25 דפדופים (26 קריאות גריד)

async function gotoStudyTypeFromInstitute(code, opts) {
  const shouldAbort = opts && typeof opts.shouldAbort === 'function' ? opts.shouldAbort : null;
  const aborted = (where) => ({ ok: false, aborted: true, reason: `הניווט לסוג הלימוד בוטל (${where})` });

  const tab = await activateStudyTypeTab();
  if (!tab.ok) return tab;
  if (shouldAbort && shouldAbort()) return aborted('אחרי הפעלת הטאב');

  for (let flip = 0; ; flip++) {
    const table = typeof document !== 'undefined' ? document.querySelector('table[id$="gvStudyType"]') : null;
    if (!table) return { ok: false, reason: 'לא נמצא גריד סוגי הלימוד (gvStudyType) בעמוד' };

    const rows = gridToRows(table);
    const position = findStudyTypeRowPosition(rows, code);

    if (position !== -1) {
      if (typeof window === 'undefined' || typeof window.selectedRowStudyType !== 'function') {
        return { ok: false, reason: 'selectedRowStudyType אינה זמינה בעמוד' };
      }
      // ‏B5(c): קודם כול האינדקס שהשורה עצמה מצהירה עליו (onclick), ורק אם אין — הספירה שלנו.
      const tr = Array.from(table.querySelectorAll('tr'))[position] || null;
      const onclick = (tr && typeof tr.getAttribute === 'function' && tr.getAttribute('onclick')) || '';
      const fromAttr = parseSelectedRowIndex(onclick);
      const rowIndex = fromAttr === null ? findStudyTypeRow(rows, code) : fromAttr;
      if (rowIndex === -1) return { ok: false, reason: `סוג לימוד ${code} לא נמצא בגריד` };
      try {
        window.selectedRowStudyType(rowIndex);
      } catch (e) {
        return { ok: false, reason: 'שגיאה בבחירת שורת סוג הלימוד: ' + (e && e.message) };
      }
      return firePostback('ctl00$ContentPlaceHolder1$btnUpdateStudyType');
    }

    const pagerAnchors = Array.from(table.querySelectorAll('tr:last-child a'));
    const next = pagerAnchors
      .map((a) => parsePostbackHref(a.getAttribute('href') || ''))
      .find((p) => p && /Page\$(Next|\d+)/.test(p.arg));

    if (!next) return { ok: false, reason: `סוג לימוד ${code} לא נמצא בגריד` };
    if (flip >= STUDY_TYPE_MAX_PAGE_FLIPS) {
      return { ok: false, reason: `סוג לימוד ${code} לא נמצא בגריד (חריגה ממספר הדפים המותר)` };
    }
    if (shouldAbort && shouldAbort()) return aborted(`לפני דפדוף ${flip + 1}`);

    const signatureBefore = gridPageSignature(rows);
    const res = await firePostback(next.target, next.arg);
    if (!res.ok) return res;

    // ‏B5(b): גילוי אי-התקדמות — אם אותו עמוד בדיוק חזר, הדפדוף לא עבד (קישור פייג'ר
    // שנבלע/פורמט לא צפוי) והמשך הלולאה רק ישרוף postbacks על אותו עמוד.
    const tableAfter = typeof document !== 'undefined' ? document.querySelector('table[id$="gvStudyType"]') : null;
    if (tableAfter && gridPageSignature(gridToRows(tableAfter)) === signatureBefore) {
      return { ok: false, reason: `דפדוף הגריד לא התקדם (עמוד ${flip + 1}) — סוג לימוד ${code} לא נמצא` };
    }
  }
}

// ─── עץ הסניפים (tvTalmud) — לכידה-01 §1: "זה כן עובד — רק סוגי-הלימוד שבורים" ─

// טהורה: href של צומת-סניף מסתיים ב-\<קוד דו-ספרתי>' (backslash+קוד+גרש-סוגר),
// לפני ה-')' הסוגר של קריאת ה-__doPostBack. צומת-ילד (סוג-לימוד) ממשיך אחרי הקוד
// ולכן לא תואם (ראו דוגמה בטסט: \00\(720)כולל...).
function findBranchHref(hrefs, code) {
  if (!Array.isArray(hrefs)) return -1;
  const suffix = '\\' + String(code).trim().padStart(2, '0') + "'";
  for (let i = 0; i < hrefs.length; i++) {
    const h = hrefs[i];
    if (typeof h !== 'string') continue;
    const trimmed = h.trim().replace(/\)+;?$/, '');
    if (trimmed.endsWith(suffix)) return i;
  }
  return -1;
}

// טהורה: מפרק href בפורמט javascript:__doPostBack('target','arg') ל-{target, arg}.
// ה-arg עשוי להכיל backslash ועברית (לא תווים מיוחדים ל-regex כאן) — לא נזרק על תוכן לא-צפוי.
function parsePostbackHref(href) {
  if (typeof href !== 'string') return null;
  const m = /^(?:javascript:)?__doPostBack\('([^']*)'\s*,\s*'([^']*)'\)\s*;?$/.exec(href.trim());
  if (!m) return null;
  return { target: m[1], arg: m[2] };
}

// ניווט לסניף. שרשרת-המפלט (W4, בדיקה רטובה 10.9.2026 — F1/F2):
//   1. הסניף במפה (branchIds) → location.href לדף-המוסד שלו. ניווט מלא, אמין מכל דף.
//      מחזיר {ok:true, started:true, method:'url'} מיד אחרי הירי — הדף מתחיל להיפרק.
//   2. לא במפה, אבל אנחנו בדף מוסד → קליק בעץ-הצד (postback; הוכח ב-v3.2 *מדף המוסד*).
//      NEEDS_CONTEXT: הסלקטור של tvTalmud לפי סיומת ID בלבד (...ucTalmudSideBar_tvTalmud).
//   3. לא במפה ולא בדף מוסד (סוג-לימוד / תלמיד-חדש — שם העץ לא מנווט, F2) → קופצים (hop)
//      לדף-המוסד האחרון הידוע (nav.instituteUrl; ואם אין — seed של סניף 00). שם ה-resume
//      יקרא שוב ל-gotoBranch ויעשה את שלב 2. מחזיר {…, method:'url', hop:true}.
// בכל המסלולים nav state נכתב עם branchSource:'pending' *לפני* הירי. ההצהרה הזו אינה
// אמת עד שדף-מוסד עם h1 תואם מחליף אותה ב-'h1' (getPage); הקורא משחזר את המצב הקודם
// אם הניווט לא קרה, ומסלול-מהיר לעולם לא צורך 'pending'.
// חשוב: ניווט מלא (לא PRM/async) — ה-Promise עלול לעולם לא להתממש כי הדף נטען-מחדש.
// **הקורא חייב לשמור את מצב ההמשך (resume state) שלו *לפני* הקריאה, לא אחריה.**
async function gotoBranch(code) {
  if (typeof document === 'undefined') return { ok: false, reason: 'אין document (סביבת בדיקה?)' };
  const padded = String(code).trim().padStart(2, '0');
  const nav = loadNavState();
  const pending = Object.assign({}, nav, { currentBranch: padded, branchSource: 'pending' });
  const url = (typeof location !== 'undefined' && location.href) || '';

  // (1) סניף מוכר → URL ישיר
  const target = institutePageUrl(loadBranchIds()[padded]);
  if (target) {
    saveNavState(pending);
    return navGoToUrl(target, { method: 'url' });
  }

  // (2) דף מוסד → עץ-הצד (v3.2)
  if (classifyUrl(url) === 'institute') {
    const tree = document.querySelector('[id$="tvTalmud"]');
    if (!tree) return { ok: false, reason: 'לא נמצא עץ הסניפים (tvTalmud)' };
    const anchors = Array.from(tree.querySelectorAll('a'));
    const hrefs = anchors.map((a) => a.getAttribute('href') || '');
    const idx = findBranchHref(hrefs, padded);
    if (idx === -1) return { ok: false, reason: `סניף ${padded} לא נמצא בעץ הצד` };
    const parsed = parsePostbackHref(hrefs[idx]);
    if (!parsed) return { ok: false, reason: 'קישור הסניף לא בפורמט __doPostBack צפוי' };
    saveNavState(pending);
    const res = await firePostback(parsed.target, parsed.arg);
    return Object.assign({ method: 'tree' }, res);
  }

  // (3) דף אחר → קפיצה לדף-מוסד ידוע, ומשם שלב 2 ב-resume
  const lastInstitute = nav.instituteUrl && classifyUrl(nav.instituteUrl) === 'institute' ? nav.instituteUrl : null;
  const hop = lastInstitute || institutePageUrl(NAV_BRANCH_IDS_SEED['00']);
  saveNavState(pending);
  return navGoToUrl(hop, { method: 'url', hop: true });
}

// ניווט מלא לפי URL. לא postback — אין PRM להמתין לו; הדף מתחיל להיפרק מיד (beforeunload/
// pagehide, שהקורא מאזין להם). כישלון (location לא זמין / חריגה) => {ok:false}, כדי שהקורא
// ישחזר את nav state ולא יחכה לטעינה שלא תבוא.
function navGoToUrl(target, extra) {
  try {
    if (typeof location === 'undefined') return { ok: false, reason: 'אין location (סביבת בדיקה?)' };
    location.href = target;
    return Object.assign({ ok: true, started: true, via: target }, extra || {});
  } catch (e) {
    return { ok: false, reason: 'ניווט לפי URL נכשל: ' + (e && e.message) };
  }
}

// ─── src/data/countries.js ───
// נלכד מ-ddlCountryOfOrigine של האתר החי, 2026-09-09.
const COUNTRIES = [
  { value: '710', he: 'ארצות הברית' },
  { value: '620', he: 'בלגיה' },
  { value: '590', he: 'הממלכה המאוחדת' },
  { value: '640', he: 'צרפת' },
  { value: '700', he: 'קנדה' },
  { value: '317', he: 'אבחזיסטאן' },
  { value: '254', he: 'אוגנדה' },
  { value: '315', he: 'אוזבקיסטן' },
  { value: '510', he: 'אוסטריה' },
  { value: '860', he: 'אוסטרליה' },
  { value: '305', he: 'אוקראינה' },
  { value: '820', he: 'אורגוואי' },
  { value: '741', he: 'אזור תעלת פנמה' },
  { value: '311', he: 'אזרביג\'אן' },
  { value: '670', he: 'איטליה' },
  { value: '885', he: 'איי גילברט ואליס' },
  { value: '738', he: 'איי הבתולה' },
  { value: '884', he: 'איי ווליס ופוטונה' },
  { value: '739', he: 'איי טורקס וקייקוס' },
  { value: '864', he: 'איי נורפולק' },
  { value: '289', he: 'איי סיישל' },
  { value: '832', he: 'איי פאלקלנד' },
  { value: '888', he: 'איי פיגי' },
  { value: '278', he: 'איי קומורו' },
  { value: '887', he: 'איי קוק' },
  { value: '733', he: 'איי קיימן' },
  { value: '219', he: 'איי קייפ וורדה' },
  { value: '861', he: 'איי שלמה הבריטיים' },
  { value: '130', he: 'אינדונזיה' },
  { value: '581', he: 'איסלנד' },
  { value: '691', he: 'אירופה לא ידוע' },
  { value: '600', he: 'אירלנד' },
  { value: '90', he: 'אירן' },
  { value: '724', he: 'אל סלבדור' },
  { value: '440', he: 'אלבניה' },
  { value: '210', he: 'אלגיריה' },
  { value: '852', he: 'אמריקה לא ידוע' },
  { value: '281', he: 'אנגולה' },
  { value: '662', he: 'אנדורה' },
  { value: '758', he: 'אנטיגואה וברבודה' },
  { value: '303', he: 'אסטוניה' },
  { value: '190', he: 'אסיה לא ידוע' },
  { value: '100', he: 'אפגניסטן' },
  { value: '290', he: 'אפריקה לא ידוע' },
  { value: '780', he: 'אקואדור' },
  { value: '830', he: 'ארגנטינה' },
  { value: '249', he: 'אריתראה' },
  { value: '9', he: 'ארמניה' },
  { value: '250', he: 'אתיופיה' },
  { value: '905', he: 'בדרך לארץ' },
  { value: '735', he: 'בהמס' },
  { value: '115', he: 'בוטן' },
  { value: '271', he: 'בוטסואנה' },
  { value: '420', he: 'בולגריה' },
  { value: '800', he: 'בוליביה' },
  { value: '413', he: 'בוסניה הרצגובינה' },
  { value: '285', he: 'בורונדי' },
  { value: '217', he: 'בורקינה פאסו' },
  { value: '61', he: 'בחריין' },
  { value: '304', he: 'בילורוסיה' },
  { value: '906', he: 'בלב ים' },
  { value: '269', he: 'בליז' },
  { value: '116', he: 'בנגלדש' },
  { value: '214', he: 'בנין )דהומי(' },
  { value: '732', he: 'ברבדוס' },
  { value: '134', he: 'ברוניי' },
  { value: '810', he: 'ברזיל' },
  { value: '300', he: 'ברית המועצות' },
  { value: '731', he: 'ברמודה' },
  { value: '216', he: 'גאנה' },
  { value: '287', he: 'גבון' },
  { value: '757', he: 'גואדאלופ' },
  { value: '135', he: 'גואם' },
  { value: '726', he: 'גווטאמלה' },
  { value: '812', he: 'גויאנה' },
  { value: '811', he: 'גויאנה הצרפתית' },
  { value: '251', he: 'גיבוטי' },
  { value: '661', he: 'גיברלטר' },
  { value: '207', he: 'גינאה' },
  { value: '206', he: 'גינאה ביסאו' },
  { value: '865', he: 'גינאה החדשה' },
  { value: '288', he: 'גינאה המשוונית' },
  { value: '205', he: 'גמביה' },
  { value: '737', he: 'גמייקה' },
  { value: '308', he: 'גרוזיה' },
  { value: '500', he: 'גרמניה' },
  { value: '502', he: 'גרמניה המזרחית' },
  { value: '501', he: 'גרמניה המערבית' },
  { value: '753', he: 'גרנדה' },
  { value: '751', he: 'דומיניקה' },
  { value: '580', he: 'דנמרק' },
  { value: '850', he: 'דרום אמריקה' },
  { value: '270', he: 'דרום אפריקה' },
  { value: '736', he: 'האיטי' },
  { value: '863', he: 'האיים ההברדיים' },
  { value: '762', he: 'האנטילים ההולנדים' },
  { value: '110', he: 'הודו' },
  { value: '610', he: 'הולנד' },
  { value: '141', he: 'הונג קונג' },
  { value: '540', he: 'הונגריה' },
  { value: '725', he: 'הונדורס' },
  { value: '734', he: 'הרפ הדומיניקנית' },
  { value: '125', he: 'ויטנאם' },
  { value: '126', he: 'ויטנאם הדרומית' },
  { value: '760', he: 'ונצואלה' },
  { value: '672', he: 'ותיקן' },
  { value: '283', he: 'זאיר' },
  { value: '259', he: 'זימבאבווה' },
  { value: '261', he: 'זמביה' },
  { value: '218', he: 'חוף השנהב' },
  { value: '314', he: 'טג\'יקיסטאן' },
  { value: '215', he: 'טוגו' },
  { value: '881', he: 'טונגה' },
  { value: '133', he: 'טיוואן' },
  { value: '132', he: 'טימור הפורטוגלית' },
  { value: '201', he: 'טנגר' },
  { value: '255', he: 'טנזניה' },
  { value: '761', he: 'טרינידד וטובגו' },
  { value: '910', he: 'יהודה ושומרון' },
  { value: '410', he: 'יוגוסלביה' },
  { value: '430', he: 'יוון' },
  { value: '160', he: 'יפן' },
  { value: '40', he: 'ירדן' },
  { value: '51', he: 'כווית' },
  { value: '64', he: 'כמר א ע מ' },
  { value: '990', he: 'לא ידוע' },
  { value: '901', he: 'לא מוגדר' },
  { value: '0', he: 'לא רשום' },
  { value: '8', he: 'לא רשום )בוטל(' },
  { value: '124', he: 'לאוס' },
  { value: '30', he: 'לבנון' },
  { value: '230', he: 'לוב' },
  { value: '630', he: 'לוכסמבורג' },
  { value: '302', he: 'לטביה' },
  { value: '209', he: 'ליבריה' },
  { value: '301', he: 'ליטא' },
  { value: '521', he: 'ליכטנשטיין' },
  { value: '272', he: 'לסוטו' },
  { value: '203', he: 'מאוריטניה' },
  { value: '276', he: 'מאוריציוס' },
  { value: '212', he: 'מאלי' },
  { value: '275', he: 'מדגסקר' },
  { value: '262', he: 'מוזמביק' },
  { value: '307', he: 'מולדובה' },
  { value: '150', he: 'מונגוליה' },
  { value: '752', he: 'מונסרת' },
  { value: '641', he: 'מונקו' },
  { value: '120', he: 'מיאנמר )בורמה(' },
  { value: '263', he: 'מלאווי' },
  { value: '117', he: 'מלדיבים' },
  { value: '127', he: 'מלזיה' },
  { value: '673', he: 'מלטה' },
  { value: '240', he: 'מצרים' },
  { value: '142', he: 'מקאו' },
  { value: '414', he: 'מקדוניה' },
  { value: '720', he: 'מקסיקו' },
  { value: '200', he: 'מרוקו' },
  { value: '202', he: 'מרוקו הספרדית' },
  { value: '756', he: 'מרטיניק' },
  { value: '750', he: 'מרכז אמריקה' },
  { value: '886', he: 'נאורו' },
  { value: '570', he: 'נורבגיה' },
  { value: '211', he: 'ניגר' },
  { value: '213', he: 'ניגריה' },
  { value: '870', he: 'ניו זילנד' },
  { value: '721', he: 'ניקרגואה' },
  { value: '274', he: 'נמיביה' },
  { value: '114', he: 'נפאל' },
  { value: '245', he: 'סאו טומה ופרינציפה' },
  { value: '241', he: 'סודן' },
  { value: '273', he: 'סווזילנד' },
  { value: '252', he: 'סומליה' },
  { value: '20', he: 'סוריה' },
  { value: '813', he: 'סורינם' },
  { value: '277', he: 'סט הלנה' },
  { value: '754', he: 'סט וינסנט' },
  { value: '755', he: 'סט. לוציה' },
  { value: '208', he: 'סיירה ליאונה' },
  { value: '140', he: 'סין' },
  { value: '122', he: 'סינגפור' },
  { value: '113', he: 'סיקים' },
  { value: '411', he: 'סלובניה' },
  { value: '532', he: 'סלובקיה' },
  { value: '882', he: 'סמואה' },
  { value: '883', he: 'סמואה המערבית' },
  { value: '671', he: 'סן מרינו' },
  { value: '204', he: 'סנגל' },
  { value: '660', he: 'ספרד' },
  { value: '415', he: 'סרביה' },
  { value: '112', he: 'סרי לנקה )צילון(' },
  { value: '80', he: 'עדן' },
  { value: '62', he: 'עומן' },
  { value: '50', he: 'עירק' },
  { value: '60', he: 'ערב הסעודית' },
  { value: '866', he: 'פאפואה' },
  { value: '310', he: 'פולין' },
  { value: '889', he: 'פולינזיה הצרפתית' },
  { value: '711', he: 'פורטו ריקו' },
  { value: '650', he: 'פורטוגל' },
  { value: '131', he: 'פיליפינים' },
  { value: '550', he: 'פינלנד' },
  { value: '740', he: 'פנמה' },
  { value: '111', he: 'פקיסטן' },
  { value: '831', he: 'פרגוואי' },
  { value: '790', he: 'פרו' },
  { value: '242', he: 'צאד' },
  { value: '840', he: 'צ\'ילה' },
  { value: '530', he: 'צכוסלובקיה' },
  { value: '531', he: 'צכיה' },
  { value: '730', he: 'קובה' },
  { value: '770', he: 'קולומביה' },
  { value: '286', he: 'קונגו' },
  { value: '723', he: 'קוסטה ריקה' },
  { value: '151', he: 'קוריאה' },
  { value: '153', he: 'קוריאה הדרומית' },
  { value: '152', he: 'קוריאה הצפונית' },
  { value: '312', he: 'קזחסטאן' },
  { value: '63', he: 'קטר' },
  { value: '316', he: 'קירג\'זסטאן' },
  { value: '862', he: 'קלדוניה החדשה' },
  { value: '123', he: 'קמבודיה' },
  { value: '244', he: 'קמרון' },
  { value: '253', he: 'קניה' },
  { value: '10', he: 'קפריסין' },
  { value: '412', he: 'קרואטיה' },
  { value: '279', he: 'ראוניון' },
  { value: '284', he: 'רואנדה' },
  { value: '260', he: 'רודזיה' },
  { value: '400', he: 'רומניה' },
  { value: '306', he: 'רוסיה' },
  { value: '920', he: 'רמת הגולן' },
  { value: '243', he: 'רפ מרכז אפריקנית' },
  { value: '930', he: 'רצועת עזה וסיני' },
  { value: '880', he: 'שאר ארצות אוקיאניה' },
  { value: '690', he: 'שאר ארצות אירופה' },
  { value: '180', he: 'שאר ארצות אסיה' },
  { value: '280', he: 'שאר ארצות אפריקה' },
  { value: '666', he: 'שגוי הסבה' },
  { value: '560', he: 'שוודיה' },
  { value: '520', he: 'שוויץ' },
  { value: '121', he: 'תאילנד' },
  { value: '220', he: 'תוניסיה' },
  { value: '15', he: 'תורכיה' },
  { value: '313', he: 'תורכמניסטאן' },
  { value: '70', he: 'תימן' },
  { value: '71', he: 'תימן הדמוקרטית' },
];

// ─── src/core/identity.js ───

function padId9(raw) {
  const s = String(raw).trim();
  return /^\d+$/.test(s) && s.length < 9 ? s.padStart(9, '0') : s;
}
const PREFIX = /^(דרכון|passport|tz|ת\.?ז\.?)\s*[:=]\s*(.+)$/i;
function detectIdType(raw) {
  const s = String(raw).trim();
  const m = s.match(PREFIX);
  if (m) {
    const kind = /דרכון|passport/i.test(m[1]) ? 'passport' : 'tz';
    const val = m[2].trim();
    return kind === 'passport'
      ? { type: 'passport', identifier: val.toUpperCase() }
      : { type: 'tz', identifier: padId9(val.replace(/\D/g, '')) };
  }
  if (/[a-zA-Z]/.test(s)) return { type: 'passport', identifier: s.toUpperCase() };
  return { type: 'tz', identifier: padId9(s.replace(/\D/g, '')) };
}

// מרכאות עוטפות: ASCII " ' · גרשיים ״ (U+05F4) · גרש ׳ (U+05F3) · מסולסלות “ ” ‘ ’ (U+201C U+201D U+2018 U+2019)
const WRAP_QUOTES = /^[\u0022\u0027\u05F4\u05F3\u201C\u201D\u2018\u2019]+|[\u0022\u0027\u05F4\u05F3\u201C\u201D\u2018\u2019]+$/g;

const byName = new Map(COUNTRIES.map(c => [c.he, c.value]));
function resolveCountry(input) {
  if (input == null) return null;
  const s = String(input)
    .trim()
    .replace(WRAP_QUOTES, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s) return null;
  if (/^\d+$/.test(s)) return s;
  if (byName.has(s)) return byName.get(s);
  // ‏B3: התאמת-קידומת מותרת רק כשהיא חד-משמעית. הגרסה הקודמת החזירה את ההתאמה
  // ה*ראשונה* וגם התאימה בכיוון ההפוך (s מתחיל בשם ארץ), ולכן "א" → 710 (ארצות
  // הברית) ו"ניגריה הצפונית" → 211 (ניגר) — ערך אמיתי, ארץ שגויה, בלי שום סימן
  // (בדיקת קיום-האופציה במודאל לא יכולה לתפוס את זה). דורשים 3+ תווים, כיוון אחד
  // בלבד (שם הארץ מתחיל בקלט), ומועמד יחיד — אחרת null ("ארץ לא מוכרת" בפרסור).
  if (s.length < 3) return null;
  const hits = COUNTRIES.filter(c => c.he.startsWith(s));
  return hits.length === 1 ? hits[0].value : null;
}

// ─── src/tools/absorb-parse.js ───

// מרכאות עוטפות: ASCII " ' · גרשיים ״ (U+05F4) · גרש ׳ (U+05F3) · מסולסלות “ ” ‘ ’
const ABSORB_WRAP_QUOTES = /^["'״׳“”‘’]+|["'״׳“”‘’]+$/g;

const HEADER_ALIASES = {
  branch: ['סניף'],
  studyType: ['סוג לימוד', 'סוג'],
  identifier: ['ת.ז./דרכון', 'ת.ז.', 'תז', 'דרכון', 'מזהה'],
  birthDate: ['תאריך לידה', 'לידה'],
  country: ['ארץ', 'ארץ דרכון'],
  firstName: ['שם פרטי', 'שם'],
  lastName: ['שם משפחה', 'משפחה'],
  gender: ['מגדר'],
  familyStatus: ['מצב משפחתי', 'מצב'],
};
const FIELD_LABELS = { branch: 'סניף', studyType: 'סוג לימוד', identifier: 'מזהה' };
const FAMILY_STATUS_MAP = {
  'רווק': '10', 'רווקה': '10', 'נשוי': '20', 'נשואה': '20',
  'גרוש': '30', 'גרושה': '30', 'אלמן': '40', 'אלמנה': '40',
};
const DATE_PATTERNS = [
  { re: /^(\d{4})-(\d{1,2})-(\d{1,2})$/, order: 'ymd' }, // ISO
  { re: /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/, order: 'dmy' },
  { re: /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/, order: 'dmy' },
  { re: /^(\d{1,2})-(\d{1,2})-(\d{4})$/, order: 'dmy' },
];

const pad2 = (n) => String(n).padStart(2, '0');
const splitLines = (text) => String(text).split(/\r\n|\r|\n/);

function normalizeHeaderCell(s) {
  let t = String(s).trim().replace(/\s+/g, ' ').replace(ABSORB_WRAP_QUOTES, '');
  if (t.endsWith('.')) t = t.slice(0, -1);
  return t.toLowerCase();
}

const HEADER_LOOKUP = new Map();
for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
  for (const alias of aliases) HEADER_LOOKUP.set(normalizeHeaderCell(alias), field);
}

const isPurelyNumericCell = (cell) => /^\d+$/.test(String(cell ?? '').trim().replace(ABSORB_WRAP_QUOTES, ''));

function detectDelimiter(text) {
  if (text.includes('\t')) return 'tab';
  if (text.includes(',')) return 'comma';
  return 'whitespace';
}

function splitCells(line, delimiter) {
  let cells;
  if (delimiter === 'tab') cells = line.split('\t');
  else if (delimiter === 'comma') cells = line.split(',');
  else cells = line.trim().split(/\s+/).filter((c) => c !== '');
  return cells.map((c) => c.trim());
}

function buildColumnMap(headerCells) {
  const map = {};
  headerCells.forEach((cell, idx) => {
    const field = HEADER_LOOKUP.get(normalizeHeaderCell(cell));
    if (field && !(field in map)) map[field] = idx;
  });
  return map;
}

function normalizeDate(raw) {
  if (raw === undefined) return { value: undefined, error: null };
  const s = raw.trim();
  if (s === '') return { value: undefined, error: null };
  for (const { re, order } of DATE_PATTERNS) {
    const m = s.match(re);
    if (!m) continue;
    const [, a, b, c] = m;
    const [d, mo, y] = order === 'ymd' ? [c, b, a] : [a, b, c];
    return { value: `${pad2(d)}/${pad2(mo)}/${y}`, error: null };
  }
  return { value: undefined, error: `תאריך לא תקין: ${raw}` };
}

function mapGender(raw) {
  const s = raw.trim();
  if (s === '1' || s === '2') return { value: s, error: null };
  if (s === 'זכר') return { value: '1', error: null };
  if (s === 'נקבה') return { value: '2', error: null };
  return { value: undefined, error: `מגדר לא ידוע: ${raw}` };
}

function mapFamilyStatus(raw) {
  const s = raw.trim();
  if (['10', '20', '30', '40'].includes(s)) return { value: s, error: null };
  if (s in FAMILY_STATUS_MAP) return { value: FAMILY_STATUS_MAP[s], error: null };
  return { value: undefined, error: `מצב משפחתי לא ידוע: ${raw}` };
}

function rowToTask({ cells, lineNo, raw, columnMap }) {
  const err = (reason) => ({ error: { line: lineNo, text: raw, reason } });
  let branch, studyType, identity;
  let birthDateRaw, countryRaw, firstNameRaw, lastNameRaw, genderRaw, statusRaw;

  if (columnMap) {
    const get = (f) => (f in columnMap ? (cells[columnMap[f]] ?? '').trim() : undefined);
    branch = get('branch') ?? '';
    studyType = get('studyType') ?? '';
    identity = get('identifier') ?? '';
    birthDateRaw = get('birthDate');
    countryRaw = get('country');
    firstNameRaw = get('firstName');
    lastNameRaw = get('lastName');
    genderRaw = get('gender');
    statusRaw = get('familyStatus');
  } else {
    branch = (cells[0] ?? '').trim();
    studyType = (cells[1] ?? '').trim();
    identity = (cells[2] ?? '').trim();
  }

  if (!branch || !studyType || !identity) return err('חסרים שדות חובה: סניף/סוג לימוד/מזהה');
  if (!/^\d+$/.test(branch)) return err(`סניף לא מספרי: ${branch}`);
  if (!/^\d+$/.test(studyType)) return err(`סוג לימוד לא מספרי: ${studyType}`);

  const idInfo = detectIdType(identity);

  if (!columnMap) {
    const rest = cells.slice(3).map((c) => (c ?? '').trim());
    if (idInfo.type === 'passport') {
      birthDateRaw = rest.length >= 1 ? rest[0] : undefined;
      countryRaw = rest.length >= 2 ? rest[1] : undefined;
    } else if (cells.length === 4 || cells.length === 5) {
      return err('מספר עמודות לא צפוי');
    } else if (cells.length >= 6) {
      firstNameRaw = rest[0];
      lastNameRaw = rest[1];
      birthDateRaw = rest.length >= 3 ? rest[2] : undefined;
      genderRaw = rest.length >= 4 ? rest[3] : undefined;
      statusRaw = rest.length >= 5 ? rest[4] : undefined;
    }
  }

  const dateResult = normalizeDate(birthDateRaw);
  if (dateResult.error) return err(dateResult.error);

  let countryValue;
  if (countryRaw === undefined) countryValue = undefined;
  else if (countryRaw === '') countryValue = null;
  else {
    const resolved = resolveCountry(countryRaw);
    if (resolved === null) return err(`ארץ לא מוכרת: ${countryRaw}`);
    countryValue = resolved;
  }

  let genderValue;
  if (genderRaw !== undefined && genderRaw !== '') {
    const g = mapGender(genderRaw);
    if (g.error) return err(g.error);
    genderValue = g.value;
  }
  let statusValue;
  if (statusRaw !== undefined && statusRaw !== '') {
    const s = mapFamilyStatus(statusRaw);
    if (s.error) return err(s.error);
    statusValue = s.value;
  }

  let newStudent;
  if (firstNameRaw && lastNameRaw) {
    newStudent = { firstName: firstNameRaw, lastName: lastNameRaw };
    if (dateResult.value !== undefined) newStudent.birthDate = dateResult.value;
    if (genderValue !== undefined) newStudent.gender = genderValue;
    if (statusValue !== undefined) newStudent.familyStatus = statusValue;
  }

  const task = {
    line: lineNo, branch: branch.padStart(2, '0'), studyType,
    idType: idInfo.type, identity: idInfo.identifier,
    birthDate: dateResult.value, country: countryRaw, countryValue,
  };
  if (newStudent) task.newStudent = newStudent;
  return { task };
}

function maybeHeader(rawLines, delimiter) {
  const none = { headerLineIndex: -1, columnMap: null, missingRequiredLabels: [] };
  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const cells = splitCells(rawLines[i], delimiter);
    if (isPurelyNumericCell(cells[0])) return none;
    const columnMap = buildColumnMap(cells);
    const missingRequiredLabels = ['branch', 'studyType', 'identifier']
      .filter((f) => !(f in columnMap))
      .map((f) => FIELD_LABELS[f]);
    return { headerLineIndex: i, columnMap, missingRequiredLabels };
  }
  return none;
}

function parseAbsorbInput(text) {
  const rawLines = splitLines(text);
  const delimiter = detectDelimiter(text);
  const { headerLineIndex, columnMap, missingRequiredLabels } = maybeHeader(rawLines, delimiter);
  const tasks = [];
  const errors = [];

  for (let i = 0; i < rawLines.length; i++) {
    const lineNo = i + 1;
    const raw = rawLines[i];
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    if (i === headerLineIndex) continue;

    const cells = splitCells(raw, delimiter);
    if (columnMap && missingRequiredLabels.length > 0) {
      errors.push({ line: lineNo, text: raw, reason: `בכותרת חסרים שדות חובה: ${missingRequiredLabels.join('/')}` });
      continue;
    }

    const result = rowToTask({ cells, lineNo, raw, columnMap });
    if (result.error) errors.push(result.error);
    else tasks.push(result.task);
  }

  return { tasks, errors };
}

// ─── src/tools/absorb-xlsx.js ───
// טעינת רשימת תלמידים מקובץ אקסל (.xlsx/.xls) — ממיר את הגיליון לטקסט מופרד-טאבים
// שנכנס ל-parseAbsorbInput (src/tools/absorb-parse.js), כך שיש מסלול פרסור אחד לכל
// המקורות (הדבקה ידנית או קובץ אקסל). אין גישה ל-globalThis.XLSX ברמת המודול — רק
// בתוך גוף loadXlsxFile — כדי שהמודול הזה ייבא נקי גם ב-Node (בדיקות, בלי דפדפן/ספרייה).

function xlsxCellToString(v) {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) {
    const day = String(v.getDate()).padStart(2, '0');
    const month = String(v.getMonth() + 1).padStart(2, '0');
    return `${day}/${month}/${v.getFullYear()}`;
  }
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') return String(v);
  return String(v).trim();
}

// ממיר מטריצת שורות (מ-XLSX.utils.sheet_to_json(ws,{header:1})) לטקסט טאבים\שורות.
// שומר תאים ריקים פנימיים (כדי שמיקום העמודות ישרוד), חותך תאים ריקים בסוף כל שורה,
// ומדלג על שורות שהתרוקנו לגמרי (שורות-זנב שאקסל נוטה להשאיר בסוף גיליון מפורמט).
function sheetRowsToText(rows) {
  const lines = [];
  for (const row of rows || []) {
    const cells = (row || []).map(xlsxCellToString);
    let end = cells.length;
    while (end > 0 && cells[end - 1] === '') end--;
    const trimmed = cells.slice(0, end);
    if (trimmed.length === 0) continue;
    lines.push(trimmed.join('\t'));
  }
  return lines.join('\n');
}

// קורא קובץ אקסל שנבחר בדפדפן (File) ומחזיר טקסט טאבים של הגיליון הראשון.
// דורש שהספרייה הגלובלית XLSX (SheetJS, נטענת ב-@require מהכותרת) כבר נטענה.
async function loadXlsxFile(file) {
  const XLSX = globalThis.XLSX;
  if (!XLSX) {
    throw new Error('ספריית SheetJS (XLSX) לא נטענה — בדוק חיבור לאינטרנט ונסה שוב');
  }
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: true });
  const sheetName = wb && wb.SheetNames && wb.SheetNames[0];
  const ws = sheetName ? wb.Sheets[sheetName] : null;
  if (!ws) {
    throw new Error('לא נמצא גיליון בקובץ האקסל');
  }
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null });
  return sheetRowsToText(rows);
}

// ─── src/core/popup.js ───
// חלונית ההודעה המשותפת של האתר (ucMessagePopUp) — פורט מ"תלמוד - עזיבת תלמידים" v5
// (‏getMessagePopup:290, hideMessagePopup:303). אותה בקרה משמשת בכל האתר (למשל ולידציה
// "תאריך העזיבה לא יכול להיות לפני תאריך הקליטה..."). לעולם לא לוחצים על "המשך" (btnMOK)
// בשקט — הפעולה היחידה המותרת ל-hide היא ה-ModalPopupExtender.hide()/btnMCancel ("אישור").
// אין גישה ל-document/window ברמת המודול — רק בתוך גופי הפונקציות.


// ‏W3 (בדיקה רטובה 10.9.2026, F4): סיווג טהור של ההודעה. האתר מציג את הודעת-ההצלחה
// "הצלחה קליטת תלמיד הצליחה" באותה בקרה ועם כפתור "המשך" גלוי — ולכן hasContinue לבדו
// סיווג הצלחה כ"נחסם" ודילג על אימות-הגריד. טקסט הצלחה מנצח את הכפתורים; "לא הצליח" /
// "נכשל" אינם הצלחה (נופלים לסיווג לפי הכפתורים — fail-safe).
//   'success' — אינפורמטיבית; הקורא סוגר (hide, לא "המשך") וממשיך לאימות מול הגריד;
//   'confirm' — יש "המשך" ואין טקסט הצלחה → בקשת-אישור; לעולם לא נלחצת אוטומטית;
//   'info'    — רק "אישור" (שגיאה/ולידציה); 'unknown' — אין מידע.
// ‏1b (סקירת-בטיחות): "הצליח" לבדו רחב מדי (היה מסתיר בקשת-אישור לא-מוכרת כהצלחה). הצלחה = רק
// "הצלחה" בתחילת הטקסט (כותרת ההודעה) או "קליטת תלמיד הצליחה" (גוף ההודעה שנצפה, F4).
function classifyPopupText(text, flags) {
  const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  const f = flags && typeof flags === 'object' ? flags : {};
  const negated = /לא\s+הצליח|נכשל/.test(t);
  if (!negated && (/^הצלחה/.test(t) || /קליטת תלמיד הצליחה/.test(t))) return 'success';
  if (f.hasContinue) return 'confirm';
  if (f.hasOkOnly) return 'info';
  return 'unknown';
}

// תווית כפתור (input.value או טקסט) — ללוג, כדי שהבדיקה הרטובה תספר מה האתר מציג.
function popupButtonLabel(el) {
  if (!el) return '';
  const raw = el.value || el.textContent || el.innerText || '';
  return String(raw).replace(/\s+/g, ' ').trim();
}

// שמות ה-ID נשמרים כפי שהם ב-depart-v5: btnMOK = "המשך" (אישור-רך), btnMCancel = "אישור"
// (אישור/סגירת שגיאה — למרות השם), btnMNo = "לא".
// מחזיר { text, hasContinue, hasOkOnly, kind, buttons } — ‏kind לפי classifyPopupText,
// ‏buttons = תוויות הכפתורים הגלויים (בסדר: המשך, לא, אישור). הדגלים הגולמיים נשמרים —
// הקורא מחליט "נחסם" רק כש-hasContinue && kind!=='success'.
function readMessagePopup() {
  const panel = $el('ucMessagePopUp_pnlMessagePopup');
  if (!isVisible(panel)) return null;
  const btnContinue = $el('ucMessagePopUp_btnMOK');
  const btnOk = $el('ucMessagePopUp_btnMCancel');
  const btnNo = $el('ucMessagePopUp_btnMNo');
  const hasContinue = isVisible(btnContinue);
  const hasOk = isVisible(btnOk);
  const hasNo = isVisible(btnNo);
  if (!hasContinue && !hasOk && !hasNo) return null; // פאנל מעובד אך בלי כפתור חי → לא פרומפט אמיתי
  let text = (panel.innerText || panel.textContent || '').replace(/\s+/g, ' ').trim();
  text = text.replace(/^\s*הודעה\s*/, '').trim();
  // תוויות הכפתורים נכללות ב-innerText של הפאנל — מקלפים אותן מהסוף, כמה שיש (עד 4).
  for (let i = 0; i < 4; i++) {
    const stripped = text.replace(/\s*(המשך|לא|אישור|ביטול|סגור)\s*$/, '').trim();
    if (stripped === text) break;
    text = stripped;
  }
  const buttons = [];
  if (hasContinue) buttons.push(popupButtonLabel(btnContinue) || 'המשך');
  if (hasNo) buttons.push(popupButtonLabel(btnNo) || 'לא');
  if (hasOk) buttons.push(popupButtonLabel(btnOk) || 'אישור');
  const hasOkOnly = hasOk && !hasContinue;
  return { text, hasContinue, hasOkOnly, kind: classifyPopupText(text, { hasContinue, hasOkOnly }), buttons };
}

// סוגר את חלונית ההודעה. מעדיף את ה-ModalPopupExtender (hide() נקי, לא מפעיל שום
// postback צד-שרת). נופל ל-btnMCancel ("אישור") רק אם ה-extender לא זמין. לעולם לא
// לוחץ על btnMOK ("המשך") — זה כפתור אישור-רך ולא כפתור סגירה.
// M-f: ‏btnMCancel הוא postback צד-שרת, ולכן הוא חייב את הסדר הקשיח של
// global-constraints: רושמים waitPRM *לפני* הלחיצה, והלחיצה נדחית ל-setTimeout(0).
// מחזיר {hidden, wait} — `wait` הוא ה-Promise של ה-postback (null כשנסגר ב-extender,
// שאינו postback). ‏waitPRM לעולם לא נדחה.
function hideMessagePopupAsync() {
  try {
    if (typeof window.$find === 'function') {
      const mpe = window.$find('ucMessagePopUp_ModalPopupExtender1');
      if (mpe && typeof mpe.hide === 'function') { mpe.hide(); return { hidden: true, wait: null }; }
    }
  } catch (e) { /* ignore, fall through to button click */ }
  const ok = $el('ucMessagePopUp_btnMCancel');
  if (isVisible(ok)) {
    const wait = waitPRM({ startTimeoutMs: 1500, totalTimeoutMs: 15000 }); // (1) נרשם קודם
    setTimeout(() => { try { ok.click(); } catch (e) { /* אצווה לא נתקעת */ } }, 0); // (2) נדחה
    return { hidden: true, wait };
  }
  return { hidden: false, wait: null };
}

// תאימות: אותה התנהגות, בלי ה-Promise (מי שלא ממתין לתוצאה).
function hideMessagePopup() {
  return hideMessagePopupAsync().hidden;
}

// גרסה גנרית ל-extender כלשהו (ModalPopupExtender / AjaxModalPopup): $find(id).hide(),
// null-safe — מחזיר false אם $find לא זמין או שלא נמצא extender בשם הזה.
function closeModal(extenderId) {
  try {
    if (typeof window.$find !== 'function') return false;
    const ext = window.$find(extenderId);
    if (!ext || typeof ext.hide !== 'function') return false;
    ext.hide();
    return true;
  } catch (e) {
    return false;
  }
}

// ─── src/tools/absorb.js ───
// זרימת קליטת תלמידים v3.3 — פורט מ"תלמוד - קליטת תלמידים" v3.2
// (analyzeGrid:197, processStudent:314, processStudentSafe:506, runQueue:563), עם:
// ניווט-גריד במקום עץ (navigate.js), טיפול ב-ucMessagePopUp (popup.js), ענף תלמיד-חדש
// (לכידה-03), וריפוד אפסים בשלושת המקומות (חיפוש / מילוי / אימות).
// אין גישה ל-document/window/sessionStorage ברמת המודול — רק בתוך גופי הפונקציות.


// ─── מזהי DOM (לכידה-02 §3 — מאומתים; לכידה-03 §2/§3 — דף תלמיד חדש) ────────

const ABSORB_BASE = 'ContentPlaceHolder1_tabStudyTypeDetails_StudentList_ucStudentsSearchDetails';

const ABSORB_IDS = {
  tabContainer: 'ContentPlaceHolder1_tabStudyTypeDetails', // לכידה-02 §1: טאב 2 = רשימת תלמידים
  searchInput: `${ABSORB_BASE}_txtStudenPassport`,
  searchBtn: `${ABSORB_BASE}_btnSearch`,
  countLabel: `${ABSORB_BASE}_lblCountSearch`,
  grid: `${ABSORB_BASE}_gvIStudents`, // לכידה-01 §4: עמודה 3 = ת.ז./דרכון
  absorbBtn: 'ContentPlaceHolder1_btnStudentAcceptence3',
  modal: `${ABSORB_BASE}_pnlAcceptStudent`,
  idTypeDdl: `${ABSORB_BASE}_ddlPopIdentityType`, // לכידה-01 §6: 1=ת.ז. 2=דרכון
  modalId: `${ABSORB_BASE}_txtIdentifier`,
  birthDate: `${ABSORB_BASE}_ctlBirthDate_txtDate`,
  countryDdl: `${ABSORB_BASE}_ddlCountryOfOrigine`,
  startDate: `${ABSORB_BASE}_ctlAcceptanceDate_txtDate`,
  confirmBtn: `${ABSORB_BASE}_LinkButton1`, // WebForm_DoPostBackWithOptions (עם ולידטורים)
  cancelBtn: `${ABSORB_BASE}_LinkButton2`,
};

// לכידה-03 §2: SD~ = ContentPlaceHolder1_TabsStudent_StudentDetails1_ucStudentDetails_
const ABSORB_NEW_BASE = 'ContentPlaceHolder1_TabsStudent_StudentDetails1_ucStudentDetails';

const ABSORB_NEW_IDS = {
  firstName: `${ABSORB_NEW_BASE}_txtFirstName`,
  lastName: `${ABSORB_NEW_BASE}_txtLastName`,
  birthDate: `${ABSORB_NEW_BASE}_ctlBirthDate_txtDate`,
  idField: `${ABSORB_NEW_BASE}_txtID`,
  gender: `${ABSORB_NEW_BASE}_ddlGender`,
  familyStatus: `${ABSORB_NEW_BASE}_ddlFamilyStatus`,
  saveBtn: 'ContentPlaceHolder1_btnSave', // לכידה-03 §2: כפתור השמירה היחיד, אין ביטול
};

// ‏B4: תוויות להודעות — הקודים מגיעים מ-absorb-parse (מגדר 1/2, מצב משפחתי 10/20/30/40).
const ABSORB_GENDER_LABELS = { '1': 'זכר', '2': 'נקבה' };
const ABSORB_FAMILY_STATUS_LABELS = { '10': 'רווק', '20': 'נשוי', '30': 'גרוש', '40': 'אלמן' };

const ABSORB_QUEUE_KEY = 'talmud.absorb.queue';
const ABSORB_STOP_KEY = 'talmud.absorb.stop';
const ABSORB_ATTEMPT_KEY = 'talmud.absorb.attempts';
const ABSORB_STUDENT_TIMEOUT_MS = 60000; // v3.2: STUDENT_TIMEOUT_MS
// ‏I2 (1b): מסלול-הקפיצה (סניף לא במפה + התחלה מדף לא-מוסד + תלמיד חדש) = 4 טעינות לגיטימיות
// (קפיצה, עץ, סוג-לימוד, תלמיד-חדש); ב-4 הטעינה הרביעית נרשמה "דולג" בעודנו על דף התלמיד-החדש.
const ABSORB_MAX_RESUME_ATTEMPTS = 5;
const ABSORB_STOP_PREFIX = '__STOPPED__@';
const ABSORB_CANCEL_PREFIX = '__CANCELLED__@'; // ניסיון שהוחלף (timeout+retry) — נהרג בגבול-השלב הבא
const ABSORB_NAVIGATED = { __navigated: true }; // סימן ל-runQueue: הדף נטען מחדש, resume ימשיך
const ABSORB_CONTINUE = { __continue: true }; // התוצאה כבר נרשמה — להמשיך לתלמיד הבא בלי לרשום שוב
const ABSORB_GRID_STALE_ATTR = 'data-absorb-stale'; // סימון גריד ישן לפני חיפוש (C4)
// תקציבי ה-postback (I3): ההמתנה לתוצאה חייבת להיות לפחות כמו התקציב, אחרת יורים
// חיפוש-אימות מעל postback שעדיין בטיסה — MS AJAX מבטל אותו בצד-לקוח והשרת ממשיך.
const ABSORB_CONFIRM_BUDGET_MS = 25000; // LinkButton1 (אישור הקליטה)
const ABSORB_SAVE_BUDGET_MS = 30000; // btnSave (שמירת תלמיד חדש)
const ABSORB_OUTCOME_GRACE_MS = 2000; // מרווח מעל התקציב — ל-waitPRM להספיק להיסגר בעצמו
const ABSORB_NAV_EVIDENCE_MS = 8000; // כמה להמתין לעדות ניווט (טעינה מלאה) לפני שמכריזים כישלון
const ABSORB_POPUP_HIDE_MS = 5000; // M-e: תקרה להמתנה לסגירת חלונית ההודעה (postback קל)
const ABSORB_MAX_QUEUE_AGE_MS = 30 * 60 * 1000; // M5: מעל זה — אין resume אוטומטי

// ─── סטטוסים (קבוצה קטנה וסגורה — הדוח/הטבלה מקבצים לפיה) ───────────────────

const ABSORB_STATUS = {
  OK: 'נקלט',
  OK_NEW: 'נקלט (תלמיד חדש)',
  EXISTS: 'כבר קיים',
  SAVED_UNVERIFIED: 'נשמר — לאמת ידנית',
  UNVERIFIED: 'לא אומת בגריד',
  NOT_COMPLETED: 'קליטה לא הושלמה',
  BLOCKED: 'נחסם',
  NEW_STUDENT_MISSING: 'תלמיד חדש — נדרשים שם פרטי, שם משפחה ותאריך לידה',
  ERROR: 'שגיאה',
  SKIPPED: 'דולג',
  STOPPED: 'נעצר',
};

const ABSORB_SUCCESS_KEYS = [ABSORB_STATUS.OK, ABSORB_STATUS.OK_NEW, ABSORB_STATUS.EXISTS];

const ABSORB_TSV_HEADER = ['סניף', 'סוג לימוד', 'ת.ז./דרכון', 'סטטוס', 'מה לעשות'];
const ABSORB_CSV_HEADER = ['סניף', 'סוג לימוד', 'ת.ז./דרכון', 'סטטוס', 'פירוט', 'מה לעשות'];
const ABSORB_TEMPLATE_HEADER = ['סניף', 'סוג לימוד', 'ת.ז./דרכון', 'שם פרטי', 'שם משפחה', 'תאריך לידה', 'ארץ', 'מגדר', 'מצב משפחתי'];

// ─── פונקציות טהורות (נבדקות ביחידה) ────────────────────────────────────────

// "נחסם: <טקסט ההודעה>" → "נחסם". שאר הסטטוסים חוזרים כמו שהם.
function absorbStatusKey(status) {
  const s = String(status == null ? '' : status);
  const i = s.indexOf(':');
  return (i === -1 ? s : s.slice(0, i)).trim();
}

function isAbsorbSuccess(status) {
  return ABSORB_SUCCESS_KEYS.indexOf(absorbStatusKey(status)) !== -1;
}

// ת.ז. → ספרות בלבד בלי אפסים מובילים (כך "1111118" == "001111118");
// דרכון → בלי רווחים/מקפים, רישיות אחידות (לא מרופד).
function absorbNormalizeId(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  const compact = s.replace(/[\s-]/g, '');
  if (/^\d+$/.test(compact)) return compact.replace(/^0+/, '') || '0';
  return compact.toUpperCase();
}

// תא-מזהה בגריד: אלפאנומרי באורך 4+. חוסם שורות-כותרת ("ת.ז. / דרכון") ושורות-פייג'ר.
const ABSORB_ID_CELL_RE = /^[0-9A-Za-z][0-9A-Za-z\s-]{3,}$/;

// טהורה. `rows` = מערך של מערכי-תאים (טקסט). עמודה 3 = ת.ז./דרכון (לכידה-01 §4).
// מנרמל את שני הצדדים לפני ההשוואה; שומר על ה-fallback של v3.2 (שורת-נתונים יחידה).
// ‏`count` (אופציונלי) = תווית הספירה של החיפוש, כשער כמו ב-v3.2 (שורות 199-215):
//   ‏0 → "לא נמצא" בלי קשר לשורות שעדיין בגריד (גריד ישן לא ייקרא כתשובה);
//   ‏1 → מותר fallback לשורת-נתונים יחידה; 2+ → רק התאמה מדויקת;
//   null/undefined → התנהגות תואמת-אחורה (fallback מותר, כמו בלי שער).
function analyzeGrid(rows, identity, count) {
  const none = { found: false, matchType: null };
  if (count === 0) return none; // התווית אמרה "0 נמצאו" — אין מה לקרוא מהגריד
  if (!Array.isArray(rows)) return none;
  const target = absorbNormalizeId(identity);
  if (!target) return none;

  let dataRows = 0;
  let exact = false;
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 4) continue;
    const cell = String(row[3] == null ? '' : row[3]).trim();
    if (!ABSORB_ID_CELL_RE.test(cell)) continue;
    dataRows++;
    if (absorbNormalizeId(cell) === target) exact = true;
  }
  if (exact) return { found: true, matchType: 'exact' };
  if (dataRows === 1 && (count == null || count === 1)) return { found: true, matchType: 'single-row-fallback' };
  return none;
}

function absorbFlatCell(value) {
  return String(value == null ? '' : value).replace(/[\t\r\n]+/g, ' ').trim();
}

// TSV להדבקה ישירה לאקסל (טאבים + כותרת), 5 עמודות בכל שורה.
function buildResultsTsv(results) {
  const lines = [ABSORB_TSV_HEADER.join('\t')];
  for (const r of Array.isArray(results) ? results : []) {
    lines.push([r.branch, r.studyType, r.identity, r.status, r.action].map(absorbFlatCell).join('\t'));
  }
  return lines.join('\n');
}

// CSV (מערך-שורות ל-toCsv) — כולל עמודת פירוט, שאין לה מקום ב-TSV הקצר.
function buildResultsCsvRows(results) {
  const rows = [ABSORB_CSV_HEADER.slice()];
  for (const r of Array.isArray(results) ? results : []) {
    rows.push([r.branch, r.studyType, r.identity, r.status, r.detail || '', r.action || '']);
  }
  return rows;
}

function summarizeAbsorbResults(results) {
  const counts = {};
  for (const r of Array.isArray(results) ? results : []) {
    const key = absorbStatusKey(r && r.status) || '—';
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

// דוח "מה נשאר": שורה אופרטיבית לכל תוצאה שאינה הצלחה + סיכום ספירות.
function buildRemainingReport(results) {
  const list = Array.isArray(results) ? results : [];
  const counts = summarizeAbsorbResults(list);
  const lines = list
    .filter((r) => !isAbsorbSuccess(r && r.status))
    .map((r) => [r.branch, r.studyType, r.identity, r.status, r.action || '—'].map(absorbFlatCell).join(' · '));
  const summary = Object.keys(counts).map((k) => `${k}=${counts[k]}`).join(' · ');
  return { lines, summary, counts };
}

// טהורה: תווית הספירה של החיפוש ("נמצאו N רשומות" — v3.2 שורה 199). מחזירה מספר, או
// null כשאין תווית/אין מספר — כלומר "אין עדות שהחיפוש רץ" (C4).
// M-c: אין fallback ל-"כל מספר בטקסט" — הערך הזה משמש כשער ב-analyzeGrid (#4),
// ומספר אקראי מתוך משפט אחר (מספר עמוד, קוד) היה מכריע "נמצא/לא נמצא" בטעות.
function absorbParseCount(text) {
  const m = /נמצאו\s*(\d+)/.exec(String(text == null ? '' : text).trim());
  return m ? parseInt(m[1], 10) : null;
}

// טהורה (#1b + A2): מה לעשות עם תוצאת החיפוש *המקדים*. דווקא שם "לא נמצא" גורר לחיצת
// "קליטה", ולכן אסור להסיק אותו מחיפוש שלא רץ, מגריד שלא התרענן, ואף לא מתווית-ספירה
// שנשארה מהתלמיד הקודם:
//   ‏executed=false                       → אין עדות שהחיפוש רץ (כולל res.ok=false) → 'error';
//   ‏refreshed=true                       → אזור-התוצאות נבנה מחדש (תווית+גריד) → 'analyze';
//   ‏countFresh!==true                    → אין עדות שהתווית שייכת לחיפוש הזה → 'error';
//   ‏countFresh && count===0              → התווית התרעננה ואמרה 0 → תוצאה ריקה לגיטימית;
//   ‏countFresh && count>=1 && !refreshed → התווית מדווחת תוצאות אך הגריד ישן → 'retry';
//   ‏count==null                          → אין מספר לקרוא → 'error'.
// ‏A2 (למה countFresh הכרחי): גריד של GridView עם אפס שורות **אינו מרונדר כלל**, ולכן
// "אין גריד" אינו יכול לשמש עדות. בלי עד-טריות על lblCountSearch (שתמיד מרונדר),
// "נמצאו 0" ישן היה מכריע "לא נמצא" ולוחץ "קליטה" לתלמיד שאולי כבר קיים.
// אתרי האימות (אחרי קליטה / אחרי שמירת תלמיד חדש) אינם משתמשים בזה: שם "לא נמצא"
// מייצר לכל היותר שורת "לא אומת בגריד", ולא פעולה נוספת באתר.
function absorbPrecheckDecision(res) {
  if (!res || typeof res !== 'object' || Array.isArray(res)) return 'error';
  if (!res.executed) return 'error';
  if (res.refreshed) return 'analyze';
  if (res.countFresh !== true) return 'error';
  if (res.count === 0) return 'analyze';
  if (typeof res.count === 'number' && Number.isFinite(res.count) && res.count >= 1) return 'retry';
  return 'error';
}

// טהורה (#5): רישום תוצאה חייב להיות אידמפוטנטי לכל שורה בתור. אחרי timeout+retry
// הניסיון השני מגיע לשורה שכבר נרשמה; רישום שני היה מקדם את הסמן פעמיים ומדלג על
// התלמיד הבא בשקט (בלי תוצאה ובלי שורה בדוח "מה נשאר").
function absorbShouldRecord(lastRecordedIdx, idx) {
  if (typeof idx !== 'number' || !Number.isFinite(idx) || idx < 0) return false;
  const last = typeof lastRecordedIdx === 'number' && Number.isFinite(lastRecordedIdx) ? lastRecordedIdx : -1;
  return idx > last;
}

// טהורה (#1): מה לשחזר במצב-הניווט אחרי ניווט שנכשל. מצב קודם עם סניף → מוחזר כמות
// שהוא; אין סניף קודם → null, כלומר "לנקות" — כדי שלא יישאר currentBranch שנכתב
// בשביל ניווט שמעולם לא הגיע ליעד (getPage בדף סוג-לימוד קורא ממנו את הסניף).
function absorbNavStateRestore(prev) {
  if (!prev || typeof prev !== 'object' || Array.isArray(prev)) return null;
  return prev.currentBranch ? prev : null;
}

// טהורה (W1/W2, בדיקה רטובה 10.9.2026): האם מותר לסמוך על הסניף השמור ב-nav state כ"אנחנו
// בסניף הזה". רק provenance 'h1' — נקרא מ-h1 של דף מוסד בטאב הזה ושום ניווט לא דרס אותו
// מאז — עם סניף תואם (אחרי ריפוד). 'pending' = gotoBranch כתב לפני ירי שטרם אומת (ואולי
// נבלע — F2: קליק-עץ מדף סוג-לימוד לא אמין) → לא; 'stored'/null (מצב ישן) → לא.
function absorbStoredBranchTrusted(nav, branch) {
  if (!nav || typeof nav !== 'object' || Array.isArray(nav)) return false;
  if (nav.branchSource !== 'h1' || !nav.currentBranch) return false;
  const pad = (v) => String(v == null ? '' : v).trim().padStart(2, '0');
  return pad(nav.currentBranch) === pad(branch);
}

// טהורה (C1, סקירת-בטיחות 1b): ‏'h1' אומר "דף-המוסד האחרון שנראה בטאב"; "דף סוג-הלימוד שמולנו
// שייך לאותו מוסד" נכון רק בניווט-קדימה. אחרי Back של הדפדפן (מוסד 00 → סוג-לימוד → עץ →
// מוסד 16 → Back לסוג-הלימוד) ה-nav אומר 16 אך הדף של 00. ה-referrer של דף סוג-לימוד שהגיע
// מגריד המוסד הוא URL דף-המוסד (גם אחרי 302; ניווט-היסטוריה שומר את המקורי) — InstituteID
// אחר מהשמור = סתירה → true (הקורא מנווט מחדש). referrer ריק / לא דף-מוסד / אין id שמור →
// אין מסקנה → false (ההתנהגות הקיימת; אפס ניווט מיותר במקרה הרגיל).
function absorbReferrerMismatch(referrer, instituteId) {
  try {
    const refId = parseInstituteId(referrer);
    const own = String(instituteId == null ? '' : instituteId).trim();
    return !!refId && !!own && String(refId) !== own;
  } catch (e) {
    return false;
  }
}

// טהורה (W2 §4): "אותו ניווט שכבר נכשל" = אותה חתימת-דף (DOM בלבד) + אותו יעד. אחרי
// המשך-במקום אחד של כלב-השומר (B1) ניסיון זהה לא חוזר על עוד 15 שניות — הקורא רושם
// "שגיאה" עם הוראה ידנית וממשיך. `branch` ברשומה הוא קוד סניף, או "study:<קוד>" למעבר
// מוסד→סוג-לימוד (אותו מנגנון, יעד אחר).
function absorbSameNavFailure(record, signature, branch) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return false;
  if (!record.signature || !record.branch) return false;
  return record.signature === signature && String(record.branch) === String(branch == null ? '' : branch);
}

// טהורה (M5): האם תור שמור ישן מדי ל-resume אוטומטי. חותמת חסרה/פגומה → לא ישן
// (לא חוסמים המשך של תור שנשמר בגרסה בלי חותמת).
function absorbQueueIsStale(startedAt, now, maxAgeMs) {
  const t0 = Date.parse(startedAt);
  if (!startedAt || Number.isNaN(t0)) return false;
  const nowMs = now instanceof Date ? now.getTime() : (typeof now === 'number' ? now : Date.parse(now));
  if (Number.isNaN(nowMs)) return false;
  const max = typeof maxAgeMs === 'number' ? maxAgeMs : ABSORB_MAX_QUEUE_AGE_MS;
  return nowMs - t0 > max;
}

// טהורה (M2): מקור אחד לרשומת-תוצאה. ריפוד אפסים לת.ז., דרכון כמות-שהוא (מקוצץ רווחים).
function makeAbsorbResult(task, status, detail, action) {
  const t = task || {};
  const identity = t.idType === 'tz' ? padId9(t.identity) : String(t.identity == null ? '' : t.identity).trim();
  return {
    line: t.line, branch: t.branch, studyType: t.studyType, idType: t.idType, identity,
    status, detail: detail || '', action: action || '',
  };
}

// טהורה: href של LinkButton. תומכת גם ב-__doPostBack ישיר וגם ב-WebForm_DoPostBackWithOptions
// (כך נבנים LinkButton1 בקליטה ו-btnSave בתלמיד-חדש — לכידה-02 §3 / לכידה-03 §2).
function absorbParsePostbackFromHref(href) {
  const direct = parsePostbackHref(href);
  if (direct) return { target: direct.target, arg: direct.arg, group: '', validate: false };
  const m = /WebForm_PostBackOptions\(\s*"([^"]*)"\s*,\s*"([^"]*)"\s*,\s*(true|false)\s*,\s*"([^"]*)"/.exec(String(href || ''));
  if (m) return { target: m[1], arg: m[2], group: m[4], validate: m[3] === 'true' };
  return null;
}

// ─── עצירה (sessionStorage — שורד reload; v3.2: STOP_KEY) ───────────────────

function absorbIsStopped() {
  try { return sessionStorage.getItem(ABSORB_STOP_KEY) === '1'; } catch (e) { return false; }
}

function requestAbsorbStop() {
  try { sessionStorage.setItem(ABSORB_STOP_KEY, '1'); } catch (e) { /* אצווה לא נתקעת */ }
  log('⛔ בקשת עצירה');
}

function clearAbsorbStop() {
  try { sessionStorage.removeItem(ABSORB_STOP_KEY); } catch (e) { /* אצווה לא נתקעת */ }
}

function absorbStopError(where) { return new Error(ABSORB_STOP_PREFIX + where); }
function isAbsorbStopError(err) {
  return !!err && typeof err.message === 'string' && err.message.indexOf(ABSORB_STOP_PREFIX) === 0;
}

function absorbCancelError(where) { return new Error(ABSORB_CANCEL_PREFIX + where); }
function isAbsorbCancelError(err) {
  return !!err && typeof err.message === 'string' && err.message.indexOf(ABSORB_CANCEL_PREFIX) === 0;
}

// ─── ביטול ניסיון שהוחלף (C3) ────────────────────────────────────────────────
// ‏absorbWithTimeout רק *מפסיק להמתין* — הניסיון הראשון ממשיך לרוץ ועלול לירות
// postback לתוך דף שהניסיון השני כבר מנהל. כל ניסיון מקבל "דור"; כשמתחיל ניסיון חדש
// (או ריצה/עצירה) הדור עולה, וכל גבול-שלב של הניסיון הישן זורק ומת שם.
let absorbGeneration = 0;

function absorbNextGeneration() { absorbGeneration++; return absorbGeneration; }
function absorbCurrentGeneration() { return absorbGeneration; }

// נקודת-בדיקה בכל גבול-שלב. `gen` (אופציונלי) = דור הניסיון הקורא.
function checkStop(where, gen) {
  if (typeof gen === 'number' && gen !== absorbGeneration) throw absorbCancelError(where);
  if (absorbIsStopped()) throw absorbStopError(where);
}

async function sleepCheckStop(ms, gen) {
  let left = ms;
  while (left > 0) {
    checkStop('sleep', gen);
    const step = Math.min(100, left);
    await sleep(step);
    left -= step;
  }
  checkStop('sleep', gen);
}

// ─── מצב התור (resume אחרי ניווט מלא) ───────────────────────────────────────

let absorbQueue = [];
let absorbResults = [];
let absorbCurIdx = 0;
let absorbRunning = false;
let absorbStartedAt = null;
let absorbHooks = {};
let absorbJustSavedNewStudent = null;
let absorbLastRecordedIdx = -1; // #5: השורה האחרונה שנרשמה לה תוצאה (מונע רישום כפול)

function absorbSetHooks(hooks) { absorbHooks = hooks || {}; }
function absorbGetResults() { return absorbResults.slice(); }
function absorbGetProgress() { return { curIdx: absorbCurIdx, total: absorbQueue.length }; }
function absorbIsRunning() { return absorbRunning; }

function saveAbsorbState(extra) {
  const state = {
    queue: absorbQueue, results: absorbResults, curIdx: absorbCurIdx,
    startedAt: absorbStartedAt || new Date().toISOString(),
  };
  if (extra) Object.assign(state, extra);
  try { sessionStorage.setItem(ABSORB_QUEUE_KEY, JSON.stringify(state)); } catch (e) { log('[מצב] שמירה נכשלה: ' + (e && e.message)); }
}

function loadAbsorbState() {
  try {
    const raw = sessionStorage.getItem(ABSORB_QUEUE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (e) {
    return null;
  }
}

function clearAbsorbState() {
  try {
    sessionStorage.removeItem(ABSORB_QUEUE_KEY);
    sessionStorage.removeItem(ABSORB_ATTEMPT_KEY);
  } catch (e) { /* אצווה לא נתקעת */ }
}

// מונה ניסיונות-resume לאותו תלמיד — שומר מפני לולאת ניווט אינסופית (הבאג של v3.2).
function absorbBumpAttempts(idx) {
  let rec = { idx: -1, count: 0 };
  try {
    const raw = sessionStorage.getItem(ABSORB_ATTEMPT_KEY);
    if (raw) rec = JSON.parse(raw) || rec;
  } catch (e) { /* ברירת מחדל */ }
  rec = rec.idx === idx ? { idx, count: (rec.count || 0) + 1 } : { idx, count: 1 };
  try { sessionStorage.setItem(ABSORB_ATTEMPT_KEY, JSON.stringify(rec)); } catch (e) { /* noop */ }
  return rec.count;
}

// ─── עוזרי DOM ──────────────────────────────────────────────────────────────

// ‏B2: כתיבה לשדה היא פוטנציאלית postback (AutoPostBack על change). לכן היא כפופה
// לאותו סדר קשיח כמו כל postback (global-constraints): רושמים את ההמתנה **קודם**,
// ורק אז — מ-setTimeout(…,0) — מציבים את הערך ומשגרים את האירועים. מחזיר את ההמתנה;
// שדה שאינו AutoPostBack פשוט יחזיר {ok:true, started:false} אחרי startTimeoutMs.
// ‏opts: { select:true } = <select> (בלי אירוע blur), ‏opts.opts = פרמטרים ל-waitPRM.
const ABSORB_FIELD_WAIT = { startTimeoutMs: 400, totalTimeoutMs: 8000 };
const ABSORB_SELECT_WAIT = { startTimeoutMs: 1200, totalTimeoutMs: 10000 };

function absorbSetAndWait(el, value, opts) {
  const o = opts || {};
  const wait = waitPRM(o.opts || (o.select ? ABSORB_SELECT_WAIT : ABSORB_FIELD_WAIT)); // (1) נרשם קודם
  setTimeout(() => { // (2) נדחה — ה-handlers כבר רשומים כשה-postback (אם יש) מתחיל
    try {
      el.value = value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
      if (!o.select) el.dispatchEvent(new Event('blur', { bubbles: true }));
    } catch (e) {
      log('[שדה] כתיבה נכשלה: ' + (e && e.message)); // אצווה לא נתקעת
    }
  }, 0);
  return wait;
}

// ‏B4: בחירה ב-<select> עם אימות שהאופציה קיימת *ולפני* הכתיבה, ושהערך אכן נתפס
// אחריה. מחזיר {ok:true} או {ok:false, reason} — הקורא מדווח "שגיאה" ולא שומר.
async function absorbSelectOption(el, value, label, display) {
  const shown = display || value;
  const options = Array.from((el && el.options) || []);
  if (!options.some((o) => o.value === value)) {
    return { ok: false, reason: `הערך "${shown}" בעמודת "${label}" (קוד ${value}) לא קיים ברשימת האתר` };
  }
  await absorbSetAndWait(el, value, { select: true });
  if (el.value !== value) {
    return { ok: false, reason: `בחירת "${shown}" בעמודת "${label}" נכשלה` };
  }
  return { ok: true };
}

// כל postback עובר דרך prm.js: או firePostback (יש target ב-href), או waitPRM שנרשם
// *לפני* לחיצה שנדחית ל-setTimeout(0) — אותו סדר קשיח (global-constraints).
function absorbFireElement(el, opts) {
  const href = (el && typeof el.getAttribute === 'function' && el.getAttribute('href')) || '';
  const pb = absorbParsePostbackFromHref(href);
  if (pb && pb.target) return firePostback(pb.target, pb.arg, opts);
  const wait = waitPRM(opts);
  setTimeout(() => {
    try { el.click(); } catch (e) { log('[postback] כשל בלחיצה: ' + (e && e.message)); }
  }, 0);
  return wait;
}

// מריץ את ולידטורי הצד-לקוח של הקבוצה במקום WebForm_DoPostBackWithOptions (שאותו
// עוקפים כדי לירות דרך firePostback). מחזיר {ok:true} כשאין ולידטורים בדף.
function absorbRunClientValidation(group) {
  try {
    if (typeof window === 'undefined' || typeof window.Page_ClientValidate !== 'function') return { ok: true, messages: [] };
    if (window.Page_ClientValidate(group || '')) return { ok: true, messages: [] };
    // I1: Page_ClientValidate שנכשל משאיר Page_BlockSubmit=true. ASP.NET מנקה את הדגל רק
    // בתוך ValidatorCommonOnSubmit (שביטל את השליחה) — אנחנו עוקפים אותו, ולכן ה-postback
    // *הבא* (סגירת המודאל / החיפוש של התלמיד הבא) היה נבלע בשקט. מנקים בעצמנו.
    try { window.Page_BlockSubmit = false; } catch (e) { /* אצווה לא נתקעת */ }
    return { ok: false, messages: absorbCollectValidationMessages(group) };
  } catch (e) {
    return { ok: true, messages: [] };
  }
}

function absorbCollectValidationMessages(group) {
  const out = [];
  try {
    const validators = (typeof window !== 'undefined' && window.Page_Validators) || [];
    for (const v of validators) {
      if (!v || v.isvalid !== false) continue;
      if (group && v.validationgroup && v.validationgroup !== group) continue;
      const txt = String(v.errormessage || v.textContent || '').trim();
      if (txt) out.push(txt.slice(0, 120));
    }
  } catch (e) { /* ממשיכים לסריקת ה-DOM */ }
  if (!out.length) {
    try {
      const nodes = document.querySelectorAll('[id*="lblError"],[id*="lblMessage"],[class*="error"],[class*="validator"]');
      for (const el of Array.from(nodes)) {
        const txt = (el.textContent || '').trim();
        if (txt && isVisible(el)) out.push(txt.slice(0, 120));
      }
    } catch (e) { /* אין מה להוסיף */ }
  }
  return out.slice(0, 3);
}

// לכידה-02 §1: טאב 2 = "רשימת תלמידים" — שם יושבים החיפוש והגריד.
function absorbActivateStudentsTab() {
  try {
    if (typeof window === 'undefined' || typeof window.$find !== 'function') return false;
    const tabs = window.$find(ABSORB_IDS.tabContainer);
    if (tabs && typeof tabs.set_activeTabIndex === 'function' && tabs.get_activeTabIndex() !== 2) {
      tabs.set_activeTabIndex(2);
      return true;
    }
  } catch (e) { /* לא קריטי — הפקדים בדרך כלל כבר ב-DOM */ }
  return false;
}

// C4 + A2: מסמנים את אזור-התוצאות כ"ישן" *לפני* כל חיפוש. postback אמיתי מחליף את
// תוכן ה-UpdatePanel (ואיתו את האלמנטים) — ולכן היעדר הסימון אחרי החיפוש הוא עדות
// שהאזור באמת נבנה מחדש. כל עוד הסימון קיים על הגריד, readAbsorbGridRows מחזיר ריק.
// ‏A2: הסימון חייב להיות גם על lblCountSearch — גריד עם אפס שורות **אינו מרונדר בכלל**
// (המצב הנפוץ ביותר: חיפוש שלא מצא), ואז "אין גריד" נקרא בטעות כ"התרענן" והשומר כובה.
function absorbMarkElStale(el) {
  try {
    if (el && typeof el.setAttribute === 'function') el.setAttribute(ABSORB_GRID_STALE_ATTR, '1');
  } catch (e) { /* אצווה לא נתקעת */ }
}

function absorbElIsStale(el) {
  try {
    return !!(el && typeof el.getAttribute === 'function' && el.getAttribute(ABSORB_GRID_STALE_ATTR) === '1');
  } catch (e) {
    return false;
  }
}

function absorbMarkSearchStale() {
  absorbMarkElStale($el(ABSORB_IDS.grid));
  absorbMarkElStale($el(ABSORB_IDS.countLabel));
}

function absorbGridIsStale() {
  return absorbElIsStale($el(ABSORB_IDS.grid));
}

// עדות-טריות אחרי חיפוש. ‏`refreshed` = מה שאנחנו קוראים עכשיו (תווית + גריד) שייך
// לחיפוש הזה: התווית טרייה, וגם הגריד — אם הוא בכלל מרונדר.
function absorbSearchFreshness() {
  const countEl = $el(ABSORB_IDS.countLabel);
  const gridEl = $el(ABSORB_IDS.grid);
  const countPresent = !!countEl;
  const countFresh = countPresent && !absorbElIsStale(countEl);
  const gridPresent = !!gridEl;
  const gridFresh = gridPresent && !absorbElIsStale(gridEl);
  return {
    countPresent, countFresh, gridPresent, gridFresh,
    refreshed: countFresh && (gridPresent ? gridFresh : true),
  };
}

function readAbsorbGridRows() {
  const grid = $el(ABSORB_IDS.grid);
  if (!grid || typeof grid.querySelectorAll !== 'function') return [];
  if (absorbGridIsStale()) return []; // הגריד לא התרענן מאז החיפוש הקודם — אין ממה לקרוא
  return Array.from(grid.querySelectorAll('tr')).map(
    (tr) => Array.from(tr.querySelectorAll('td')).map((td) => (td.textContent || '').trim())
  );
}

function readAbsorbCount() {
  const el = $el(ABSORB_IDS.countLabel);
  return el ? (el.textContent || '').trim() : '';
}

// ניסיון חיפוש יחיד. מחזיר {ok, started, executed, refreshed, countFresh, countText, count}.
async function absorbSearchOnce(input, btn, value, gen) {
  absorbMarkSearchStale();
  await absorbSetAndWait(input, value); // B2: סדר קשיח גם לכתיבה בשדה
  await sleepCheckStop(150, gen);
  const res = await absorbFireElement(btn, { startTimeoutMs: 3000, totalTimeoutMs: 20000 });
  await sleepCheckStop(350, gen);
  const countText = readAbsorbCount();
  const count = absorbParseCount(countText);
  const started = !!(res && res.started);
  const ok = !!(res && res.ok);
  const fresh = absorbSearchFreshness();
  const refreshed = fresh.refreshed;
  // עדות שהחיפוש באמת רץ (C4): בקשה שהתחילה, הצליחה, ומשהו באזור-התוצאות נבנה מחדש.
  // ‏#4(b): הסימון *לא* מוסר כאן. גריד שלא התרענן נשאר "ישן" ו-readAbsorbGridRows
  // מחזיר עבורו ריק — כך שורה שנשארה מהתלמיד הקודם לא תיקרא כ"כבר קיים" (הפלה שקטה).
  // ‏#1a: גם ok חייב להיות אמת. waitPRM מחזיר {ok:false, started:true} בשגיאת PRM או
  // ב-timeout — MS AJAX לא החיל עדכון, ולכן תווית-הספירה עדיין של התלמיד הקודם;
  // בלי השער הזה חיפוש שנכשל היה נחשב "רץ" ומכריע "לא נמצא" מול גריד ותווית ישנים.
  // ‏A2: "לא תווית טרייה ולא גריד טרי" = אין שום עדות → ניסיון חוזר, ואז "שגיאה".
  const executed = started && ok && (fresh.countFresh || fresh.gridFresh);
  log(`[חיפוש] ${maskId(value)} → ${countText || '(ללא תווית ספירה)'} · started=${started} · ok=${ok} · countFresh=${fresh.countFresh} · gridFresh=${fresh.gridFresh} · refreshed=${refreshed} · executed=${executed}`);
  return {
    ok, started, executed, refreshed, countFresh: fresh.countFresh,
    countText, count, reason: res && res.reason,
  };
}

// C4: חיפוש עם עדות-ביצוע. לחיצה שנבלעה (started=false) היא כשל בר-ניסיון-חוזר —
// מנסים פעם אחת נוספת, ורק אז מחזירים {executed:false} כדי שהקורא ידווח "שגיאה".
async function absorbSearch(input, btn, value, gen) {
  let res = await absorbSearchOnce(input, btn, value, gen);
  if (res.executed) return res;
  log('[חיפוש] אין עדות שהחיפוש רץ — ניסיון נוסף');
  await sleepCheckStop(500, gen);
  res = await absorbSearchOnce(input, btn, value, gen);
  if (!res.executed) log('[חיפוש] גם הניסיון השני לא הופעל');
  return res;
}

const ABSORB_SEARCH_FAILED_ACTION = 'החיפוש לא הופעל — בדוק את הדף ונסה שוב';
const ABSORB_GRID_STALE_ACTION = 'החיפוש לא רענן את הגריד — בדוק ידנית אם התלמיד כבר קיים';

function absorbSearchFailReason(res) {
  if (!res) return 'החיפוש לא הופעל';
  if (!res.started) return 'לחיצת החיפוש לא הפעילה בקשה לשרת' + (res.reason ? ` (${res.reason})` : '');
  // ‏#1a: started=true אך ok=false — שגיאת PRM או timeout; השרת לא החזיר עדכון לדף.
  if (!res.ok) return 'החיפוש נכשל או פג-זמן בשרת' + (res.reason ? ` (${res.reason})` : '');
  // ‏A2: התווית שעל המסך נשארה מהחיפוש הקודם — אסור להסיק ממנה "נמצאו 0".
  if (res.countFresh === false) return 'תווית הספירה לא התרעננה — מה שמוצג אינו תוצאת החיפוש הזה' + (res.reason ? ` (${res.reason})` : '');
  return 'החיפוש רץ אך תוצאותיו לא התעדכנו בדף' + (res.reason ? ` (${res.reason})` : '');
}

// ‏A2: תווית-הספירה משמשת כשער ל-analyzeGrid רק כשהיא באמת של החיפוש הזה. תווית ישנה
// → null = "אין שער" (הגריד הטרי לבדו מכריע), ולא מספר שגוי שיפסול התאמה אמיתית.
function absorbCountGate(res) {
  return res && res.countFresh ? res.count : null;
}

// M-f: סגירת חלונית ההודעה + המתנה נכונה. כשהסגירה עברה דרך btnMCancel (postback
// צד-שרת) ממתינים ל-PRM שנרשם לפני הלחיצה, במקום sleep שרירותי שהיה משאיר את
// ה-postback באוויר בזמן שהצעד הבא כבר יורה. extender.hide() אינו postback.
async function absorbHidePopup(gen) {
  const hide = hideMessagePopupAsync();
  if (hide && hide.wait) {
    // M-e: סגירת החלונית היא postback קל — אין סיבה להחזיק את התלמיד עד תקרת ה-15
    // שניות של waitPRM ב-popup.js. ממתינים למוקדם מבין ה-postback לבין התקרה כאן
    // (‏popup.js מחוץ להיקף השינוי, ולכן התקרה נאכפת בצד הקורא). waitPRM לא נדחה.
    await Promise.race([hide.wait, sleep(ABSORB_POPUP_HIDE_MS)]);
    await sleepCheckStop(150, gen);
  }
  // ‏W3: הודעת-הצלחה עם "המשך" בלבד ובלי extender — אין דרך לסגור בלי ללחוץ "המשך", וזה
  // אסור. ממשיכים בכל זאת (האימות מול הגריד הוא מקור-האמת); רושמים כדי שנדע מהבדיקה הרטובה.
  if (hide && !hide.hidden) log('[הודעה] לא נמצאה דרך לסגור את החלונית (בלי ללחוץ "המשך") — ממשיכים');
  return hide;
}

// ‏W3: לוג אחיד להודעת-מערכת — הטקסט ממוסך, הסיווג ותוויות הכפתורים (בלי מזהים) כדי
// שהבדיקה הרטובה תספר לנו מה האתר מציג בפועל.
function absorbLogPopup(where, pop) {
  const buttons = Array.isArray(pop.buttons) ? pop.buttons.join(', ') : '';
  log(`[הודעה] ${where}: ${maskIdsInText(pop.text)} · סוג=${pop.kind || '?'} · כפתורים=[${buttons}]`);
}

async function absorbCloseAcceptModal() {
  try {
    const cancel = $el(ABSORB_IDS.cancelBtn);
    if (!cancel || !isVisible($el(ABSORB_IDS.modal))) return false;
    await absorbFireElement(cancel, { startTimeoutMs: 1500, totalTimeoutMs: 15000 });
    await sleep(300);
    return true;
  } catch (e) {
    log('[מודאל] סגירת חלון הקליטה נכשלה: ' + (e && e.message)); // M-d: לא לבלוע בשקט
    return false;
  }
}

function absorbStartDate() {
  try {
    const v = absorbHooks.getStartDate ? absorbHooks.getStartDate() : '';
    return v ? String(v).trim() : '';
  } catch (e) {
    return '';
  }
}

// ─── ניווט (שלב 1) ───────────────────────────────────────────────────────────

const ABSORB_NAV_FAIL_ACTION = 'נווט ידנית לסניף ולחץ התחל מחדש';

// חתימת-דף להשוואת "לפני/אחרי" — כולל ה-URL, כדי לזהות ניווט מלא שכבר קרה.
function absorbPageSignature() {
  const p = getPage();
  // ‏W2: רק סניף עם ראיה ב-DOM (h1 של דף מוסד) משתתף בחתימה. סניף 'stored'/'pending'
  // משתנה כש*אנחנו* כותבים אותו (gotoBranch לפני ירי) — ואז "החתימה השתנתה" הייתה נקראת
  // בטעות כעדות שהדף התחלף, וניווט שנבלע היה מוכרז כהצלחה.
  const branch = p.branchSource === 'h1' ? p.branch : '';
  return `${p.kind}|${branch || ''}|${p.studyType || ''}|${p.url || ''}`;
}

// ניווט מלא (postback רגיל, לא MS AJAX) לא מפעיל beginRequest, ולכן started=false שם
// אינו ראיה לכישלון. הסימן שכן קיים: הדף מתחיל להיפרק. רושמים מאזין פעם אחת.
let absorbUnloadSeen = false;
let absorbUnloadWatched = false;

function absorbWatchUnload() {
  if (absorbUnloadWatched) return;
  try {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    absorbUnloadWatched = true;
    // ‏B1: הדף באמת מתחיל להיטען מחדש → אין צורך בכלב-השומר של הניווט.
    const mark = () => { absorbUnloadSeen = true; absorbClearNavWatchdog(); };
    // בלי returnValue — מאזין בלבד, לא מציג דיאלוג יציאה למשתמש.
    window.addEventListener('beforeunload', mark, true);
    window.addEventListener('pagehide', mark, true);
    window.addEventListener('unload', mark, true);
  } catch (e) { /* אצווה לא נתקעת */ }
}

// #2: הדגל חייב להתאפס *לפני* כל ניווט. בלי איפוס, pagehide/beforeunload יחיד בחיי
// הדף (למשל חזור/קדימה עם bfcache) הופך כל בדיקת-עדות הבאה ל"הצליח" מיידית → ניווט
// מדומה (ABSORB_NAVIGATED) והריצה ממתינה לטעינת דף שלא תגיע. מחזיר את חתימת-הדף
// שממנה משווים, כדי שהאיפוס והחתימה יילקחו תמיד יחד.
function absorbBeginNavigation() {
  absorbWatchUnload();
  absorbUnloadSeen = false;
  return absorbPageSignature();
}

// ─── B1: כלב-שומר לניווט שהוכרז ולא קרה ─────────────────────────────────────
// ‏runQueue עוצר ומחזיר על ABSORB_NAVIGATED וממתין ל-resume שיגיע עם טעינת הדף. אם
// הפעולה שהוכרזה כניווט מלא מתבררת כ-postback אסינכרוני (NEEDS_CONTEXT על
// ‏btnUpdateStudyType), שום טעינה לא תגיע והריצה קופאת על "מעבד i/N" בלי דוח.
// כאן: אחרי ~15 שניות בלי unload ובלי שינוי בחתימת-הדף — ממשיכים במקום
// (‏absorbResumeIfPending אידמפוטנטי; אם ריצה כבר מתנהלת הוא פשוט מחזיר false).
const ABSORB_NAV_WATCHDOG_MS = 15000;
let absorbNavWatchdogTimer = null;
// ‏W2 §3/§4: הניווט שהוכרז אחרון — מה לשחזר ב-nav state אם הוא לא יגיע (כלב-השומר ממשיך
// במקום), ומה היעד שלו. נקבע לפני כל ירי ניווט, מתאפס כשהעדות/הכישלון הוכרעו.
let absorbPendingNav = null; // { prevNav, branch, signature }
// ‏W2 §4: ניווט שכלב-השומר תפס שלא הביא טעינת דף — ניסיון זהה (אותו דף, אותו יעד) לא חוזר.
let absorbNavFailure = null; // { signature, branch }

function absorbClearNavWatchdog() {
  if (absorbNavWatchdogTimer !== null) {
    try { clearTimeout(absorbNavWatchdogTimer); } catch (e) { /* noop */ }
    absorbNavWatchdogTimer = null;
  }
}

function absorbArmNavWatchdog() {
  absorbClearNavWatchdog();
  if (typeof setTimeout !== 'function') return;
  absorbWatchUnload();
  const before = absorbPageSignature();
  try { if (absorbHooks.onNavigating) absorbHooks.onNavigating(); } catch (e) { /* אצווה לא נתקעת */ }
  absorbNavWatchdogTimer = setTimeout(() => {
    absorbNavWatchdogTimer = null;
    if (absorbUnloadSeen) return; // הדף באמת מתחלף — ה-resume יקרה אחרי הטעינה
    if (absorbRunning) return; // מישהו כבר ממשיך
    if (absorbPageSignature() !== before) {
      // הדף כן השתנה (postback אסינכרוני) — ההצהרה השמורה לא בהכרח שקרית; בדף מוסד getPage
      // כבר קבע אמת מה-h1, ובדף בלי h1 'pending' נשאר לא-אמין ממילא (מנווטים שוב, לא צורכים).
      log('[ניווט] הדף השתנה בלי טעינה מלאה — ממשיכים במקום');
      absorbPendingNav = null;
    } else {
      log(`[ניווט] לא הגיעה טעינת דף תוך ${Math.round(ABSORB_NAV_WATCHDOG_MS / 1000)} שניות — ממשיכים במקום`);
      // ‏W2 §3: הניווט לא קרה → ההצהרה 'pending' שנכתבה לפניו שקרית. משחזרים את המצב
      // שלפניה (אותו מסלול כמו כישלון-עדות), אחרת ההמשך-במקום היה קורא סניף שמעולם לא
      // הגענו אליו. ‏§4: זוכרים את הכישלון כדי לא לחזור על אותו ניווט 4×15 שניות.
      if (absorbPendingNav) {
        absorbRestoreNavState(absorbPendingNav.prevNav);
        absorbNavFailure = { signature: absorbPendingNav.signature, branch: absorbPendingNav.branch };
        log(`[ניווט] הניווט ל-${absorbPendingNav.branch} מהדף הזה נרשם ככישלון — לא יחזור על עצמו מהדף הזה`);
        absorbPendingNav = null;
      }
    }
    Promise.resolve()
      .then(() => absorbResumeIfPending())
      .catch((e) => log('[ניווט] המשך במקום נכשל: ' + (e && e.message)));
  }, ABSORB_NAV_WATCHDOG_MS);
}

// #1: ניווט שנכשל/נבלע השאיר את מצב-הניווט מצהיר על סניף שמעולם לא הגענו אליו
// (‏gotoBranch כותב currentBranch לפני הירי). בדף סוג-לימוד זה המקור *היחיד* לסניף,
// ולכן המשימה הבאה הייתה "מתאימה" לדף הלא-נכון ונקלטת לסניף שגוי. משחזרים.
// M-c: הלוג נכתב רק כשבאמת שוחזר/נוקה סניף. מצב ריק שנשאר ריק (טאב חדש שעוד לא ביקר
// בדף מוסד) אינו "שחזור" ואינו ראוי לשורת-לוג מטעה.
// ‏W2 §3: זו נקודת-השחזור היחידה — כישלון-עדות, מסלול המוסד וכלב-השומר (המשך-במקום)
// עוברים כולם דרכה, כך ש-'pending' של ניווט שלא קרה לעולם לא נשאר ב-nav state.
function absorbRestoreNavState(prev) {
  const restore = absorbNavStateRestore(prev);
  if (restore) {
    saveNavState(restore);
    log(`[ניווט] הניווט לא אומת — מצב-הניווט שוחזר לסניף ${restore.currentBranch} (מקור: ${restore.branchSource || 'ללא'})`);
    return;
  }
  const cur = loadNavState();
  if (cur && cur.currentBranch) {
    clearNavState();
    log('[ניווט] הניווט לא אומת — מצב-הניווט נוקה (לא היה סניף קודם)');
  }
}

// C1: עדות שהניווט באמת קרה. waitPRM מחזיר {ok:true} גם כששום דבר לא נורה, ולכן
// "ok" לבדו אינו ראיה — דורשים started===true, או שהדף מתחלף/מתחיל להיפרק בפועל.
async function absorbNavigationEvidence(res, signatureBefore, what) {
  if (res && res.ok === false) return { ok: false, reason: res.reason || `${what} נכשל` };
  // ‏W4 §8: ניווט לפי URL (location.href) הוא ניווט מלא שיקרה — אין PRM ואין beginRequest
  // לחכות להם, הדף מתחיל להיפרק. כלב-השומר (B1) נשאר כרשת-ביטחון אם בכל זאת לא.
  if (res && res.method === 'url') return { ok: true };
  if (res && res.started === true) return { ok: true };
  const t0 = Date.now();
  while (Date.now() - t0 < ABSORB_NAV_EVIDENCE_MS) {
    if (absorbUnloadSeen) return { ok: true };
    if (absorbPageSignature() !== signatureBefore) return { ok: true };
    await sleep(200);
  }
  return { ok: false, reason: `${what}: לא התחילה בקשה לשרת והדף לא השתנה` };
}

// ניווט מלא: הדף ייטען מחדש ולכן שומרים את מצב ההמשך *לפני* הקריאה (navigate.js §gotoBranch).
// מחזיר {ok:false, reason} גם כשהלחיצה נבלעה — אחרת הקורא היה מדווח "ניווט" ומחכה
// לטעינת דף שלא תגיע (C1: הריצה נתקעת בלי תוצאות ובלי דוח).
async function absorbNavigateToBranch(branch, gen) {
  // ‏#3: ניסיון שהוחלף (timeout+retry) או שבוטל (עצירה/ריצה חדשה) לא נוגע בדף ולא
  // בסטייט: לא saveAbsorbState שידרוס את הסנאפשוט החי, ולא ירי ניווט לתוך דף
  // שהניסיון הפעיל כבר מנהל. מחזיר cancelled כדי שהקורא ימות בגבול-השלב הבא.
  if (typeof gen === 'number' && gen !== absorbCurrentGeneration()) {
    log('[ניווט] ניסיון שבוטל ביקש ניווט — לא נוגעים בדף');
    return { ok: false, cancelled: true, reason: 'הניסיון בוטל (ניסיון חדש כבר רץ)' };
  }
  saveAbsorbState();
  const prevNav = loadNavState(); // #1: נלכד *לפני* ש-gotoBranch כותב currentBranch/pending
  const before = absorbBeginNavigation();
  // ‏W2 §4: אותו ניווט (אותו דף, אותו סניף-יעד) שכלב-השומר כבר תפס שלא הביא טעינת דף —
  // לא חוזרים עליו (F2: 4×15 שניות). שגיאה עם הוראה ידנית, והאצווה ממשיכה.
  if (absorbSameNavFailure(absorbNavFailure, before, branch)) {
    log(`[ניווט] הניווט לסניף ${branch} מהדף הזה כבר נכשל — לא מנסים שוב`);
    return { ok: false, repeated: true, reason: `הניווט לסניף ${branch} מהדף הזה לא הביא טעינת דף`, action: absorbNavFailAction(branch) };
  }
  absorbPendingNav = { prevNav, branch, signature: before }; // W2 §3: לשחזור אם הטעינה לא תגיע
  const res = await gotoBranch(branch);
  const how = res && res.method === 'url'
    ? (res.hop ? `URL — קפיצה לדף מוסד ידוע (${res.via})` : `URL ישיר (${res.via})`)
    : (res && res.method === 'tree' ? 'עץ-הצד (postback)' : 'לא נורה');
  log(`[ניווט] סניף ${branch} · שיטה: ${how}`);
  const evidence = await absorbNavigationEvidence(res, before, `ניווט לסניף ${branch}`);
  if (!evidence.ok) {
    absorbRestoreNavState(prevNav);
    absorbPendingNav = null;
  }
  return evidence;
}

function absorbNavFailAction(branch) {
  return `לא ניתן לנווט לסניף ${branch} מהדף הזה — עבור ידנית לדף המוסד של הסניף ולחץ התחל`;
}

async function absorbEnsureStudyTypePage(task, gen) {
  const branch = String(task.branch).padStart(2, '0');
  const studyType = String(task.studyType);
  const page = getPage();
  const nav = loadNavState();

  if (page.kind === 'studyType' && page.branch === branch && page.studyType === studyType) {
    // ‏W1+W2: בדף סוג-לימוד אין סניף ב-DOM — `page.branch` הוא הצהרה מ-sessionStorage.
    // המסלול המהיר מותר רק כשה-provenance שלה 'h1' (נקראה מ-h1 של דף מוסד בטאב הזה, ושום
    // ניווט לא דרס אותה מאז). 'pending' = gotoBranch כתב לפני ירי שאולי נבלע (F2: קליק-עץ
    // מדף סוג-לימוד לא אמין) — באצווה רב-סניפית זה היה קולט לסניף שגוי עם "נקלט" ירוק.
    // ‏W1: תחילת-ריצה כבר לא מוחקת את המצב, ולכן משתמש שכבר עומד על הדף הנכון (F6: הזרימה
    // עצמה 2–6 שניות) לא נשלח לסיבוב-ניווט של 15 שניות.
    // ‏C1 (1b): גם 'h1' תקף רק לניווט-קדימה — אחרי Back של הדפדפן הדף שמולנו עלול להיות של
    // המוסד הקודם. ה-referrer (דף-המוסד שממנו הגענו) מול nav.instituteId חושף זאת; ריק = אין מסקנה.
    let referrer = '';
    try { referrer = (typeof document !== 'undefined' && document.referrer) || ''; } catch (e) { referrer = ''; }
    if (!absorbStoredBranchTrusted(nav, branch)) {
      log(`[ניווט] דף סוג-לימוד ${studyType}, אך הסניף השמור ${branch} אינו מאומת (מקור: ${nav.branchSource || 'ללא'}) — מנווטים מחדש`);
    } else if (absorbReferrerMismatch(referrer, nav.instituteId)) {
      log('[ניווט] הסניף השמור לא תואם לדף המוסד שממנו הגענו — מנווטים מחדש');
    } else {
      return { ok: true, navigated: false };
    }
  }

  // ‏A1: המסלול המהיר הזה מסתמך על "אנחנו כבר בדף המוסד של הסניף הנכון" — ולכן הוא
  // מותר **רק** כשהסניף נקרא מה-h1 של הדף שמולנו (branchSource==='h1'). ‏branch שהגיע
  // מ-sessionStorage הוא הצהרה של ניווט קודם: אם הוא שגוי (ניווט שנבלע / המשתמש ניווט
  // ידנית), נלחץ "עריכה" בדף המוסד הלא-נכון, ננחת בדף סוג-לימוד שאין בו סניף, נקרא שוב
  // את אותו מצב שמור — והתלמיד ייקלט לסניף השגוי עם "נקלט" ירוק. במקרה כזה נופלים
  // לניווט המלא דרך gotoBranch, שקובע את הסניף מחדש.
  if (page.kind === 'institute' && page.branch === branch && page.branchSource === 'h1') {
    log(`[ניווט] דף מוסד ${branch} → סוג לימוד ${studyType}`);
    // I4: btnUpdateStudyType גורר ניווט מלא ל-StudyTypeDetails.aspx. רושמים את הסניף
    // (הדף הבא לא יודע אותו) ואת מצב ההמשך *לפני* הירי — אחרת ה-resume נוחת בלי סניף,
    // מנווט שוב, ושורף ניסיונות עד "דולג" שקרי.
    const prevNav = loadNavState(); // #1: נלכד לפני הכתיבה, לשחזור אם הניווט לא קרה
    // ‏#2: כאן הסניף הגיע מה-h1 של דף המוסד (navigate.js, branchSource==='h1') — אמת
    // מאומתת מול הדף שמולנו, לא הצהרה של gotoBranch. שחזור שמוחק אותו היה גורר
    // ‏gotoBranch מיותר בטעינה הבאה (ושורף ניסיונות-resume) גם כשהניווט פשוט היה איטי
    // מ-ABSORB_NAV_EVIDENCE_MS. לכן משחזרים את המצב הקודם *עם* הסניף המאומת (ו-provenance
    // 'h1' — W1: זה מה שמצדיק את המסלול המהיר בדף סוג-הלימוד שננחת בו); מסלול gotoBranch
    // נשאר בשחזור מלא.
    const restoreNav = Object.assign({}, prevNav, { currentBranch: branch, branchSource: 'h1' });
    saveNavState(restoreNav);
    saveAbsorbState();
    const before = absorbBeginNavigation();
    // ‏W2 §4: המעבר לסוג-הלימוד מהדף הזה כבר "לא הביא טעינה" פעם אחת (כלב-השומר) — לא חוזרים.
    const studyTarget = `study:${studyType}`;
    if (absorbSameNavFailure(absorbNavFailure, before, studyTarget)) {
      log(`[ניווט] המעבר לסוג לימוד ${studyType} מדף המוסד כבר נכשל — לא מנסים שוב`);
      return {
        ok: false, navigated: false, repeated: true,
        reason: `המעבר לסוג לימוד ${studyType} מדף המוסד לא הביא טעינת דף`,
        action: `פתח ידנית את סוג הלימוד ${studyType} (טאב "סוגי לימוד למוסד" → השורה → עריכה) ולחץ התחל`,
      };
    }
    absorbPendingNav = { prevNav: restoreNav, branch: studyTarget, signature: before }; // W2 §3
    // ‏B5(a): לולאת הפייג'ר בתוך gotoStudyTypeFromInstitute כפופה למודל-הביטול שלנו —
    // ניסיון שהוחלף (דור ישן) או בקשת-עצירה מפסיקים אותה לפני הדפדוף הבא.
    const res = await gotoStudyTypeFromInstitute(studyType, {
      shouldAbort: () => (typeof gen === 'number' && gen !== absorbCurrentGeneration()) || absorbIsStopped(),
    });
    if (res && res.aborted) checkStop('studytype-aborted', gen); // זורק (ביטול/עצירה) ומת כאן
    if (!res || res.ok === false) {
      absorbRestoreNavState(restoreNav); // #2: לא מוחקים סניף שנקרא מה-h1
      absorbPendingNav = null;
      return { ok: false, navigated: false, reason: (res && res.reason) || 'ניווט לסוג הלימוד נכשל' };
    }
    await sleepCheckStop(500, gen);
    const after = getPage();
    if (after.kind === 'studyType' && after.studyType === studyType) {
      absorbPendingNav = null;
      return { ok: true, navigated: false };
    }
    const evidence = await absorbNavigationEvidence(res, before, `ניווט לסוג לימוד ${studyType}`);
    if (!evidence.ok) {
      absorbRestoreNavState(restoreNav); // #2: לא מוחקים סניף שנקרא מה-h1
      absorbPendingNav = null;
      return { ok: false, navigated: false, reason: evidence.reason, action: ABSORB_NAV_FAIL_ACTION };
    }
    // בקשה אמיתית יצאה אך עוד לא נחתנו — ה-resume אחרי טעינת הדף ימשיך מכאן.
    return { ok: true, navigated: true };
  }

  log(`[ניווט] ניווט מלא לסניף ${branch} (דף נוכחי: ${page.kind}${page.branch ? ` · סניף שמור ${page.branch}/${nav.branchSource || 'ללא'}` : ''})`);
  const navRes = await absorbNavigateToBranch(branch, gen);
  if (navRes.cancelled) checkStop('nav-cancelled', gen); // #3: ניסיון שבוטל מת כאן
  if (!navRes.ok) return { ok: false, navigated: false, reason: navRes.reason, action: navRes.action || ABSORB_NAV_FAIL_ACTION };
  return { ok: true, navigated: true };
}

// ─── דף תלמיד-חדש (לכידה-03) ────────────────────────────────────────────────

function absorbNewStudentPageMatches(identity) {
  const el = $el(ABSORB_NEW_IDS.idField);
  const val = el ? String(el.value || '').trim() : '';
  if (!val) return false;
  return absorbNormalizeId(val) === absorbNormalizeId(identity);
}

// ממתין ל-endRequest *או* לניווט מלא לדף תלמיד-חדש (לכידה-03 §1) — המוקדם מביניהם.
// I3: ה-timeout כאן חייב להיות לפחות כתקציב ה-postback (25s/30s). המתנה קצרה יותר
// שלחה אותנו לירות חיפוש-אימות מעל postback שעדיין בטיסה — MS AJAX מבטל אותו בצד-לקוח,
// השרת ממשיך, והאימות קורא גריד ישן. M10: waitPRM לעולם לא נדחה — אין ענף reject.
async function absorbWaitConfirmOutcome(prmWait, budgetMs, gen) {
  let prmResult = null;
  prmWait.then((r) => { prmResult = r || { ok: true }; });
  const timeoutMs = (typeof budgetMs === 'number' ? budgetMs : ABSORB_CONFIRM_BUDGET_MS) + ABSORB_OUTCOME_GRACE_MS;
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    checkStop('confirm-wait', gen);
    if (getPage().kind === 'newStudent') return { kind: 'newStudent' };
    if (prmResult) {
      await sleep(300);
      if (getPage().kind === 'newStudent') return { kind: 'newStudent' };
      return { kind: 'prm', result: prmResult };
    }
    await sleep(150);
  }
  return { kind: 'timeout' };
}

// יוצאים מדף תלמיד-חדש חזרה לסניף, אחרי שהתוצאה כבר נרשמה. אם הניווט לא באמת קרה
// (C1) — לא מכריזים ABSORB_NAVIGATED (שממתין לטעינה שלא תבוא), אלא מעדכנים את השורה
// שנרשמה וממשיכים לתלמיד הבא.
async function absorbLeaveNewStudentPage(task, recorded, gen) {
  // ‏#3: ניסיון שבוטל לא יוצא מהדף בעצמו ולא נוגע בשורה שנרשמה — הדף שייך לניסיון
  // הפעיל. מחזיר ABSORB_CONTINUE (הערך שהקוראים כבר יודעים לטפל בו), בלי שום פעולה.
  if (typeof gen === 'number' && gen !== absorbCurrentGeneration()) {
    log('[תלמיד חדש] ניסיון שבוטל — לא יוצאים מהדף');
    return ABSORB_CONTINUE;
  }
  // ‏W4 §7: מדף תלמיד-חדש עץ-הצד לא מנווט כלל (F2). ‏gotoBranch יוצא מכאן תמיד לפי URL:
  // הסניף במפה → דף המוסד שלו; אחרת → דף-המוסד האחרון הידוע (instituteUrl / seed 00) ומשם
  // העץ ב-resume. הדף הזה אינו 'institute' ולכן מסלול-העץ לא נבחר בו לעולם.
  const nav = await absorbNavigateToBranch(String(task.branch).padStart(2, '0'), gen);
  if (nav.ok) return ABSORB_NAVIGATED;
  if (nav.cancelled) return ABSORB_CONTINUE;
  log(`[ניווט] ${nav.reason}`);
  if (recorded) {
    recorded.detail = [recorded.detail, nav.reason].filter(Boolean).join(' | ');
    recorded.action = nav.action || ABSORB_NAV_FAIL_ACTION;
    saveAbsorbState();
  }
  return ABSORB_CONTINUE;
}

async function absorbHandleNewStudentPage(task, identity, mk, gen, myIdx) {
  log('[תלמיד חדש] נחתנו בדף תלמיד-חדש');
  const ns = task.newStudent || {};
  const birthDate = ns.birthDate || task.birthDate || '';
  const missing = [];
  if (!ns.firstName) missing.push('שם פרטי');
  if (!ns.lastName) missing.push('שם משפחה');
  if (!birthDate) missing.push('תאריך לידה');

  // אין נתונים מלאים → לא שומרים כלום, יוצאים מהדף וממשיכים לתלמיד הבא.
  if (missing.length) {
    log(`[תלמיד חדש] חסרים נתונים (${missing.join(', ')}) — לא שומרים`);
    const res = mk(ABSORB_STATUS.NEW_STUDENT_MISSING, `חסר: ${missing.join(', ')}`,
      `הוסף לשורה עמודות: ${missing.join(', ')} (וגם מגדר/מצב משפחתי אם ברירות-המחדל זכר/נשוי לא נכונות) והרץ שוב`);
    // נרשם *לפני* הניווט המלא, אחרת ייעלם ב-reload. #5: קשור לשורה של הניסיון הזה,
    // כך שניסיון-חוזר אחרי timeout לא ירשום אותה שורה פעם שנייה.
    // ‏#3: רישום שנדחה (דור ישן) = הניסיון הזה בוטל — אסור להמשיך לנווט מכאן.
    if (!absorbRecordResult(res, gen, myIdx)) return ABSORB_CONTINUE;
    return absorbLeaveNewStudentPage(task, res, gen);
  }

  const first = $el(ABSORB_NEW_IDS.firstName);
  const last = $el(ABSORB_NEW_IDS.lastName);
  const birth = $el(ABSORB_NEW_IDS.birthDate);
  if (!first || !last || !birth) {
    return mk(ABSORB_STATUS.ERROR, 'שדות דף תלמיד-חדש לא נמצאו', 'מלא ושמור ידנית בדף התלמיד החדש');
  }

  await absorbSetAndWait(first, ns.firstName);
  await absorbSetAndWait(last, ns.lastName);
  await absorbSetAndWait(birth, birthDate);
  // ‏B4: מגדר/מצב-משפחתי מקבלים את אותה בדיקת-קיום שהארץ מקבלת. ערך שאינו ברשימת
  // האתר היה נבלע בשקט (‏select מתעלם מערך לא-קיים) והתלמיד היה נשמר עם ברירת-המחדל.
  if (ns.gender) {
    const g = $el(ABSORB_NEW_IDS.gender);
    if (g) {
      const r = await absorbSelectOption(g, ns.gender, 'מגדר', ABSORB_GENDER_LABELS[ns.gender]);
      if (!r.ok) return mk(ABSORB_STATUS.ERROR, r.reason, `תקן את עמודת "מגדר" (זכר/נקבה) או בחר ידנית בדף התלמיד החדש`);
    }
  }
  if (ns.familyStatus) {
    const f = $el(ABSORB_NEW_IDS.familyStatus);
    if (f) {
      const r = await absorbSelectOption(f, ns.familyStatus, 'מצב משפחתי', ABSORB_FAMILY_STATUS_LABELS[ns.familyStatus]);
      if (!r.ok) return mk(ABSORB_STATUS.ERROR, r.reason, `תקן את עמודת "מצב משפחתי" (רווק/נשוי/גרוש/אלמן) או בחר ידנית בדף התלמיד החדש`);
    }
  }
  await sleepCheckStop(200, gen);
  checkStop('new-student-before-save', gen);

  const saveBtn = $el(ABSORB_NEW_IDS.saveBtn);
  if (!saveBtn) return mk(ABSORB_STATUS.ERROR, 'כפתור "שמירה" לא נמצא בדף תלמיד-חדש', 'שמור ידנית');

  const pb = absorbParsePostbackFromHref((saveBtn.getAttribute && saveBtn.getAttribute('href')) || '');
  if (pb && pb.validate) {
    const v = absorbRunClientValidation(pb.group);
    if (!v.ok) {
      return mk(ABSORB_STATUS.ERROR, 'ולידציה בדף תלמיד-חדש: ' + (v.messages.join(' | ') || 'שדה לא תקין'),
        'תקן שם פרטי/משפחה (עברית בלבד) ותאריך לידה (גיל 16+), ושמור ידנית');
    }
  }

  // "שמירה" עלולה לגרור ניווט מלא (לכידה-03 §5 — לא נבדק): מסמנים לפני, כדי שה-resume
  // ידע שהתלמיד הזה נשמר זה עתה ויסווג "כבר קיים" כ"נקלט (תלמיד חדש)".
  saveAbsorbState({ pendingSave: { idx: myIdx, identity } });
  log('[תלמיד חדש] שמירה…');
  const wait = absorbFireElement(saveBtn, { startTimeoutMs: 3000, totalTimeoutMs: ABSORB_SAVE_BUDGET_MS });
  await absorbWaitConfirmOutcome(wait, ABSORB_SAVE_BUDGET_MS, gen);
  await sleepCheckStop(400, gen);

  const pop = readMessagePopup();
  let saveDetail = '';
  if (pop) {
    absorbLogPopup('אחרי שמירת תלמיד חדש', pop);
    await absorbHidePopup(gen);
    // ‏W3: הודעת-הצלחה אינפורמטיבית — נסגרה, ממשיכים לאימות. "המשך" עם טקסט אחר = נחסם.
    if (pop.hasContinue && pop.kind !== 'success') {
      return mk(`${ABSORB_STATUS.BLOCKED}: ${pop.text}`, pop.text,
        'המערכת מבקשת אישור "המשך" בשמירת התלמיד — הסקריפט לא מאשר לבד; השלם ידנית');
    }
    saveDetail = pop.text;
    await sleepCheckStop(300, gen);
  }

  if (getPage().kind === 'newStudent') {
    const errs = absorbCollectValidationMessages();
    if (errs.length) return mk(ABSORB_STATUS.ERROR, errs.join(' | '), 'תקן את הפרטים בדף התלמיד החדש ושמור ידנית');
    return mk(ABSORB_STATUS.SAVED_UNVERIFIED, 'נשארנו בדף תלמיד-חדש אחרי "שמירה"', 'בדוק בדף התלמיד אם נשמר, והשלם קליטה ידנית');
  }

  // אם חזרנו לדף סוג-לימוד — אימות מול הגריד (מקור-האמת).
  if (getPage().kind === 'studyType') {
    const input = $el(ABSORB_IDS.searchInput);
    const btn = $el(ABSORB_IDS.searchBtn);
    if (input && btn) {
      const search = await absorbSearch(input, btn, identity, gen);
      if (!search.executed) {
        return mk(ABSORB_STATUS.SAVED_UNVERIFIED, absorbSearchFailReason(search), ABSORB_SEARCH_FAILED_ACTION);
      }
      if (analyzeGrid(readAbsorbGridRows(), identity, absorbCountGate(search)).found) return mk(ABSORB_STATUS.OK_NEW, saveDetail, '');
    }
  }
  return mk(ABSORB_STATUS.SAVED_UNVERIFIED, 'התלמיד נשמר; הקליטה לא אומתה בגריד',
    'ודא ברשימת התלמידים של סוג הלימוד שהתלמיד נקלט');
}

// ─── עיבוד תלמיד יחיד (7 השלבים של הבריף) ───────────────────────────────────

async function processStudent(task, gen) {
  // #5: השורה שהניסיון הזה מטפל בה. הסמן הגלובלי עשוי להתקדם תוך כדי (רישום מוקדם
  // לפני ניווט מלא), ולכן כל רישום נקשר לאינדקס הזה ולא ל-absorbCurIdx של הרגע.
  const myIdx = absorbCurIdx;
  // ריפוד אפסים (1/3): מקור אחד לכל השלושה — חיפוש, מילוי במודאל, אימות בגריד.
  const identity = task.idType === 'tz' ? padId9(task.identity) : String(task.identity).trim();
  const mk = (status, detail, action) => makeAbsorbResult(task, status, detail, action);

  log(`▶ סניף ${task.branch} · סוג ${task.studyType} · ${maskId(identity)} · ${task.idType === 'passport' ? 'דרכון' : 'ת.ז.'}`);
  checkStop('start', gen);

  // נחתנו כבר בדף תלמיד-חדש (resume אחרי ניווט מלא מ-LinkButton1) — לשם ישר.
  if (getPage().kind === 'newStudent') {
    if (absorbNewStudentPageMatches(identity)) return await absorbHandleNewStudentPage(task, identity, mk, gen, myIdx);
    log('[תלמיד חדש] הדף שייך למזהה אחר — יוצאים ממנו');
    const nav = await absorbNavigateToBranch(String(task.branch).padStart(2, '0'), gen);
    if (nav.cancelled) checkStop('nav-cancelled', gen); // #3: ניסיון שבוטל מת כאן
    if (!nav.ok) return mk(ABSORB_STATUS.ERROR, nav.reason, nav.action || ABSORB_NAV_FAIL_ACTION);
    return ABSORB_NAVIGATED;
  }

  // דרישות מוקדמות לדרכון — נבדקות לפני כל postback.
  if (task.idType === 'passport') {
    if (!task.birthDate) return mk(ABSORB_STATUS.ERROR, 'דרכון ללא תאריך לידה', 'הוסף עמודת "תאריך לידה" (DD/MM/YYYY) לשורה זו');
    if (!task.countryValue) return mk(ABSORB_STATUS.ERROR, `ארץ דרכון חסרה/לא מוכרת: "${task.country || 'ריק'}"`, 'תקן את עמודת "ארץ" לשם ארץ מהרשימה');
  }

  // ── שלב 1: הדף הנכון ──────────────────────────────────────────────────────
  const nav = await absorbEnsureStudyTypePage(task, gen);
  if (!nav.ok) return mk(ABSORB_STATUS.ERROR, nav.reason, nav.action || 'בדוק שסוג הלימוד קיים בסניף (ושאינו "סגור"), או בצע ידנית');
  if (nav.navigated) return ABSORB_NAVIGATED; // רק אחרי שיש עדות שהניווט באמת התחיל (C1)
  checkStop('after-nav', gen);
  absorbActivateStudentsTab();
  await sleepCheckStop(300, gen);

  // ── שלב 2: חיפוש מקדים + analyzeGrid ─────────────────────────────────────
  const searchInput = $el(ABSORB_IDS.searchInput);
  const searchBtn = $el(ABSORB_IDS.searchBtn);
  if (!searchInput || !searchBtn) {
    return mk(ABSORB_STATUS.ERROR, 'שדה/כפתור החיפוש ברשימת התלמידים לא נמצאו', 'פתח את הטאב "רשימת תלמידים" ורענן; ייתכן שאין הרשאה');
  }
  let pre = await absorbSearch(searchInput, searchBtn, identity, gen); // ריפוד (2/3)
  // ‏#1b: בחיפוש המקדים "לא נמצא" גורר לחיצת "קליטה", ולכן אסור להסיק אותו מחיפוש
  // שלא רץ (C4) ואף לא מגריד שלא התרענן בזמן שהתווית מדווחת תוצאות (התווית עשויה
  // להיות של התלמיד הקודם). ניסיון חוזר אחד, ואז "שגיאה" מפורשת — לא קליטה שנייה.
  let decision = absorbPrecheckDecision(pre);
  if (decision === 'retry') {
    log('[חיפוש] התווית מדווחת תוצאות אך הגריד לא התרענן — חיפוש מקדים חוזר');
    await sleepCheckStop(500, gen);
    pre = await absorbSearch(searchInput, searchBtn, identity, gen);
    decision = absorbPrecheckDecision(pre);
    if (decision === 'retry') {
      return mk(ABSORB_STATUS.ERROR, `החיפוש דיווח ${pre.count} תוצאות אך הגריד לא התרענן`, ABSORB_GRID_STALE_ACTION);
    }
  }
  // C4: בלי עדות שהחיפוש רץ אסור לקרוא את הגריד — גריד ישן היה נקרא כ"כבר קיים".
  if (decision !== 'analyze') return mk(ABSORB_STATUS.ERROR, absorbSearchFailReason(pre), ABSORB_SEARCH_FAILED_ACTION);

  const preGrid = analyzeGrid(readAbsorbGridRows(), identity, absorbCountGate(pre)); // #4: תווית הספירה היא השער
  if (preGrid.found) {
    const viaFallback = preGrid.matchType === 'single-row-fallback' ? 'התאמה לפי שורה יחידה בגריד' : '';
    if (absorbJustSavedNewStudent && absorbNormalizeId(absorbJustSavedNewStudent) === absorbNormalizeId(identity)) {
      absorbJustSavedNewStudent = null;
      log('[תלמיד חדש] נמצא בגריד אחרי השמירה → נקלט');
      return mk(ABSORB_STATUS.OK_NEW, viaFallback, '');
    }
    log('[קליטה] כבר קיים בסוג הלימוד');
    return mk(ABSORB_STATUS.EXISTS, viaFallback, '');
  }
  absorbJustSavedNewStudent = null;
  checkStop('after-precheck', gen);

  // ── שלב 3: כפתור "קליטה" + הודעת מערכת ───────────────────────────────────
  const absorbBtn = $el(ABSORB_IDS.absorbBtn);
  if (!absorbBtn) {
    return mk(ABSORB_STATUS.ERROR, `כפתור "קליטה" (${ABSORB_IDS.absorbBtn}) לא נמצא`, 'בדוק הרשאות ומצב זכאות של סוג הלימוד; בצע ידנית');
  }
  // I2 + M-b: ה-try מתחיל *לפני* לחיצת "קליטה" — הלחיצה עצמה היא שפותחת את המודאל,
  // וכל יציאה שאחריה (יציאת "נחסם", תוצאת-שגיאה, חריגה או עצירה בתוך absorbHidePopup
  // ‏/ checkStop) חייבת להשאיר את הדף נקי, אחרת התלמיד הבא מתחיל מול מודאל פתוח.
  try {
    const absorbClick = await absorbFireElement(absorbBtn, { startTimeoutMs: 3000, totalTimeoutMs: 20000 });
    if (!absorbClick.ok) log(`[קליטה] postback לא תקין: ${absorbClick.reason}`);
    await sleepCheckStop(400, gen);

    let popupDetail = '';
    const popAfterOpen = readMessagePopup();
    if (popAfterOpen) {
      popupDetail = popAfterOpen.text;
      absorbLogPopup('אחרי "קליטה"', popAfterOpen);
      await absorbHidePopup(gen);
      // ‏W3: הודעת-הצלחה היא אינפורמטיבית — נסגרת (hide, לא "המשך") והזרימה ממשיכה למודאל.
      // כל "המשך" אחר = בקשת-אישור → נחסם; לעולם לא נלחץ אוטומטית.
      if (popAfterOpen.hasContinue && popAfterOpen.kind !== 'success') {
        return mk(`${ABSORB_STATUS.BLOCKED}: ${popAfterOpen.text}`, popAfterOpen.text,
          'המערכת מבקשת אישור "המשך" — הסקריפט לא מאשר לבד. בצע את הקליטה ידנית ובדוק את ההודעה');
      }
      await sleepCheckStop(300, gen);
    }
    checkStop('after-absorb-click', gen);

    // ── שלב 4: מודאל הקליטה — מילוי ────────────────────────────────────────
    let modalOpen = isVisible($el(ABSORB_IDS.modal));
    if (!modalOpen) {
      try {
        await waitFor(() => isVisible($el(ABSORB_IDS.modal)), { timeout: 4000, interval: 100 });
        modalOpen = true;
      } catch (e) {
        modalOpen = false;
      }
    }
    if (!modalOpen) {
      return mk(ABSORB_STATUS.ERROR, popupDetail || 'מודאל הקליטה לא נפתח',
        popupDetail ? 'המערכת החזירה הודעה במקום לפתוח את חלון הקליטה — טפל ידנית' : 'פתח את חלון הקליטה ידנית ובדוק הודעת מערכת');
    }

    const idTypeValue = task.idType === 'passport' ? '2' : '1'; // לכידה-01 §6
    const ddlType = $el(ABSORB_IDS.idTypeDdl);
    if (ddlType && ddlType.value !== idTypeValue) {
      // ‏B2: ההמתנה נרשמת *לפני* שינוי הערך ושיגור ה-change (לכידה-02 §4: בפועל לא
      // גורר postback — ואז waitPRM פשוט נסגר ב-started=false).
      await absorbSetAndWait(ddlType, idTypeValue, { select: true });
      await sleepCheckStop(200, gen);
    }

    const modalId = $el(ABSORB_IDS.modalId);
    if (!modalId) return mk(ABSORB_STATUS.ERROR, 'שדה המזהה במודאל הקליטה לא נמצא', 'בצע את הקליטה ידנית');
    await absorbSetAndWait(modalId, identity); // ריפוד (3/3)
    await sleepCheckStop(150, gen);

    if (task.idType === 'passport') {
      const birthEl = $el(ABSORB_IDS.birthDate);
      if (!birthEl) return mk(ABSORB_STATUS.ERROR, 'שדה תאריך לידה במודאל לא נמצא', 'בצע את הקליטה ידנית');
      await absorbSetAndWait(birthEl, task.birthDate);
      await sleepCheckStop(150, gen);

      const countryEl = $el(ABSORB_IDS.countryDdl);
      if (!countryEl) return mk(ABSORB_STATUS.ERROR, 'שדה ארץ דרכון במודאל לא נמצא', 'בצע את הקליטה ידנית');
      // ‏B2: אותו עוזר בדיוק כמו מגדר/מצב-משפחתי — בדיקת-קיום, סדר קשיח, ואימות שנתפס.
      const country = await absorbSelectOption(countryEl, task.countryValue, 'ארץ', task.country);
      if (!country.ok) return mk(ABSORB_STATUS.ERROR, country.reason, 'תקן את עמודת "ארץ" לשם ארץ מהרשימה, או בחר ידנית בחלון הקליטה');
      await sleepCheckStop(200, gen);
    }

    const startDate = absorbStartDate();
    if (startDate) {
      const startEl = $el(ABSORB_IDS.startDate);
      if (startEl && startEl.value !== startDate) await absorbSetAndWait(startEl, startDate);
    }
    checkStop('after-fields', gen);

    // ── שלב 5: אישור (LinkButton1) ─────────────────────────────────────────
    const confirmBtn = $el(ABSORB_IDS.confirmBtn);
    if (!confirmBtn) return mk(ABSORB_STATUS.ERROR, 'כפתור אישור (LinkButton1) לא נמצא במודאל', 'בצע את הקליטה ידנית');
    const confirmPb = absorbParsePostbackFromHref(confirmBtn.getAttribute('href') || '');
    if (confirmPb && confirmPb.validate) {
      const v = absorbRunClientValidation(confirmPb.group);
      if (!v.ok) {
        return mk(ABSORB_STATUS.ERROR, 'ולידציה בחלון הקליטה: ' + (v.messages.join(' | ') || 'שדה לא תקין'), 'תקן את הנתונים בשורה (מזהה/תאריך/ארץ) והרץ שוב');
      }
    }

    saveAbsorbState(); // ייתכן ניווט מלא לדף תלמיד-חדש (לכידה-03) — מצב ההמשך נשמר לפני
    const confirmWait = absorbFireElement(confirmBtn, { startTimeoutMs: 3000, totalTimeoutMs: ABSORB_CONFIRM_BUDGET_MS });
    const outcome = await absorbWaitConfirmOutcome(confirmWait, ABSORB_CONFIRM_BUDGET_MS, gen);
    log(`[אישור] תוצאה: ${outcome.kind}`);

    // ── שלב 6: דף תלמיד-חדש? ───────────────────────────────────────────────
    if (outcome.kind === 'newStudent') {
      if (absorbNewStudentPageMatches(identity)) return await absorbHandleNewStudentPage(task, identity, mk, gen, myIdx);
      log('[תלמיד חדש] דף תלמיד-חדש עם מזהה אחר — יוצאים בלי לשמור');
      const res = mk(ABSORB_STATUS.ERROR, 'נחתנו בדף תלמיד-חדש שאינו של המזהה הזה', 'בדוק ידנית מה קרה בקליטה של שורה זו');
      // ‏#3: רישום שנדחה (דור ישן) = הניסיון הזה בוטל — אסור להמשיך לנווט מכאן.
      if (!absorbRecordResult(res, gen, myIdx)) return ABSORB_CONTINUE;
      return await absorbLeaveNewStudentPage(task, res, gen);
    }

    // ── שלב 7: הודעת מערכת → מודאל → אימות בגריד ───────────────────────────
    await sleepCheckStop(400, gen);
    const popAfterConfirm = readMessagePopup();
    if (popAfterConfirm) {
      absorbLogPopup('אחרי אישור', popAfterConfirm);
      await absorbHidePopup(gen);
      // ‏W3 (F4): "הצלחה קליטת תלמיד הצליחה" מגיעה עם "המשך" גלוי — אינפורמטיבית. נסגרת
      // (hide) וממשיכים לאימות מול הגריד → "נקלט" עם טקסט ההודעה כפירוט. "המשך" עם טקסט
      // אחר (למשל מעבר בין מוסדות) נשאר "נחסם" — לעולם לא נלחץ אוטומטית.
      if (popAfterConfirm.hasContinue && popAfterConfirm.kind !== 'success') {
        return mk(`${ABSORB_STATUS.BLOCKED}: ${popAfterConfirm.text}`, popAfterConfirm.text,
          'המערכת מבקשת אישור "המשך" (למשל מעבר בין מוסדות) — הסקריפט לא מאשר לבד. השלם ידנית');
      }
      if (popAfterConfirm.kind === 'success') log('[הודעה] הודעת-הצלחה — ממשיכים לאימות בגריד');
      popupDetail = popAfterConfirm.text;
      await sleepCheckStop(300, gen);
    }

    if (isVisible($el(ABSORB_IDS.modal))) {
      const errs = absorbCollectValidationMessages();
      return mk(ABSORB_STATUS.NOT_COMPLETED, errs.join(' | ') || popupDetail || 'חלון הקליטה נשאר פתוח',
        'פתח את חלון הקליטה ידנית, בדוק את הודעת השגיאה והשלם');
    }
    checkStop('before-verify', gen);

    const verifyInput = $el(ABSORB_IDS.searchInput);
    const verifyBtn = $el(ABSORB_IDS.searchBtn);
    if (!verifyInput || !verifyBtn) {
      return mk(ABSORB_STATUS.SAVED_UNVERIFIED, popupDetail || 'שדות החיפוש נעלמו אחרי הקליטה', 'ודא ידנית ברשימת התלמידים שהתלמיד נקלט');
    }
    const verifySearch = await absorbSearch(verifyInput, verifyBtn, identity, gen); // ריפוד באימות
    if (!verifySearch.executed) {
      // C4 (הכיוון ההפוך): בלי חיפוש שרץ, גריד ישן היה נקרא כאישור קליטה.
      return mk(ABSORB_STATUS.SAVED_UNVERIFIED, absorbSearchFailReason(verifySearch), ABSORB_SEARCH_FAILED_ACTION);
    }
    const verify = analyzeGrid(readAbsorbGridRows(), identity, absorbCountGate(verifySearch));
    if (verify.found) {
      log('◀ נקלט');
      return mk(ABSORB_STATUS.OK, popupDetail || (verify.matchType === 'single-row-fallback' ? 'התאמה לפי שורה יחידה בגריד' : ''), '');
    }
    log('◀ לא אומת בגריד');
    return mk(ABSORB_STATUS.UNVERIFIED, popupDetail || 'לא נמצא בגריד אחרי הקליטה', 'בדוק ידנית ברשימת התלמידים; ייתכן שהקליטה נכשלה');
  } finally {
    // I2: המודאל אף פעם לא נשאר פתוח לתלמיד הבא — גם ביציאת-שגיאה וגם בחריגה.
    // ‏#3: אבל ניסיון שכבר בוטל (timeout+retry) לא נוגע בדף בכלל — המודאל שהוא רואה
    // עשוי להיות של הניסיון הפעיל, ולחיצת LinkButton2 שלו הייתה יורה לתוכו.
    try {
      if (typeof gen === 'number' && gen !== absorbCurrentGeneration()) {
        log('[מודאל] ניסיון שבוטל — לא נוגעים בדף');
      } else if (isVisible($el(ABSORB_IDS.modal))) {
        await absorbCloseAcceptModal();
      }
    } catch (e) { /* אצווה לא נתקעת */ }
  }
}

// ─── עטיפה בטוחה: timeout + ניסיון חוזר אחד ─────────────────────────────────

function absorbWithTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    // M1: ה-interval חייב להתנקות גם בענף ה-timeout, אחרת נשאר poller חי לכל תלמיד.
    const clearAll = () => { clearTimeout(timer); clearInterval(stopPoller); };
    const timer = setTimeout(() => {
      clearAll();
      reject(new Error(`תהליך תקוע — חרג מ-${Math.round(ms / 1000)} שניות`));
    }, ms);
    const stopPoller = setInterval(() => {
      if (absorbIsStopped()) { clearAll(); reject(absorbStopError('timeout-poller')); }
    }, 200);
    promise.then(
      (val) => { clearAll(); resolve(val); },
      (err) => { clearAll(); reject(err); }
    );
  });
}

async function processStudentSafe(task) {
  const errResult = (detail) => makeAbsorbResult(task, ABSORB_STATUS.ERROR, detail,
    'בצע את השורה הזו ידנית באתר, וצרף את הלוג אם חוזר');
  const myIdx = absorbCurIdx; // #5: השורה שהעטיפה הזו אחראית לה

  try {
    // C3: כל ניסיון מקבל דור משלו. כשמתחיל ניסיון 2, הדור של ניסיון 1 כבר לא הנוכחי
    // והוא מת בגבול-השלב הבא — במקום לירות postback לתוך דף שניסיון 2 מנהל.
    return await absorbWithTimeout(processStudent(task, absorbNextGeneration()), ABSORB_STUDENT_TIMEOUT_MS);
  } catch (err) {
    if (isAbsorbStopError(err)) throw err;
    absorbNextGeneration(); // הורג את הניסיון היתום *לפני* שאנחנו נוגעים בדף בעצמנו
    // M-b: מבחינים בין ניסיון שבוטל (דור חדש — עצירה/ריצה חדשה) לבין כשל אמיתי.
    log(`[ניסיון 1] ${isAbsorbCancelError(err) ? 'בוטל' : 'נכשל'}: ${err && err.message}`);
    await absorbCloseAcceptModal();
    if (absorbIsStopped()) throw absorbStopError('between-attempts');
    // #5: אם התוצאה לשורה הזו כבר נרשמה (למשל תלמיד-חדש שנרשם לפני הניווט חזרה,
    // וה-timeout תפס אותנו בתוך הניווט) — אסור להריץ אותה שוב: זה היה רושם שורה
    // שנייה, מקדם את הסמן פעמיים ומדלג בשקט על התלמיד הבא.
    if (!absorbShouldRecord(absorbLastRecordedIdx, myIdx)) {
      log('[ניסיון 2] לא נדרש — התוצאה לשורה הזו כבר נרשמה');
      return ABSORB_CONTINUE;
    }
    try {
      await sleep(1000);
      log(`[ניסיון 2] ${maskId(task.identity)}`);
      return await absorbWithTimeout(processStudent(task, absorbNextGeneration()), ABSORB_STUDENT_TIMEOUT_MS);
    } catch (err2) {
      if (isAbsorbStopError(err2)) throw err2;
      log(`[ניסיון 2] ${isAbsorbCancelError(err2) ? 'בוטל' : 'נכשל'}: ${err2 && err2.message} — מדלגים`);
      await absorbCloseAcceptModal();
      if (!absorbShouldRecord(absorbLastRecordedIdx, myIdx)) return ABSORB_CONTINUE;
      return errResult(`2 ניסיונות: ${err2 && err2.message}`);
    }
  }
}

// ─── התור ────────────────────────────────────────────────────────────────────

// #5: רישום תוצאה לשורה `idx` (ברירת מחדל: השורה הנוכחית). מחזיר false — בלי לגעת
// בסמן ובתוצאות — כשהשורה כבר נרשמה (ניסיון שני אחרי timeout) או כשהקורא הוא ניסיון
// שכבר בוטל. בלי זה שורה נרשמה פעמיים, הסמן קפץ פעמיים, והתלמיד הבא נעלם בשקט.
function absorbRecordResult(result, gen, idx) {
  const at = typeof idx === 'number' ? idx : absorbCurIdx;
  if (typeof gen === 'number' && gen !== absorbCurrentGeneration()) {
    log('[תוצאה] ניסיון שבוטל ניסה לרשום תוצאה — מתעלמים');
    return false;
  }
  if (!absorbShouldRecord(absorbLastRecordedIdx, at)) {
    log(`[תוצאה] לשורה ${at + 1} כבר נרשמה תוצאה — לא רושמים פעמיים`);
    return false;
  }
  absorbLastRecordedIdx = at;
  absorbResults.push(result);
  absorbCurIdx = Math.max(absorbCurIdx, at + 1);
  saveAbsorbState();
  try { if (absorbHooks.onResult) absorbHooks.onResult(result, absorbResults); } catch (e) { /* אצווה לא נתקעת */ }
  return true;
}

function absorbFillRemaining(status, detail, action) {
  while (absorbCurIdx < absorbQueue.length) {
    absorbResults.push(makeAbsorbResult(absorbQueue[absorbCurIdx], status, detail, action));
    absorbCurIdx++;
  }
  absorbLastRecordedIdx = absorbCurIdx - 1; // #5: הסמן והשמירה-מפני-כפילות תמיד יחד
  saveAbsorbState();
}

function absorbFinishRun() {
  absorbRunning = false;
  clearAbsorbState();
  clearAbsorbStop();
  const report = buildRemainingReport(absorbResults);
  log(`═══ סיום · ${report.summary}`);
  try { if (absorbHooks.onDone) absorbHooks.onDone(absorbResults, report); } catch (e) { /* אצווה לא נתקעת */ }
}

async function runQueue() {
  absorbRunning = true;
  absorbClearNavWatchdog(); // B1: יש ריצה חיה — אין למי לחכות
  absorbWatchUnload(); // C1: עדות לניווט מלא (הדף מתחיל להיפרק)
  log(`🚀 ריצה — ${absorbQueue.length} תלמידים, מתחילים באינדקס ${absorbCurIdx}`);
  try { if (absorbHooks.onStart) absorbHooks.onStart(absorbQueue, absorbCurIdx); } catch (e) { /* noop */ }

  while (absorbCurIdx < absorbQueue.length) {
    if (absorbIsStopped()) {
      log('⛔ נעצר — ממלאים את שארית התור');
      absorbFillRemaining(ABSORB_STATUS.STOPPED, 'לא עובד (נעצר)', 'הרץ שוב את השורות שנותרו');
      break;
    }
    const taskIdx = absorbCurIdx; // #5: הסמן עשוי להתקדם בתוך processStudentSafe
    const task = absorbQueue[taskIdx];
    try { if (absorbHooks.onProgress) absorbHooks.onProgress(taskIdx, absorbQueue.length, task); } catch (e) { /* noop */ }

    let result;
    try {
      result = await processStudentSafe(task);
    } catch (stopErr) {
      log(`⛔ נעצר באמצע עיבוד: ${stopErr && stopErr.message}`);
      absorbRecordResult(makeAbsorbResult(task, ABSORB_STATUS.STOPPED, 'נעצר באמצע עיבוד',
        'בדוק את מצב התלמיד באתר והרץ שוב את השורה'), null, taskIdx);
      absorbFillRemaining(ABSORB_STATUS.STOPPED, 'לא עובד (נעצר)', 'הרץ שוב את השורות שנותרו');
      break;
    }

    if (result === ABSORB_NAVIGATED || (result && result.__navigated)) {
      absorbRunning = false;
      log('… ניווט מלא — ההמשך יקרה אחרי טעינת הדף');
      absorbArmNavWatchdog(); // B1: אם הטעינה לא תגיע — נמשיך במקום במקום לקפוא
      return;
    }
    // התוצאה כבר נרשמה בתוך processStudent (והניווט חזרה נכשל) — ממשיכים בלי לרשום שוב.
    if (result === ABSORB_CONTINUE || (result && result.__continue)) {
      // רשת-ביטחון ("אצווה לא נתקעת"): אם משום מה לא נרשמה תוצאה לשורה הזו, רושמים
      // אחת עכשיו — אחרת הסמן לא מתקדם והלולאה רצה על אותה שורה לנצח.
      if (absorbCurIdx <= taskIdx) {
        absorbRecordResult(makeAbsorbResult(task, ABSORB_STATUS.ERROR, 'לא נרשמה תוצאה לשורה הזו',
          'בצע את השורה הזו ידנית באתר, וצרף את הלוג'), null, taskIdx);
      }
      // M-a: רשת-הביטחון עצמה כפופה ל-absorbShouldRecord; אם המונים יצאו מסנכרון היא
      // לא תרשום דבר והלולאה הייתה מסתובבת על אותה שורה כל 300ms. הסמן מתקדם בכל מקרה.
      absorbCurIdx = Math.max(absorbCurIdx, taskIdx + 1);
      saveAbsorbState(); // B7: קידום-הסמן הזה חייב לשרוד reload, אחרת ה-resume חוזר לשורה
      await sleep(300);
      continue;
    }
    // #5: אם השורה הזו כבר נרשמה (ניסיון קודם) — absorbRecordResult מדלג, והלולאה
    // ממשיכה לשורה הבאה לפי הסמן שכבר התקדם, בלי רישום כפול ובלי דילוג שקט.
    absorbRecordResult(result, null, taskIdx);
    await sleep(300);
  }

  absorbFinishRun();
}

// מתחיל ריצה חדשה מרשימת משימות (Task מ-parseAbsorbInput).
async function absorbStartRun(tasks) {
  clearAbsorbStop();
  absorbNextGeneration(); // C3: כל שריד של ריצה קודמת מת כאן
  // ‏W1 (בדיקה רטובה 10.9.2026): **לא** מנקים את מצב-הניווט בתחילת ריצה. C2 חשש שסניף ישן
  // בדף סוג-לימוד יקלוט לסניף שגוי — היום זה נפתר ב-provenance: המסלול המהיר בדף סוג-לימוד
  // מקבל את הסניף השמור רק כש-branchSource==='h1' (absorbStoredBranchTrusted), ו-'pending'
  // לעולם לא נצרך. הניקוי עלה 15–17 שניות מיותרות לכל ריצה שהתחילה בדף הנכון (F6).
  absorbPendingNav = null;
  absorbNavFailure = null;
  absorbQueue = Array.isArray(tasks) ? tasks.slice() : [];
  absorbResults = [];
  absorbCurIdx = 0;
  absorbLastRecordedIdx = -1;
  absorbStartedAt = new Date().toISOString();
  absorbJustSavedNewStudent = null;
  saveAbsorbState();
  return runQueue();
}

function absorbHasSavedQueue() {
  const st = loadAbsorbState();
  return !!(st && Array.isArray(st.queue) && st.queue.length && (st.curIdx || 0) < st.queue.length);
}

// מידע לפאנל על תור שמור שלא הופעל אוטומטית (M5) — בלי לגעת במצב.
function absorbSavedQueueInfo() {
  const st = loadAbsorbState();
  if (!st || !Array.isArray(st.queue) || !st.queue.length) return null;
  return {
    total: st.queue.length,
    curIdx: st.curIdx || 0,
    startedAt: st.startedAt || null,
    stale: absorbQueueIsStale(st.startedAt, Date.now(), ABSORB_MAX_QUEUE_AGE_MS),
  };
}

// זריקת תור שמור (כפתור "נקה" בפאנל) — בלי שום פעולה באתר.
function absorbDiscardSavedQueue() {
  absorbNextGeneration();
  absorbClearNavWatchdog(); // B1: אין למה לחכות יותר
  absorbPendingNav = null;
  absorbNavFailure = null;
  absorbQueue = [];
  absorbResults = [];
  absorbCurIdx = 0;
  absorbLastRecordedIdx = -1;
  absorbStartedAt = null;
  absorbRunning = false;
  absorbJustSavedNewStudent = null;
  clearAbsorbState();
  clearAbsorbStop();
  log('[resume] התור השמור נמחק לבקשת המשתמש');
  return true;
}

// נקרא בטעינת דף: אם יש תור שמור — ממשיכים ממנו.
// M5: תור ישן מ-ABSORB_MAX_QUEUE_AGE_MS לא ממשיך מעצמו — הפאנל מציג "המשך"/"נקה"
// והמשתמש מכריע (`{ allowStale: true }` = הוא לחץ "המשך").
async function absorbResumeIfPending(opts) {
  if (absorbRunning) return false; // M-a: ריצה כבר מתנהלת — אין resume מקביל
  const allowStale = !!(opts && opts.allowStale);
  const st = loadAbsorbState();
  if (!st || !Array.isArray(st.queue) || !st.queue.length) return false;

  if (absorbIsStopped()) {
    log('[resume] דגל עצירה — מנקים מצב');
    clearAbsorbState();
    clearAbsorbStop();
    return false;
  }

  if (!allowStale && absorbQueueIsStale(st.startedAt, Date.now(), ABSORB_MAX_QUEUE_AGE_MS)) {
    const info = { total: st.queue.length, curIdx: st.curIdx || 0, startedAt: st.startedAt || null, stale: true };
    log(`[resume] תור שמור מ-${st.startedAt} ישן מ-${Math.round(ABSORB_MAX_QUEUE_AGE_MS / 60000)} דקות — לא ממשיכים אוטומטית`);
    try { if (absorbHooks.onStaleQueue) absorbHooks.onStaleQueue(info); } catch (e) { /* אצווה לא נתקעת */ }
    return false;
  }

  absorbQueue = st.queue;
  absorbResults = Array.isArray(st.results) ? st.results : [];
  absorbCurIdx = st.curIdx || 0;
  absorbLastRecordedIdx = absorbCurIdx - 1; // #5: כל מה שלפני הסמן כבר נרשם
  absorbStartedAt = st.startedAt || null;

  if (absorbCurIdx >= absorbQueue.length) {
    absorbFinishRun();
    return false;
  }

  if (st.pendingSave && st.pendingSave.idx === absorbCurIdx) {
    absorbJustSavedNewStudent = st.pendingSave.identity;
    log('[resume] תלמיד חדש נשמר לפני הניווט — נאמת בגריד');
    saveAbsorbState(); // מנקה את הסימון
  }

  const attempts = absorbBumpAttempts(absorbCurIdx);
  log(`[resume] אינדקס ${absorbCurIdx}/${absorbQueue.length} · ניסיון טעינה ${attempts} · דף ${getPage().kind}`);
  if (attempts >= ABSORB_MAX_RESUME_ATTEMPTS) {
    const stuck = absorbQueue[absorbCurIdx];
    log(`⚠️ תלמיד ${maskId(stuck.identity)} תקוע אחרי ${attempts} טעינות — מדלגים`);
    absorbRecordResult(makeAbsorbResult(stuck, ABSORB_STATUS.SKIPPED,
      `לולאת ניווט — ${attempts} טעינות דף ללא התקדמות`,
      'נווט ידנית לסניף/סוג הלימוד ובצע את השורה הזו ידנית'));
    try { sessionStorage.removeItem(ABSORB_ATTEMPT_KEY); } catch (e) { /* noop */ }
    if (absorbCurIdx >= absorbQueue.length) { absorbFinishRun(); return false; }
  }

  try { if (absorbHooks.onResume) absorbHooks.onResume(absorbQueue, absorbResults, absorbCurIdx); } catch (e) { /* noop */ }
  // M4: מסמנים "רץ" *לפני* ההמתנה — אחרת לחיצה על "התחל" בשנייה הזו הייתה פותחת
  // ריצה שנייה במקביל (absorbIsRunning() החזיר false).
  absorbRunning = true;
  try {
    await sleep(1200); // נותנים לדף להתייצב (MS AJAX מסיים לאתחל)
    await runQueue();
  } catch (e) {
    absorbRunning = false;
    throw e;
  }
  return true;
}

// עצירה יזומה (כפתור / Escape). כשלא רצים — מנקה מצב שמור ומסיימת.
function absorbStop() {
  requestAbsorbStop();
  absorbNextGeneration(); // C3: גם ניסיון יתום שעדיין רץ מת כאן
  absorbClearNavWatchdog(); // B1: עצירה מבטלת גם המתנה לטעינת דף
  absorbPendingNav = null;
  if (!absorbRunning) {
    if (absorbQueue.length && absorbCurIdx < absorbQueue.length) {
      absorbFillRemaining(ABSORB_STATUS.STOPPED, 'לא עובד (נעצר)', 'הרץ שוב את השורות שנותרו');
      absorbFinishRun();
    } else {
      clearAbsorbState();
      clearAbsorbStop();
    }
  }
}

// ─── src/absorb-main.js ───
// פאנל קליטת תלמידים v3.3 — פורט מהפאנל של v3.2 (createUI:764, init:903) עם תוספות:
// תצוגת שגיאות-פרסור לפני ריצה, "העתק לאקסל" (TSV), "תבנית לאקסל", דוח "מה נשאר" בסיום,
// עצירה בכפתור וב-Escape, ו-resume אוטומטי אחרי ניווט מלא.
// אין גישה ל-document/window ברמת המודול — init רץ רק כשיש document (בסוף הקובץ).


const PANEL_VERSION = '3.3';
// ‏UX 11: שמות הארצות (עברית) בסדר אלפביתי — המשתמש צריך לדעת מה מותר לכתוב בעמודת "ארץ".
// נתונים בלבד (בלי DOM) — בטוח ברמת המודול, המודול נטען גם ב-Node.
const panelCountryNames = COUNTRIES.map((c) => c.he).sort((a, b) => a.localeCompare(b, 'he'));
let panelAwaitingErrorConfirm = false;
let panelResults = [];
let panelTotal = 0;

function panelEsc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function panelToday() {
  const d = new Date();
  return [String(d.getDate()).padStart(2, '0'), String(d.getMonth() + 1).padStart(2, '0'), d.getFullYear()].join('/');
}

function panelSetStatus(msg) {
  const el = $el('tma3-status');
  if (el) el.textContent = msg;
}

function panelSetProgress(cur, total) {
  const el = $el('tma3-progress');
  if (el) el.textContent = `${cur} / ${total}`;
}

function panelSetRunning(on) {
  const start = $el('tma3-start');
  if (start) start.disabled = !!on;
}

function panelFlash(id, tempText, backText) {
  const btn = $el(id);
  if (!btn) return;
  btn.textContent = tempText;
  setTimeout(() => { const b = $el(id); if (b) b.textContent = backText; }, 2000);
}

// ─── רינדור ─────────────────────────────────────────────────────────────────

function panelRenderErrors(errors, validCount) {
  const box = $el('tma3-errors');
  if (!box) return;
  if (!errors || !errors.length) { box.style.display = 'none'; box.innerHTML = ''; return; }
  let html = `<div style="font-weight:bold;margin-bottom:4px">⚠️ ${errors.length} שורות לא יורצו (${validCount} תקינות):</div>`;
  html += '<ul style="margin:0;padding-inline-start:18px">';
  for (const e of errors.slice(0, 25)) {
    html += `<li>שורה ${panelEsc(e.line)}: ${panelEsc(e.reason)}</li>`;
  }
  if (errors.length > 25) html += `<li>… ועוד ${errors.length - 25}</li>`;
  html += '</ul>';
  box.innerHTML = html;
  box.style.display = 'block';
}

// המזהה המלא מוצג בטבלה ובדוח (צורך תפעולי) — בלוג הוא תמיד ממוסך.
function panelRenderResults() {
  const container = $el('tma3-results');
  if (!container) return;
  if (!panelResults.length) { container.innerHTML = ''; return; }
  let html = '<table style="width:100%;border-collapse:collapse;font-size:12px">';
  html += `<tr style="background:#0a5c0a;color:#fff;text-align:center">
    <th style="padding:3px 6px">סניף</th><th style="padding:3px 6px">סוג</th>
    <th style="padding:3px 6px">ת.ז./דרכון</th><th style="padding:3px 6px">סטטוס</th></tr>`;
  for (const r of panelResults) {
    const status = r.status || '';
    const key = absorbStatusKey(status);
    const ok = isAbsorbSuccess(status);
    const stopped = key === 'נעצר' || key === 'דולג';
    const color = ok ? '#0a5c0a' : stopped ? '#a67c00' : '#a00';
    const bg = ok ? '#f0fff0' : stopped ? '#fffbe6' : '#fff5f5';
    const title = r.detail ? ` title="${panelEsc(r.detail)}"` : '';
    html += `<tr style="border-bottom:1px solid #eee;background:${bg}"${title}>
      <td style="padding:2px 6px;text-align:center">${panelEsc(r.branch)}</td>
      <td style="padding:2px 6px;text-align:center">${panelEsc(r.studyType)}</td>
      <td style="padding:2px 6px;direction:ltr;font-family:monospace;font-size:11px">${panelEsc(r.identity)}</td>
      <td style="padding:2px 6px;color:${color};font-weight:bold;font-size:11px">${panelEsc(status)}</td></tr>`;
  }
  html += '</table>';
  container.innerHTML = html;
}

// M5: תור שמור ישן לא ממשיך מעצמו — מציגים אותו עם "המשך"/"נקה", בלי שום פעולה אוטומטית.
function panelRenderStaleQueue(info) {
  const box = $el('tma3-stale');
  if (!box) return;
  if (!info) { box.style.display = 'none'; box.innerHTML = ''; return; }
  const left = Math.max(0, (info.total || 0) - (info.curIdx || 0));
  const startedMs = Date.parse(info.startedAt);
  const ageMin = Number.isNaN(startedMs) ? null : Math.round((Date.now() - startedMs) / 60000);
  box.innerHTML = `
    <div style="font-weight:bold;margin-bottom:4px">⏸ נמצא תור שמור${ageMin === null ? '' : ` מלפני ${panelEsc(ageMin)} דקות`}</div>
    <div style="margin-bottom:6px">${panelEsc(left)} שורות טרם עובדו (${panelEsc(info.curIdx || 0)} מתוך ${panelEsc(info.total || 0)} הושלמו).
      התור ישן מדי כדי להמשיך אוטומטית — בחר מה לעשות.</div>
    <div style="display:flex;gap:6px">
      <button id="tma3-stale-go" style="flex:1;background:#0a5c0a;color:#fff;border:none;
              padding:5px;border-radius:4px;cursor:pointer;font-size:12px">▶ המשך</button>
      <button id="tma3-stale-clear" style="flex:1;background:#922b21;color:#fff;border:none;
              padding:5px;border-radius:4px;cursor:pointer;font-size:12px">🗑 נקה</button>
    </div>`;
  box.style.display = 'block';
  const go = $el('tma3-stale-go');
  if (go) {
    go.addEventListener('click', () => {
      panelRenderStaleQueue(null);
      panelSetStatus('ממשיך את התור השמור…');
      panelSetRunning(true);
      Promise.resolve()
        .then(() => absorbResumeIfPending({ allowStale: true }))
        .catch((e) => { log('[resume] כשל: ' + (e && e.message)); panelSetRunning(false); });
    });
  }
  const clear = $el('tma3-stale-clear');
  if (clear) {
    clear.addEventListener('click', () => {
      absorbDiscardSavedQueue();
      panelRenderStaleQueue(null);
      panelSetRunning(false);
      panelSetStatus('התור השמור נמחק — אפשר להתחיל ריצה חדשה');
    });
  }
}

function panelRenderReport(report) {
  const box = $el('tma3-report');
  if (!box) return;
  if (!report) { box.style.display = 'none'; box.innerHTML = ''; return; }
  // ‏12: הדוח והטבלה מציגים מזהים מלאים (צורך תפעולי) — אזהרה אחת מעל, כדי שלא יודבקו בצ'אט.
  let html = `<div style="color:#8a1f11;font-size:10.5px;margin-bottom:4px">⚠️ הדוח מכיל מזהים מלאים — לא להדביק בצ'אט/בדיווחי-באג; ללוג יש 'העתק לוג' ממוסך</div>`;
  html += `<div style="font-weight:bold;margin-bottom:4px">📊 סיכום: ${panelEsc(report.summary || '—')}</div>`;
  if (report.lines.length) {
    html += '<div style="font-weight:bold;margin:6px 0 3px">מה נשאר לעשות:</div><ul style="margin:0;padding-inline-start:18px">';
    for (const line of report.lines) html += `<li style="margin-bottom:2px">${panelEsc(line)}</li>`;
    html += '</ul>';
  } else {
    html += '<div>הכול טופל — אין שורות שדורשות טיפול ✓</div>';
  }
  box.innerHTML = html;
  box.style.display = 'block';
}

// ─── פעולות ─────────────────────────────────────────────────────────────────

async function panelStart() {
  if (absorbIsRunning()) return;
  const input = $el('tma3-input');
  const text = ((input && input.value) || '').trim();
  if (!text) { panelSetStatus('הדבק רשימת תלמידים (אפשר להעתיק טורים ישירות מאקסל)'); return; }

  const parsed = parseAbsorbInput(text);
  if (parsed.errors.length && !panelAwaitingErrorConfirm) {
    panelRenderErrors(parsed.errors, parsed.tasks.length);
    panelAwaitingErrorConfirm = true;
    const btn = $el('tma3-start');
    if (btn) btn.textContent = parsed.tasks.length ? `▶ המשך בכל זאת (${parsed.tasks.length})` : '▶ התחל';
    panelSetStatus(`${parsed.errors.length} שורות בעייתיות — תקן, או לחץ שוב כדי להריץ רק את התקינות`);
    log(`[פרסור] ${parsed.tasks.length} תקינות · ${parsed.errors.length} שגויות`);
    return;
  }

  if (!parsed.tasks.length) {
    panelRenderErrors(parsed.errors, 0);
    panelSetStatus('אין שורות תקינות להרצה');
    return;
  }

  panelAwaitingErrorConfirm = false;
  const btn = $el('tma3-start');
  if (btn) btn.textContent = '▶ התחל';
  panelRenderReport(null);
  panelRenderStaleQueue(null);
  panelResults = [];
  panelRenderResults();
  clearAbsorbStop();
  panelSetRunning(true);
  panelSetProgress(0, parsed.tasks.length);
  panelSetStatus(`מריץ ${parsed.tasks.length} תלמידים…`);
  log(`[התחלה] ${parsed.tasks.length} תלמידים · תאריך תחילת לימודים "${panelStartDate() || '(ברירת מחדל של האתר)'}"`);
  await absorbStartRun(parsed.tasks);
}

function panelStartDate() {
  const el = $el('tma3-start-date');
  return el ? String(el.value || '').trim() : '';
}

function panelCopyTsv() {
  const results = absorbGetResults();
  const rows = results.length ? results : panelResults;
  if (!rows.length) { panelSetStatus('אין תוצאות להעתקה'); return; }
  copyTextToClipboard(buildResultsTsv(rows)).then((ok) => {
    panelFlash('tma3-tsv', ok ? '✓ הועתק' : '✗ העתקה נכשלה', '📋 העתק לאקסל');
    panelSetStatus(ok ? 'התוצאות הועתקו — הדבק באקסל (Ctrl+V)' : 'ההעתקה נחסמה בדפדפן; השתמש בייצוא CSV');
  });
}

function panelExportCsv() {
  const results = absorbGetResults();
  const rows = results.length ? results : panelResults;
  if (!rows.length) { panelSetStatus('אין תוצאות לייצוא'); return; }
  const name = `absorptions_${new Date().toISOString().slice(0, 10)}.csv`;
  const ok = downloadCsv(name, buildResultsCsvRows(rows));
  panelSetStatus(ok ? `הורד ${name}` : 'הייצוא נכשל');
  log('[CSV] ייצוא תוצאות');
}

function panelDownloadTemplate() {
  const ok = downloadCsv('תבנית-קליטת-תלמידים.csv', [ABSORB_TEMPLATE_HEADER.slice()]);
  panelSetStatus(ok ? 'הורדה תבנית לאקסל — מלא ושמור, ואז העתק את הטורים לכאן' : 'הורדת התבנית נכשלה');
  log('[תבנית] הורדה');
}

// טעינת קובץ אקסל: ממלאת את ה-textarea ותו לא — המשתמש עדיין לוחץ "התחל" בעצמו
// (מסלול פרסור אחד: xlsx → טקסט טאבים → parseAbsorbInput, כמו הדבקה ידנית).
function panelHandleXlsxFile(ev) {
  const input = ev && ev.target;
  const file = input && input.files && input.files[0];
  if (!file) return;
  const fileName = file.name;
  panelSetStatus('טוען קובץ אקסל…');
  Promise.resolve()
    .then(() => loadXlsxFile(file))
    .then((text) => {
      const ta = $el('tma3-input');
      if (ta) ta.value = text;
      const lineCount = text ? text.split('\n').length : 0;
      panelSetStatus(`נטענו ${lineCount} שורות מהקובץ — בדוק ולחץ התחל`);
      log(`[אקסל] נטענו ${lineCount} שורות מ"${fileName}"`);
      if (panelAwaitingErrorConfirm) {
        panelAwaitingErrorConfirm = false;
        const btn = $el('tma3-start');
        if (btn) btn.textContent = '▶ התחל';
        panelRenderErrors([], 0);
      }
    })
    .catch((e) => {
      const msg = (e && e.message) || 'שגיאה לא ידועה';
      panelSetStatus('טעינת האקסל נכשלה: ' + msg);
      log('[אקסל] כשל: ' + msg);
    })
    .finally(() => { if (input) input.value = ''; });
}

function panelHandleStop() {
  panelSetStatus('עוצר…');
  log('⛔ עצירה לבקשת המשתמש');
  absorbStop();
  panelSetRunning(false);
}

// ─── UX 11: רשימת הארצות — לראות מה מותר לכתוב, לחיצה מעתיקה ────────────────

function panelRenderCountries(filter) {
  const list = $el('tma3-countries-list');
  if (!list) return;
  const q = String(filter || '').trim();
  const names = q ? panelCountryNames.filter((n) => n.includes(q)) : panelCountryNames;
  if (!names.length) {
    list.innerHTML = '<div style="color:#999;padding:2px">אין ארץ שמתאימה לסינון</div>';
    return;
  }
  list.innerHTML = names.map((n) => `<span class="tma3-country" data-name="${panelEsc(n)}" title="לחץ להעתקה"
    style="display:inline-block;margin:1px 2px;padding:1px 7px;border:1px solid #c9dcef;border-radius:10px;
           background:#fff;cursor:pointer;white-space:nowrap">${panelEsc(n)}</span>`).join('');
}

function panelToggleCountries() {
  const box = $el('tma3-countries-box');
  if (!box) return;
  const open = box.style.display !== 'none';
  box.style.display = open ? 'none' : 'block';
  if (open) return;
  const filter = $el('tma3-countries-filter');
  panelRenderCountries(filter ? filter.value : '');
  if (filter) { try { filter.focus(); } catch (e) { /* לא קריטי */ } }
}

function panelCopyCountry(e) {
  const target = e && e.target;
  const chip = target && typeof target.closest === 'function' ? target.closest('.tma3-country') : null;
  if (!chip) return;
  const name = chip.getAttribute('data-name') || (chip.textContent || '').trim();
  if (!name) return;
  copyTextToClipboard(name).then((ok) => {
    panelSetStatus(ok ? `הועתק: ${name}` : `ההעתקה נחסמה בדפדפן — הקלד ידנית: ${name}`);
  });
}

// ─── בניית הפאנל (נראות v3.2) ───────────────────────────────────────────────

// ‏A3: מחזירה true רק כשהפאנל **הזה** נוצר עכשיו. פאנל שכבר קיים = מופע אחר של v3.3
// שכבר מנהל את הדף; המשך האתחול (hooks, resume) היה נותן שני מנהלים לאותו תור.
// כל ה-ids/מזהי-האלמנטים כאן ממורחבים ב-tma3- כדי שלא יתנגשו עם סקריפט v3.2 הישן
// (‏tma-…), שעשוי להיות מותקן במקביל עד שהבדיקה הרטובה תעבור.
function panelCreateUI() {
  if ($el('tma3-panel')) return false;
  if (typeof document === 'undefined' || !document.body) return false;
  const panel = document.createElement('div');
  panel.id = 'tma3-panel';
  panel.style.cssText = `
    position:fixed;top:60px;right:10px;z-index:99999;
    background:#fff;border:2px solid #0a5c0a;border-radius:8px;
    width:440px;font-family:Arial,sans-serif;font-size:13px;
    direction:rtl;box-shadow:0 4px 20px rgba(0,0,0,.35);`;
  panel.innerHTML = `
    <div id="tma3-header" style="background:#0a5c0a;color:#fff;padding:8px 12px;
         border-radius:6px 6px 0 0;cursor:move;display:flex;justify-content:space-between;align-items:center;user-select:none">
      <span style="font-weight:bold;font-size:14px">📥 קליטת תלמידים v${PANEL_VERSION}</span>
      <span id="tma3-progress" style="font-size:11px;opacity:.8">0 / 0</span>
      <span id="tma3-toggle" style="cursor:pointer;font-size:16px;line-height:1;padding:0 4px">▲</span>
    </div>
    <div id="tma3-body" style="padding:10px">
      <div id="tma3-status" style="color:#555;font-size:11px;margin-bottom:8px;
           padding:4px 8px;background:#f0f8f0;border-radius:4px">מוכן</div>
      <div style="font-size:10px;color:#777;margin-bottom:5px;
           background:#f9f9f9;padding:5px 7px;border-radius:3px;border:1px solid #e0e0e0;line-height:1.7">
        <b>טורים מאקסל</b> (טאבים או פסיקים, עם שורת כותרת או בלי):<br>
        <code style="direction:ltr;display:inline-block">סניף | סוג לימוד | ת.ז./דרכון | שם פרטי | שם משפחה | תאריך לידה | ארץ | מגדר | מצב משפחתי</code><br>
        <span style="color:#aaa">חובה: 3 הראשונים. דרכון — גם תאריך לידה + ארץ. תלמיד חדש — גם שם פרטי, שם משפחה ות.לידה.</span>
      </div>
      <textarea id="tma3-input"
        placeholder="01&#9;300&#9;123456789&#10;12&#9;600&#9;AB1234567&#9;&#9;&#9;15/03/1995&#9;צרפת"
        style="width:100%;height:100px;box-sizing:border-box;font-size:12px;
               padding:5px;direction:ltr;resize:vertical;
               border:1px solid #aaa;border-radius:4px;font-family:monospace"></textarea>
      <div id="tma3-errors" style="display:none;font-size:11px;color:#8a1f11;background:#fff5f5;
           border:1px solid #f0c0c0;border-radius:4px;padding:5px 7px;margin:6px 0;max-height:110px;overflow-y:auto"></div>
      <div id="tma3-stale" style="display:none;font-size:11px;color:#5a4a00;background:#fffbe6;
           border:1px solid #e8d9a0;border-radius:4px;padding:6px 8px;margin:6px 0"></div>
      <div style="display:flex;gap:8px;margin:6px 0;align-items:flex-end">
        <div style="flex:1">
          <label style="font-size:11px;color:#444;display:block;margin-bottom:2px">
            📅 תאריך תחילת לימודים (ריק = ברירת המחדל של האתר)
          </label>
          <input id="tma3-start-date" type="text" placeholder="${panelToday()}"
            style="width:100%;box-sizing:border-box;font-size:12px;padding:4px;
                   border:1px solid #aaa;border-radius:4px;direction:ltr;font-family:monospace"
            maxlength="10">
        </div>
      </div>
      <div style="display:flex;gap:6px;margin:6px 0">
        <button id="tma3-start" style="flex:2;background:#0a5c0a;color:#fff;border:none;
                padding:8px;border-radius:4px;cursor:pointer;font-weight:bold;font-size:13px">
          ▶ התחל</button>
        <button id="tma3-stop" style="flex:1;background:#922b21;color:#fff;border:none;
                padding:8px;border-radius:4px;cursor:pointer;font-size:13px;font-weight:bold">
          ⏹ עצור</button>
      </div>
      <div style="display:flex;gap:6px;margin:6px 0">
        <button id="tma3-tsv" style="flex:1;background:#1f618d;color:#fff;border:none;
                padding:6px;border-radius:4px;cursor:pointer;font-size:12px">📋 העתק לאקסל</button>
        <button id="tma3-csv" style="flex:1;background:#117a65;color:#fff;border:none;
                padding:6px;border-radius:4px;cursor:pointer;font-size:12px">💾 ייצוא CSV</button>
        <button id="tma3-template" style="flex:1;background:#6c3483;color:#fff;border:none;
                padding:6px;border-radius:4px;cursor:pointer;font-size:12px">📄 תבנית לאקסל</button>
        <button id="tma3-xlsx" style="flex:1;background:#b9770e;color:#fff;border:none;
                padding:6px;border-radius:4px;cursor:pointer;font-size:12px">📥 טען מאקסל</button>
        <input id="tma3-xlsx-file" type="file" accept=".xlsx,.xls" style="display:none">
      </div>
      <div style="display:flex;gap:6px;margin:6px 0">
        <button id="tma3-countries" style="flex:1;background:#2e4053;color:#fff;border:none;
                padding:6px;border-radius:4px;cursor:pointer;font-size:12px">🌍 רשימת ארצות</button>
      </div>
      <div id="tma3-countries-box" style="display:none;font-size:11px;color:#333;background:#f7fbff;
           border:1px solid #c9dcef;border-radius:4px;padding:6px 8px;margin:0 0 6px;direction:rtl">
        <input id="tma3-countries-filter" type="text" placeholder="סינון — הקלד חלק מהשם"
          style="width:100%;box-sizing:border-box;font-size:12px;padding:4px;border:1px solid #aaa;
                 border-radius:4px;margin-bottom:4px;direction:rtl">
        <div id="tma3-countries-list" style="max-height:150px;overflow-y:auto;direction:rtl;line-height:1.9;text-align:right"></div>
        <div style="color:#777;margin-top:4px">לחיצה על שם מעתיקה אותו ללוח — הדבק בעמודת "ארץ". השמות כפי שהם באתר.</div>
      </div>
      <div id="tma3-results" style="max-height:170px;overflow-y:auto;margin-bottom:6px;
           border:1px solid #ddd;border-radius:4px;min-height:10px"></div>
      <div id="tma3-report" style="display:none;font-size:11px;color:#333;background:#fffdf5;
           border:1px solid #e8d9a0;border-radius:4px;padding:6px 8px;margin-bottom:6px;max-height:160px;overflow-y:auto"></div>
      <details id="tma3-log-details">
        <summary style="cursor:pointer;font-size:11px;color:#555;padding:3px 0;user-select:none">
          📋 יומן פעילות (מזהים ממוסכים — בטוח לצרף בדיווח בעיות)</summary>
        <div style="display:flex;gap:4px;margin:4px 0 2px">
          <button id="tma3-copy-log" style="flex:1;font-size:11px;padding:3px 6px;
                  background:#555;color:#fff;border:none;border-radius:3px;cursor:pointer">📋 העתק לוג</button>
          <button id="tma3-clear-log" style="flex:1;font-size:11px;padding:3px 6px;
                  background:#888;color:#fff;border:none;border-radius:3px;cursor:pointer">🗑 נקה לוג</button>
        </div>
        <pre id="tma3-log" style="max-height:150px;overflow-y:auto;font-size:10px;
             background:#1e1e1e;color:#d4d4d4;padding:8px;margin:0;
             border-radius:4px;white-space:pre-wrap;direction:ltr;
             border:1px solid #333;line-height:1.4"></pre>
      </details>
    </div>`;
  document.body.appendChild(panel);

  let drag = null;
  $el('tma3-header').addEventListener('mousedown', (e) => {
    if (e.target.id === 'tma3-toggle') return;
    drag = { sx: e.clientX - panel.offsetLeft, sy: e.clientY - panel.offsetTop };
    panel.style.right = 'auto';
  });
  document.addEventListener('mousemove', (e) => {
    if (!drag) return;
    panel.style.left = (e.clientX - drag.sx) + 'px';
    panel.style.top = (e.clientY - drag.sy) + 'px';
  });
  document.addEventListener('mouseup', () => { drag = null; });

  $el('tma3-toggle').addEventListener('click', () => {
    const body = $el('tma3-body');
    const tog = $el('tma3-toggle');
    if (body.style.display === 'none') { body.style.display = ''; tog.textContent = '▲'; }
    else { body.style.display = 'none'; tog.textContent = '▼'; }
  });

  $el('tma3-start-date').addEventListener('input', function () {
    let v = this.value.replace(/\D/g, '');
    if (v.length > 2) v = v.slice(0, 2) + '/' + v.slice(2);
    if (v.length > 5) v = v.slice(0, 5) + '/' + v.slice(5, 9);
    this.value = v;
  });

  $el('tma3-input').addEventListener('input', () => {
    if (!panelAwaitingErrorConfirm) return;
    panelAwaitingErrorConfirm = false;
    const b = $el('tma3-start');
    if (b) b.textContent = '▶ התחל';
    panelRenderErrors([], 0);
  });

  // M-e: ‏panelStart היא async — בלי catch, כשל בהרצה היה נעלם כ-unhandled rejection
  // וכפתור "התחל" היה נשאר מנוטרל לנצח (הפאנל תקוע בלי דרך חזרה).
  $el('tma3-start').addEventListener('click', () => {
    Promise.resolve()
      .then(() => panelStart())
      .catch((e) => {
        log('[התחלה] ההרצה נכשלה: ' + (e && e.message));
        panelSetRunning(false);
        panelSetStatus('ההרצה נכשלה — בדוק את הלוג ונסה שוב');
      });
  });
  $el('tma3-stop').addEventListener('click', panelHandleStop, true);
  $el('tma3-tsv').addEventListener('click', panelCopyTsv);
  $el('tma3-csv').addEventListener('click', panelExportCsv);
  $el('tma3-template').addEventListener('click', panelDownloadTemplate);
  $el('tma3-xlsx').addEventListener('click', () => { const f = $el('tma3-xlsx-file'); if (f) f.click(); });
  $el('tma3-xlsx-file').addEventListener('change', panelHandleXlsxFile);
  $el('tma3-countries').addEventListener('click', panelToggleCountries);
  $el('tma3-countries-filter').addEventListener('input', function () { panelRenderCountries(this.value); });
  $el('tma3-countries-list').addEventListener('click', panelCopyCountry);
  $el('tma3-copy-log').addEventListener('click', () => {
    copyLog().then((ok) => panelFlash('tma3-copy-log', ok ? '✓ הועתק' : '✗ נכשל', '📋 העתק לוג'));
  });
  $el('tma3-clear-log').addEventListener('click', () => {
    clearLog();
    log('[לוג] נוקה');
  });

  // עצירה גם ב-Escape (global-constraints: "תמיד עצור זמין — כפתור + Escape")
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!absorbIsRunning() && !absorbHasSavedQueue()) return;
    e.preventDefault();
    panelHandleStop();
  }, true);

  setLogListener(() => {
    const el = $el('tma3-log');
    if (!el) return;
    el.textContent = getLogText();
    el.scrollTop = el.scrollHeight;
  });
  return true;
}

// ─── אתחול ──────────────────────────────────────────────────────────────────

function initAbsorbPanel() {
  const page = getPage();
  const resumable = absorbHasSavedQueue();
  const savedInfo = absorbSavedQueueInfo();
  // הפאנל עולה בדפי מוסד / סוג-לימוד / תלמיד-חדש. חריג מכוון: גם בדף לא-מוכר כשיש
  // תור שמור — אחרת אצווה שנחתה בדף לא-צפוי נתקעת בלי שום ממשק (global-constraints).
  if (page.kind === 'other' && !resumable) return false;

  // ‏A3: בלי פאנל אין ממשק — אין "עצור" ואין Escape (שניהם נקשרים בתוך panelCreateUI).
  // רישום hooks והפעלת resume במצב כזה היו מריצים אצווה שאי-אפשר לעצור, ובמקרה של
  // שני מופעים מותקנים — גם דורסים את ה-hooks של המופע שכן מנהל את הדף. יוצאים.
  let created = false;
  try {
    created = panelCreateUI() === true;
  } catch (e) {
    log('[init] בניית הפאנל נכשלה: ' + (e && e.message));
  }
  if (!created || !$el('tma3-panel')) {
    log('[init] הפאנל לא נוצר (כבר קיים מופע אחר?) — לא נרשמים hooks ולא ממשיכים תור');
    return false;
  }

  absorbSetHooks({
    getStartDate: panelStartDate,
    onStart: (queue, idx) => { panelTotal = queue.length; panelSetProgress(idx, panelTotal); panelSetRunning(true); },
    onResume: (queue, results, idx) => {
      panelTotal = queue.length;
      panelResults = results.slice();
      panelRenderResults();
      panelSetProgress(idx, panelTotal);
      panelSetRunning(true);
      panelSetStatus(`ממשיך אחרי ניווט — ${idx + 1} מתוך ${panelTotal}`);
    },
    onProgress: (idx, total, task) => {
      panelTotal = total;
      panelSetProgress(idx, total);
      panelSetStatus(`מעבד ${idx + 1}/${total}: סניף ${task.branch} · סוג ${task.studyType} · ${task.identity}`);
    },
    onResult: (result, all) => {
      panelResults = all.slice();
      panelRenderResults();
      panelSetProgress(all.length, Math.max(panelTotal, all.length));
    },
    // B1: הוכרז ניווט מלא — הריצה ממתינה לטעינת הדף (ויש כלב-שומר אם היא לא תגיע).
    onNavigating: () => { panelSetStatus('ממתין לטעינת דף…'); },
    // M5: תור ישן — לא ממשיכים אוטומטית, נותנים למשתמש "המשך"/"נקה".
    onStaleQueue: (info) => {
      panelSetRunning(false);
      panelSetStatus('יש תור שמור ישן — בחר "המשך" או "נקה"');
      panelRenderStaleQueue(info);
    },
    onDone: (results, report) => {
      panelResults = results.slice();
      panelRenderResults();
      panelRenderReport(report);
      panelSetRunning(false);
      panelSetProgress(results.length, results.length);
      const left = report.lines.length;
      panelSetStatus(left ? `הסתיים — ${left} שורות דורשות טיפול (ראה "מה נשאר")` : 'הסתיים ✓ הכול טופל');
    },
  });

  // ‏W1: מקור הסניף בלוג — "h1" (נקרא מהדף), או "שמור/h1" / "שמור/pending" (מ-sessionStorage).
  const branchOrigin = page.branchSource === 'h1' ? 'h1' : `שמור/${page.navSource || 'ללא'}`;
  log(`[init] קליטת תלמידים v${PANEL_VERSION} · דף ${page.kind}${page.branch ? ` · סניף ${page.branch} [${branchOrigin}]` : ''}${page.studyType ? ' · סוג ' + page.studyType : ''}`);

  panelResults = absorbGetResults();
  panelRenderResults();

  if (resumable && savedInfo && savedInfo.stale) panelSetStatus('נמצא תור שמור ישן — בודק…');
  else if (resumable) panelSetStatus('נמצא תור פתוח — ממשיך…');
  // גם כשאין תור פתוח: הקריאה מנקה מצב שמור שנותר מריצה שהסתיימה (לא זורקת בלי מצב).
  Promise.resolve()
    .then(() => absorbResumeIfPending())
    .catch((e) => { log('[resume] כשל: ' + (e && e.message)); panelSetRunning(false); });
  return true;
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { initAbsorbPanel(); });
  } else {
    setTimeout(() => { initAbsorbPanel(); }, 800);
  }
}

})();
