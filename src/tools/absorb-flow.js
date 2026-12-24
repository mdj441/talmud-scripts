// קליטה: הזרימה: לכל תלמיד (1) להגיע לדף סוג-הלימוד הנכון, (2) חיפוש מקדים, (3) "קליטה" +
// חלונית הודעה, (4) מילוי המודאל, (5) אישור, (6) דף תלמיד-חדש אם צריך, (7) אימות מול הגריד.
// ניווט מלא טוען דף חדש; המצב נשמר ב-sessionStorage וההמשך (resume) קורה אחרי הטעינה.
// אין גישה ל-document/window ברמת המודול.

import { $el, isVisible, sleep, waitFor } from '../core/dom.js';
import { log, maskId, maskIdsInText } from '../core/log.js';
import { padId9 } from '../core/identity.js';
import { getPage, gotoStudyType, navFailAction, normalizeBranch, classifyUrl, NAV_POSTBACK_BUDGET_MS, STUDENT_RESERVE_MS, runBudgetMs } from '../core/navigate.js';
import { holdRunLock, dropRunLock } from '../core/lock.js';
import {
  ABSORB_STATUS, ABSORB_MAX_QUEUE_AGE_MS, makeAbsorbResult, analyzeGrid, absorbPrecheckDecision, absorbShortStatus, OTHER_INSTITUTE_RE, SAME_INSTITUTE_RE, absorbPopupApproval, isAbsorbSuccess,
  absorbShouldRecord, absorbQueueIsStale, buildRemainingReport, manualStudyTypeAction, absorbNormalizeId,
  absorbBranchSourceTrusted, absorbNavTimeoutIsNavigation, absorbUnreadableGridDetail,
  absorbQueueLastActivity, absorbResolveStartDate,
} from './absorb-report.js';
import {
  S, ABSORB_MAX_LANDINGS, absorbIsStopped, requestAbsorbStop, clearAbsorbStop, absorbStopError, isAbsorbStopError,
  isAbsorbCancelError, absorbNextGeneration, absorbIsCancelled, checkStop, sleepCheckStop,
  saveAbsorbState, loadAbsorbState, clearAbsorbState, absorbBumpLandings, absorbResetLandings, absorbResetRun,
  saveAbsorbLastResults, loadAbsorbLastResults,
} from './absorb-state.js';
import { readMessagePopup, pressMessagePopupContinueAsync } from '../core/popup.js';
import {
  ABSORB_IDS, ABSORB_NEW_IDS, ABSORB_GENDER_LABELS, ABSORB_FAMILY_STATUS_LABELS,
  absorbSetAndWait, absorbSelectOption, absorbFireElement, absorbRunClientValidation, absorbCollectValidationMessages,
  absorbActivateStudentsTab, readAbsorbGridRows, readAbsorbDepartCol, absorbSearch, absorbSearchFailReason, absorbCountGate, absorbButtonEl,
  ABSORB_SEARCH_FAILED_ACTION, ABSORB_GRID_STALE_ACTION, absorbReadAndHidePopup, absorbModalVisible,
  absorbCloseAcceptModal, absorbNewStudentPageMatches, absorbWaitOutcome, ABSORB_SEARCH_BUDGET_MS,
} from './absorb-dom.js';

const ABSORB_CLICK_BUDGET_MS = 20000;
const CONFIRM_BUDGET_MS = 25000;
const SAVE_BUDGET_MS = 30000;
// הצעדים שעלולים לרוץ בניסיון אחד. "שמירה" של תלמיד חדש לא נספרת: היא רצה אחרי טעינת-דף, בניסיון משלה.
export const ABSORB_STEP_BUDGETS_MS = {
  nav: NAV_POSTBACK_BUDGET_MS, tab: NAV_POSTBACK_BUDGET_MS, search: ABSORB_SEARCH_BUDGET_MS,
  absorbClick: ABSORB_CLICK_BUDGET_MS, confirm: CONFIRM_BUDGET_MS, verify: ABSORB_SEARCH_BUDGET_MS,
};
export const ABSORB_STUDENT_TIMEOUT_MS = runBudgetMs(ABSORB_STEP_BUDGETS_MS, STUDENT_RESERVE_MS);
const NAV_WATCHDOG_MS = 12000;
const NAVIGATED = { __navigated: true }; // ניווט מלא נורה: ההמשך אחרי טעינת הדף
const CONTINUE = { __continue: true }; // התוצאה כבר נרשמה: לתלמיד הבא

// ─── טקסטי "מה לעשות" (ממצא 12): תמיד עם "איך", לא רק "מה" ───────────────────
const SUPPORT_URL = 'https://github.com/mdj441/talmud-scripts/issues';
const LOG_ACTION = `לחץ "העתק יומן" (ממוסך) וצרף אותו לדיווח בדף התמיכה של הכלי: ${SUPPORT_URL}`;
const MANUAL_ABSORB_ACTION = 'לחץ "קליטה" בדף סוג-הלימוד, מלא את המספר (ולדרכון גם תאריך לידה וארץ) ולחץ "אישור"';
const BLOCKED_OTHER_ACTION = 'התלמיד רשום במוסד אחר והאתר מבקש אישור. סמן "אשר המשך" ולחץ "תקן והרץ שוב", או קלוט ידנית באתר';
const BLOCKED_SAME_ACTION = 'התלמיד רשום כבר במוסד הזה, והאתר מבקש אישור. אם תאשר, הלימודים הקודמים שלו במוסד יסתיימו. זה מה שצריך? סמן "אשר מעבר סוג לימוד" ולחץ "תקן והרץ שוב". הוא אמור להישאר רשום גם בסוג הקודם? אל תאשר, ובדוק באתר';
const SAME_CONTINUED_NOTE = 'הכלי אישר לאתר "המשך", וייתכן שהלימודים הקודמים של התלמיד במוסד כבר הסתיימו: בדוק באתר היכן הוא רשום.';
const BLOCKED_OTHER_SAVE_ACTION = 'האתר מבקש אישור "המשך" בשמירת התלמיד. הכלי לא מאשר לבד: פתח את דף התלמיד, קרא את ההודעה והחלט';
function verifyListAction(code, branch) {
  return `פתח את רשימת התלמידים של סוג ${code} בסניף ${branch} וחפש את המספר. אם אינו שם, קלוט ידנית`;
}
function searchListAction(code, branch) {
  return verifyListAction(code, branch);
}
// #4: לתלמיד יש ברשימה שורה ישנה עם תאריך עזיבה, ולכן "חפש את המספר" לא מספיק: מה שקובע הוא שורה בלי תאריך עזיבה.
function activeRowAction(code, branch) {
  return `פתח את רשימת התלמידים של סוג ${code} בסניף ${branch} וחפש לפי המספר שורה בלי תאריך עזיבה. אם אינו שם, קלוט ידנית`;
}
function analyzeCurrentGrid(identity, search) {
  const rows = readAbsorbGridRows();
  const departCol = readAbsorbDepartCol();
  if (rows.length && departCol == null) log('[חיפוש] הכותרת "תאריך עזיבה" לא נמצאה ברשימה: קוראים לפי המיקום הרגיל');
  return analyzeGrid(rows, identity, absorbCountGate(search), { departCol });
}
// #5: אותו תלמיד ברשימה גם בסוג לימוד (או סניף) אחר, בכל מקום ברשימה: לפני השורה הזו או אחריה, ובלי קשר לתוצאה שלו שם. אישור
// "רשום כבר במוסד זה" היה מסיים רישום שהרשימה עצמה מבקשת, ולכן לא מאשרים לבד. נספרות גם שורות שלא רצות (S.listed).
function otherRowOfStudent(task, rows = S.queue.concat(S.listed)) {
  const id = absorbNormalizeId(task.identity);
  return rows.find((t) => absorbNormalizeId(t.identity) === id
    && (String(t.studyType) !== String(task.studyType) || normalizeBranch(t.branch) !== normalizeBranch(task.branch))) || null;
}
// "נחסם" עם הודעת האתר: ל"רשום במוסד אחר" ול"רשום כבר במוסד זה" (#5) יש פתרון בסימון אישור, אם עוד לא סומן; לכל חלונית אחרת, הוראה כללית.
function blockedResult(mk, text, generalAction) {
  const t = String(text || '');
  const res = mk(absorbShortStatus(ABSORB_STATUS.BLOCKED, text), text, generalAction);
  const isSame = SAME_INSTITUTE_RE.test(t);
  const twin = isSame ? otherRowOfStudent(res) : null;
  if (twin) {
    res.listedTwice = true;
    const where = twin.studyType ? `גם בסוג לימוד ${twin.studyType} (סניף ${normalizeBranch(twin.branch) || twin.branch || '?'}), ואישור כאן היה עלול לסיים את הרישום שלו שם`
      : 'גם בשורה בלי סוג לימוד, ואישור כאן היה עלול לסיים רישום שהרשימה מבקשת';
    res.action = `התלמיד מופיע ברשימה ${where}. החלט באיזה סוג לימוד הוא צריך להיות, לחץ "רשימה חדשה" והכנס אותו פעם אחת, או בדוק באתר אם אפשר לרשום אותו בשניהם`;
  } else if (isSame && !S.continueSameInstitute) res.action = BLOCKED_SAME_ACTION;
  else if (OTHER_INSTITUTE_RE.test(t) && !S.continueOtherInstitute) res.action = BLOCKED_OTHER_ACTION;
  return res;
}
function manualRowAction() {
  return `בצע את השורה הזו ידנית באתר (${MANUAL_ABSORB_ACTION}). אם זה חוזר, ${LOG_ACTION}`;
}

// ─── hooks לפאנל ────────────────────────────────────────────────────────────
export function absorbSetHooks(hooks) { S.hooks = hooks || {}; }
export function absorbGetResults() { return S.results.slice(); }
export function absorbIsRunning() { return S.running; }
// "עסוק" = רץ, או שנורה ניווט מלא והריצה ממתינה לטעינת הדף (S.running=false בכוונה, אך אסור להתחיל ריצה חדשה).
// ממצא ב-7: ‏navigating נשאר דלוק גם אחרי ש-beforeunload ניקה את כלב-השומר, כדי ש"התחל" בחלון הזה לא
// ידרוס את התור השמור. נכבה ב-runQueue / finishRun / absorbStop / ניקוי התור.
export function absorbIsBusy() { return S.running || watchdogTimer !== null || navigating; }
function hook(name, ...args) { try { if (S.hooks[name]) S.hooks[name](...args); } catch (e) { /* אצווה לא נתקעת */ } }

// ─── ניווט מלא: האם הדף מתחיל להיפרק, וכלב-שומר אם לא ─────────────────────
let unloadSeen = false;
let unloadWatched = false;
let watchdogTimer = null;
let navigating = false;

function watchUnload() {
  if (unloadWatched) return;
  try {
    if (typeof window === 'undefined') return;
    unloadWatched = true;
    const mark = () => { unloadSeen = true; clearWatchdog(); };
    window.addEventListener('beforeunload', mark, true);
    window.addEventListener('pagehide', mark, true);
  } catch (e) { /* noop */ }
}

function beginNavigation() {
  watchUnload();
  unloadSeen = false;
  navigating = true;
  hook('onNavigating');
}

function clearWatchdog() {
  if (watchdogTimer !== null) { try { clearTimeout(watchdogTimer); } catch (e) { /* noop */ } watchdogTimer = null; }
}

// ניווט שהוכרז ולא הביא טעינת דף תוך 12 שניות: אם הדף בכל זאת מתאים למשימה: ממשיכים;
// אחרת התלמיד מקבל "שגיאה" עם הוראה ידנית, והאצווה ממשיכה. לעולם לא קופאים על "ממתין".
function armWatchdog(taskIdx) {
  clearWatchdog();
  watchdogTimer = setTimeout(() => {
    watchdogTimer = null;
    if (unloadSeen || S.running) return;
    const task = S.queue[taskIdx];
    const page = getPage();
    const b = task ? normalizeBranch(task.branch) : null;
    // דף סוג-הלימוד הנכון (התווית = הסניף, ה-h1 = הקוד), או דף מוסד שה-h1 שלו הוא הסניף (משם הגריד): "מתאים"
    const fits = !!task && ((page.kind === 'studyType' && page.branch === b && page.studyType === String(task.studyType) && absorbBranchSourceTrusted(page.branchSource))
      || (page.kind === 'institute' && page.branch === b && page.branchSource === 'h1'));
    if (fits) {
      log('[ניווט] הדף התעדכן בלי טעינה מלאה: ממשיכים במקום');
    } else {
      log(`[ניווט] לא הגיעה טעינת דף תוך ${Math.round(NAV_WATCHDOG_MS / 1000)} שניות: התלמיד מסומן ומדלגים`);
      if (task && absorbShouldRecord(S.lastRecordedIdx, taskIdx)) {
        recordResult(makeAbsorbResult(task, ABSORB_STATUS.ERROR, 'הניווט לדף סוג-הלימוד לא הביא טעינת דף', navFailAction(manualStudyTypeAction(task.branch, task.studyType))), null, taskIdx);
      }
      S.curIdx = Math.max(S.curIdx, taskIdx + 1);
      saveAbsorbState();
    }
    Promise.resolve().then(() => runQueue()).catch((e) => log('[ניווט] המשך במקום נכשל: ' + (e && e.message)));
  }, NAV_WATCHDOG_MS);
}

// ─── שלב 1: הדף הנכון ───────────────────────────────────────────────────────
// עובדות F1/F3: המסלול המהיר ("כבר בדף הנכון") מותר רק כשזה דף סוג-לימוד שהתווית lblInstituteBranchNumber
// שלו היא הסניף המבוקש וה-h1 שלו הוא הקוד המבוקש. h1 ריק (GET ישיר), תווית של סניף אחר, או דף מוסד:
// מנווטים דרך העץ והגריד (gotoStudyType), כמו המשתמש באתר. אין כתובות ישירות ואין מפות.
async function ensureStudyTypePage(task, gen) {
  const branch = normalizeBranch(task.branch);
  const code = String(task.studyType);
  const page = getPage();
  if (page.kind === 'studyType') {
    if (page.studyType === code && page.branch === branch && absorbBranchSourceTrusted(page.branchSource)) return { ok: true, navigated: false };
    if (!page.studyType) log('[ניווט] דף סוג-לימוד בלי כותרת (h1 ריק: כניסה ישירה לפי כתובת): לא מזוהה, מנווטים דרך העץ והגריד');
    else if (page.studyType !== code) log(`[ניווט] דף סוג-לימוד ${page.studyType}; צריך סוג ${code} בסניף ${branch}`);
    else if (!page.branch) log(`[ניווט] דף סוג-לימוד ${code}, אך הסניף לא ניתן לזיהוי מהתווית: מנווטים דרך העץ כדי לוודא`);
    else log(`[ניווט] דף סוג-לימוד ${code} של סניף ${page.branch} (לפי התווית); צריך סניף ${branch}`);
  }
  checkStop('before-nav', gen);
  saveAbsorbState();
  beginNavigation();
  const res = await gotoStudyType(branch, code);
  if (absorbIsCancelled(gen)) checkStop('nav-cancelled', gen);
  if (absorbNavTimeoutIsNavigation(res, unloadSeen)) {
    // ממצא ב-2: pageRedirect בלי endRequest: הזמן פג אחרי שהדף התחיל להיפרק. זו טעינת דף, לא כשל.
    log('[ניווט] הפוסטבק המנווט פג-זמן אחרי שהדף התחיל להיפרק: ממתינים לטעינה');
    return { ok: true, navigated: true };
  }
  if (!res || res.ok === false) {
    if (res && res.notFound) {
      return {
        ok: false, reason: res.reason,
        action: /בעץ/.test(String(res.reason || ''))
          ? `סניף ${branch} לא נמצא ברשימת הסניפים של האתר. בדוק את מספר הסניף, תקן את השורה ולחץ "תקן והרץ שוב"`
          : `סוג לימוד ${code} לא נמצא בסניף ${branch} (או מסומן "סגור"). בדוק בדף המוסד, בלשונית "סוגי לימוד למוסד". אם הוא שם, תקן את השורה ולחץ "תקן והרץ שוב"`,
      };
    }
    return { ok: false, reason: (res && res.reason) || 'הניווט נכשל', action: navFailAction(manualStudyTypeAction(branch, code)) };
  }
  const how = res.method === 'url' ? 'מעבר לדף המוסדות (אין עץ בדף הזה; משם העץ והגריד)'
    : res.method === 'grid' ? 'גריד סוגי-הלימוד בדף המוסד'
      : res.method === 'tree' ? 'עץ הסניפים (טעינת דף; משם הגריד)' : res.method || '?';
  log(`[ניווט] → סניף ${branch} סוג ${code} · ${how}`);
  if (res.status && /סגור/.test(res.status)) log(`[ניווט] שים לב: סוג לימוד ${code} מסומן "${res.status}" בגריד`);
  return { ok: true, navigated: true };
}

// ─── דף תלמיד-חדש ───────────────────────────────────────────────────────────

// יוצאים מדף תלמיד-חדש לדף סוג-הלימוד: דרך העץ אם יש בדף, אחרת דרך דף המוסדות (ומשם העץ והגריד אחרי הטעינה).
async function leaveNewStudentPage(task, recorded, gen) {
  if (absorbIsCancelled(gen)) { log('[תלמיד חדש] ניסיון שבוטל: לא יוצאים מהדף'); return CONTINUE; }
  saveAbsorbState();
  beginNavigation();
  const res = await gotoStudyType(task.branch, task.studyType);
  if (res && res.ok !== false) return NAVIGATED;
  log(`[ניווט] היציאה מדף תלמיד-חדש נכשלה: ${res && res.reason}`);
  if (recorded) {
    recorded.detail = [recorded.detail, res && res.reason].filter(Boolean).join(' | ');
    saveAbsorbState();
  }
  return CONTINUE;
}

// הערת חלונית-מידע שנראתה אחרי "שמירה" (ממצא 12: נכנסת ל-detail של התוצאה, לא רק ליומן).
function pendingSaveNote() {
  return (S.pendingSave && S.pendingSave.note) || '';
}

async function handleNewStudentPage(task, identity, mk, gen, myIdx) {
  log('[תלמיד חדש] נחתנו בדף תלמיד-חדש');

  // ממצא 4: "שמירה" כטעינה מלאה שחזרה לאותו דף (למשל כשל ולידציה בשרת). לא שומרים שוב: אוספים
  // את מה שהדף אומר, רושמים תוצאה, ויוצאים. בלי זה הדף היה מתמלא ונשמר שוב, עד תקרת הנחיתות.
  if (S.justSaved && absorbNormalizeId(S.justSaved) === absorbNormalizeId(identity)) {
    log('[תלמיד חדש] הדף נטען מחדש אחרי "שמירה": לא שומרים שוב');
    const { pop, blocked } = await absorbReadAndHidePopup('אחרי שמירה (טעינה חוזרת)', gen);
    const errs = absorbCollectValidationMessages();
    const note = [pendingSaveNote(), pop ? pop.text : ''].filter(Boolean).join(' | ');
    S.justSaved = null;
    let res;
    if (errs.length) res = mk(ABSORB_STATUS.ERROR, errs.join(' | '), 'תקן את פרטי התלמיד לפי ההודעה ולחץ "תקן והרץ שוב", או השלם ידנית בדף התלמיד באתר');
    else if (blocked) res = blockedResult(mk, pop.text, BLOCKED_OTHER_SAVE_ACTION);
    else res = mk(ABSORB_STATUS.SAVED_UNVERIFIED, note || 'דף תלמיד-חדש נטען מחדש אחרי השמירה; לא ידוע אם נשמר', verifyListAction(task.studyType, task.branch));
    if (!recordResult(res, gen, myIdx)) return CONTINUE;
    return leaveNewStudentPage(task, res, gen);
  }

  const ns = task.newStudent || {};
  const birthDate = ns.birthDate || task.birthDate || '';
  const missing = [];
  if (!ns.firstName) missing.push('שם פרטי');
  if (!ns.lastName) missing.push('שם משפחה');
  if (!birthDate) missing.push('תאריך לידה');

  if (missing.length) {
    log(`[תלמיד חדש] חסרים נתונים (${missing.join(', ')}): לא שומרים`);
    const digitsOnly = /^\d+$/.test(String(identity || ''));
    const res = mk(ABSORB_STATUS.NEW_STUDENT_MISSING, `חסר: ${missing.join(', ')}`,
      `האתר לא מזהה את התלמיד. אם זה תלמיד חדש: לחץ "תקן והרץ שוב" ומלא ${missing.join(', ')}.${digitsOnly ? ' אם מדובר בדרכון: בחר "דרכון" ומלא תאריך לידה וארץ.' : ''}`);
    if (!recordResult(res, gen, myIdx)) return CONTINUE;
    return leaveNewStudentPage(task, res, gen);
  }

  const first = $el(ABSORB_NEW_IDS.firstName);
  const last = $el(ABSORB_NEW_IDS.lastName);
  const birth = $el(ABSORB_NEW_IDS.birthDate);
  if (!first || !last || !birth) return mk(ABSORB_STATUS.ERROR, 'שדות דף תלמיד-חדש לא נמצאו', 'מלא את פרטי התלמיד החדש ידנית בדף שנפתח ולחץ "שמירה"');

  await absorbSetAndWait(first, ns.firstName);
  await absorbSetAndWait(last, ns.lastName);
  await absorbSetAndWait(birth, birthDate);
  if (ns.gender) {
    const g = $el(ABSORB_NEW_IDS.gender);
    if (g) {
      const r = await absorbSelectOption(g, ns.gender, 'מגדר', ABSORB_GENDER_LABELS[ns.gender]);
      if (!r.ok) return mk(ABSORB_STATUS.ERROR, r.reason, 'תקן בשורה את המגדר (זכר או נקבה) ולחץ "תקן והרץ שוב", או בחר ידנית בדף התלמיד ולחץ "שמירה"');
    }
  }
  if (ns.familyStatus) {
    const f = $el(ABSORB_NEW_IDS.familyStatus);
    if (f) {
      const r = await absorbSelectOption(f, ns.familyStatus, 'מצב משפחתי', ABSORB_FAMILY_STATUS_LABELS[ns.familyStatus]);
      if (!r.ok) return mk(ABSORB_STATUS.ERROR, r.reason, 'תקן בשורה את המצב המשפחתי (רווק, נשוי, גרוש או אלמן) ולחץ "תקן והרץ שוב", או בחר ידנית בדף התלמיד ולחץ "שמירה"');
    }
  }
  await sleepCheckStop(200, gen);
  checkStop('new-student-before-save', gen);

  const saveBtn = $el(ABSORB_NEW_IDS.saveBtn);
  if (!saveBtn) return mk(ABSORB_STATUS.ERROR, 'כפתור "שמירה" לא נמצא בדף תלמיד-חדש', 'שמור ידנית בדף התלמיד');
  const v = absorbRunClientValidation('Validation');
  if (!v.ok) {
    return mk(ABSORB_STATUS.ERROR, 'ולידציה בדף תלמיד-חדש: ' + (v.messages.join(' | ') || 'שדה לא תקין'),
      'תקן בשורה: שם פרטי ושם משפחה באותיות עבריות בלבד, תאריך לידה יום/חודש/שנה וגיל 16 לפחות. ואז "תקן והרץ שוב"');
  }

  // "שמירה" עלולה לטעון דף אחר. מסמנים לפני, כדי שההמשך ידע לאמת "נקלט (תלמיד חדש)".
  // ממצא 4: pendingSave חי ב-S ונשמר בכל saveAbsorbState עד רישום התוצאה של השורה הזו.
  S.pendingSave = { idx: myIdx, identity, note: '' };
  S.justSaved = identity;
  saveAbsorbState();
  beginNavigation();
  log('[תלמיד חדש] שמירה…');
  const wait = absorbFireElement(saveBtn, { startTimeoutMs: 3000, totalTimeoutMs: SAVE_BUDGET_MS });
  const outcome = await absorbWaitOutcome(wait, SAVE_BUDGET_MS, gen);
  log(`[תלמיד חדש] תוצאת השמירה: ${outcome.kind}`);
  await sleepCheckStop(300, gen);

  const { pop, blocked } = await absorbReadAndHidePopup('אחרי שמירת תלמיד חדש', gen);
  if (pop && pop.text && S.pendingSave) { S.pendingSave.note = pop.text; saveAbsorbState(); } // ממצא 12
  if (blocked) {
    S.justSaved = null;
    S.pendingSave = null;
    saveAbsorbState();
    return blockedResult(mk, pop.text, BLOCKED_OTHER_SAVE_ACTION);
  }

  // ממצא ב-6: לפי הכתובת, לא לפי getPage: "שמירה" שנשארת באותו מסמך משנה את hidStudentState מ--1
  // ל-1, ואז getPage מסווג 'other' והתלמיד היה מקבל "נשמר - לאמת ידנית" במקום מעבר לרשימה ואימות.
  const hrefNow = (typeof location !== 'undefined' && location.href) || '';
  if (classifyUrl(hrefNow) === 'newStudent') {
    const errs = absorbCollectValidationMessages();
    if (errs.length) {
      S.justSaved = null;
      S.pendingSave = null;
      saveAbsorbState();
      return mk(ABSORB_STATUS.ERROR, errs.join(' | '), 'תקן את פרטי התלמיד לפי ההודעה ולחץ "תקן והרץ שוב", או השלם ידנית בדף התלמיד באתר');
    }
    // נשארנו בדף (עם או בלי הודעת הצלחה): האמת נמצאת ברשימת התלמידים של סוג-הלימוד.
    log('[תלמיד חדש] נשארנו בדף אחרי השמירה: עוברים לרשימת התלמידים לאימות');
    beginNavigation();
    const res = await gotoStudyType(task.branch, task.studyType);
    if (res && res.ok !== false) return NAVIGATED;
    S.justSaved = null;
    return mk(ABSORB_STATUS.SAVED_UNVERIFIED, [pendingSaveNote(), 'השמירה בוצעה אך לא ניתן היה לחזור לרשימת התלמידים'].filter(Boolean).join(' | '), verifyListAction(task.studyType, task.branch));
  }

  // הדף התחלף בלי טעינה מלאה (נדיר): אם זה דף סוג-הלימוד: מאמתים כאן.
  return verifyAfterNewStudent(task, identity, mk, gen);
}

async function verifyAfterNewStudent(task, identity, mk, gen) {
  const page = getPage();
  const note = pendingSaveNote();
  if (page.kind === 'studyType' && page.studyType === String(task.studyType)) {
    await absorbActivateStudentsTab();
    const input = $el(ABSORB_IDS.searchInput);
    const btn = $el(ABSORB_IDS.searchBtn);
    if (input && btn) {
      const search = await absorbSearch(input, btn, identity, gen);
      if (search.executed) {
        const grid = analyzeCurrentGrid(identity, search);
        if (grid.found) {
          S.justSaved = null;
          return mk(ABSORB_STATUS.OK_NEW, note, '');
        }
        if (grid.unreadable) {
          S.justSaved = null;
          return mk(ABSORB_STATUS.VERIFY, [note, absorbUnreadableGridDetail(search.count)].filter(Boolean).join(' | '), searchListAction(task.studyType, task.branch));
        }
        if (grid.singleOther) {
          S.justSaved = null;
          return mk(ABSORB_STATUS.VERIFY, [note, `ברשימה שורה אחת עם מזהה אחר: ${grid.singleOther}`].filter(Boolean).join(' | '), searchListAction(task.studyType, task.branch));
        }
      }
    }
  }
  S.justSaved = null;
  return mk(ABSORB_STATUS.SAVED_UNVERIFIED, [note, 'התלמיד נשמר; הקליטה לא אומתה ברשימה'].filter(Boolean).join(' | '), verifyListAction(task.studyType, task.branch));
}

// ─── תלמיד יחיד ─────────────────────────────────────────────────────────────
export async function processStudent(task, gen) {
  const myIdx = S.curIdx;
  const identity = task.idType === 'tz' ? padId9(task.identity) : String(task.identity).trim();
  const mk = (status, detail, action) => makeAbsorbResult(task, status, detail, action);
  const branch = normalizeBranch(task.branch);
  const code = String(task.studyType);

  log(`▶ סניף ${branch} · סוג ${code} · ${maskId(identity)} · ${task.idType === 'passport' ? 'דרכון' : 'ת.ז.'}`);
  checkStop('start', gen);

  // נחתנו בדף תלמיד-חדש (אחרי "אישור" במודאל שטען דף חדש)
  if (getPage().kind === 'newStudent') {
    if (absorbNewStudentPageMatches(identity)) return handleNewStudentPage(task, identity, mk, gen, myIdx);
    log('[תלמיד חדש] הדף שייך למזהה אחר: יוצאים ממנו');
    const left = await leaveNewStudentPage(task, null, gen);
    if (left === NAVIGATED) return NAVIGATED;
    return mk(ABSORB_STATUS.ERROR, 'נפתח דף תלמיד-חדש של מזהה אחר ולא ניתן היה לצאת ממנו', manualStudyTypeAction(branch, code));
  }

  if (task.idType === 'passport') {
    if (!task.birthDate) return mk(ABSORB_STATUS.ERROR, 'דרכון ללא תאריך לידה', 'מלא בשורה תאריך לידה (יום/חודש/שנה) ולחץ "תקן והרץ שוב"');
    if (!task.countryValue) return mk(ABSORB_STATUS.ERROR, `ארץ דרכון חסרה או לא מוכרת: "${task.country || 'ריק'}"`, 'בחר ארץ מהרשימה בשורה ולחץ "תקן והרץ שוב"');
  }

  // ── שלב 1: הדף הנכון ──
  const nav = await ensureStudyTypePage(task, gen);
  if (!nav.ok) return mk(ABSORB_STATUS.ERROR, nav.reason, nav.action);
  if (nav.navigated) return NAVIGATED;
  checkStop('after-nav', gen);
  await absorbActivateStudentsTab(); // ממצא 9: ממתינים ל-postback של הלשונית לפני החיפוש
  await sleepCheckStop(250, gen);

  // ── שלב 2: חיפוש מקדים ──
  const searchInput = $el(ABSORB_IDS.searchInput);
  const searchBtn = $el(ABSORB_IDS.searchBtn);
  if (!searchInput || !searchBtn) return mk(ABSORB_STATUS.ERROR, 'שדה או כפתור החיפוש ברשימת התלמידים לא נמצאו', 'פתח את הלשונית "רשימת תלמידים" בדף סוג-הלימוד, רענן, והרץ שוב. אם חוזר: ייתכן שאין לך הרשאה לסוג לימוד זה');
  let pre = await absorbSearch(searchInput, searchBtn, identity, gen);
  let decision = absorbPrecheckDecision(pre);
  if (decision === 'retry') {
    log('[חיפוש] התווית מדווחת תוצאות אך הרשימה לא התרעננה: חיפוש חוזר');
    await sleepCheckStop(500, gen);
    pre = await absorbSearch(searchInput, searchBtn, identity, gen);
    decision = absorbPrecheckDecision(pre);
    if (decision === 'retry') return mk(ABSORB_STATUS.ERROR, `החיפוש דיווח ${pre.count} תוצאות אך הרשימה לא התרעננה`, ABSORB_GRID_STALE_ACTION);
  }
  if (decision !== 'analyze') return mk(ABSORB_STATUS.ERROR, absorbSearchFailReason(pre), ABSORB_SEARCH_FAILED_ACTION);

  const justSaved = S.justSaved && absorbNormalizeId(S.justSaved) === absorbNormalizeId(identity);
  const savedNote = justSaved ? pendingSaveNote() : '';
  // ממצא ב-9: "אישור" שנלחץ לשורה הזו והביא טעינה מלאה של אותו דף: "נמצא ברשימה" = נקלט, לא "כבר קיים".
  const justConfirmed = !!(S.pendingConfirm && S.pendingConfirm.idx === myIdx && absorbNormalizeId(S.pendingConfirm.identity) === absorbNormalizeId(identity));
  const preGrid = analyzeCurrentGrid(identity, pre);
  if (preGrid.found) {
    const via = preGrid.matchType === 'single-row-fallback' ? 'התאמה לפי שורה יחידה ברשימה' : '';
    if (justSaved) { S.justSaved = null; log('[תלמיד חדש] נמצא ברשימה אחרי השמירה → נקלט'); return mk(ABSORB_STATUS.OK_NEW, [savedNote, via].filter(Boolean).join(' | '), ''); }
    if (justConfirmed) { log('[אישור] הדף נטען מחדש אחרי "אישור" והתלמיד ברשימה → נקלט'); return mk(ABSORB_STATUS.OK, ['אומת ברשימה אחרי טעינת הדף', via].filter(Boolean).join(' | '), ''); }
    log('[קליטה] כבר קיים בסוג הלימוד');
    return mk(ABSORB_STATUS.EXISTS, via, '');
  }
  if (preGrid.unreadable) {
    // ממצא ב-3: התווית מדווחת תוצאות אך לא נקראו מזהים: לא לוחצים "קליטה" על תלמיד שאולי ברשימה.
    S.justSaved = null;
    log(`[חיפוש] התווית מדווחת ${pre.count} תוצאות אך לא נקראו מזהים ברשימה: לאמת ידנית`);
    return mk(ABSORB_STATUS.VERIFY, [savedNote, absorbUnreadableGridDetail(pre.count)].filter(Boolean).join(' | '), searchListAction(code, branch));
  }
  if (preGrid.singleOther) {
    // ממצא 10: החיפוש החזיר שורה אחת עם מזהה אחר. לא הצלחה ולא "לא נמצא": המשתמש מאמת.
    S.justSaved = null;
    log(`[קליטה] ברשימה שורה אחת עם מזהה אחר (${maskId(preGrid.singleOther)}): לאמת ידנית`);
    return mk(ABSORB_STATUS.VERIFY, [savedNote, `ברשימה שורה אחת עם מזהה אחר: ${preGrid.singleOther}`].filter(Boolean).join(' | '), searchListAction(code, branch));
  }
  if (preGrid.leaving) {
    // #4: הרישום הקיים מסתיים בתאריך עתידי: עדיין רשום, אבל לא יישאר. לא הצלחה, ולא קולטים בלי החלטה של המשתמש.
    S.justSaved = null;
    log(`[קליטה] רשום עם תאריך עזיבה שעוד לא הגיע (${preGrid.departDate}): לבדוק ידנית`);
    return mk(ABSORB_STATUS.VERIFY, [savedNote, `רשום בסוג הלימוד עם תאריך עזיבה ${preGrid.departDate}, שעוד לא הגיע`].filter(Boolean).join(' | '),
      'התלמיד עדיין רשום, והרישום יסתיים בתאריך הזה. אם הוא ממשיך ללמוד, טפל בעזיבה באתר, או הרץ את הקליטה שוב אחרי התאריך');
  }
  if (justSaved) {
    // נשמר בדף תלמיד-חדש אך לא ברשימה: לא קולטים שוב, מדווחים לבדיקה ידנית.
    S.justSaved = null;
    return mk(ABSORB_STATUS.SAVED_UNVERIFIED, [savedNote, 'התלמיד נשמר בדף תלמיד-חדש אך לא נמצא ברשימת התלמידים'].filter(Boolean).join(' | '), verifyListAction(code, branch));
  }
  if (preGrid.ended) log(`[קליטה] ברשימה רק רישום קודם שהסתיים ב-${preGrid.departDate}: ממשיכים לקליטה`);
  checkStop('after-precheck', gen);

  // ── שלב 3: "קליטה" ──
  const absorbBtn = absorbButtonEl(); // F5: לפי סיומת btnStudentAcceptence3, לא לפי מזהה מלא
  if (!absorbBtn) return mk(ABSORB_STATUS.ERROR, 'כפתור "קליטה" לא נמצא בדף', `בדוק שיש לך הרשאת קליטה לסוג לימוד זה ושאינו "סגור"; אם יש, ${MANUAL_ABSORB_ACTION}`);
  try {
    const click = await absorbFireElement(absorbBtn, { startTimeoutMs: 3000, totalTimeoutMs: ABSORB_CLICK_BUDGET_MS });
    if (!click.ok) log(`[קליטה] postback לא תקין: ${click.reason}`);
    await sleepCheckStop(300, gen);

    let popupDetail = '';
    const afterOpen = await absorbReadAndHidePopup('אחרי "קליטה"', gen);
    if (afterOpen.pop) {
      popupDetail = afterOpen.pop.text;
      if (afterOpen.blocked) return blockedResult(mk, popupDetail, 'האתר מבקש אישור "המשך". הכלי לא מאשר לבד: לחץ "קליטה" ידנית, קרא את ההודעה והחלט');
    }
    checkStop('after-absorb-click', gen);

    // ── שלב 4: המודאל ──
    let modalOpen = absorbModalVisible();
    if (!modalOpen) {
      try { await waitFor(() => absorbModalVisible(), { timeout: 4000, interval: 100 }); modalOpen = true; } catch (e) { modalOpen = false; }
    }
    if (!modalOpen) {
      return mk(ABSORB_STATUS.ERROR, popupDetail || 'חלון הקליטה לא נפתח',
        popupDetail ? 'המערכת החזירה הודעה במקום לפתוח את חלון הקליטה. קרא אותה בעמודת "פירוט" וטפל ידנית' : 'לחץ "קליטה" ידנית בדף סוג-הלימוד ובדוק אם מופיעה הודעה');
    }

    const idTypeValue = task.idType === 'passport' ? '2' : '1';
    const ddlType = $el(ABSORB_IDS.idTypeDdl);
    if (ddlType && ddlType.value !== idTypeValue) {
      await absorbSetAndWait(ddlType, idTypeValue, { select: true });
      await sleepCheckStop(150, gen);
    }
    const modalId = $el(ABSORB_IDS.modalId);
    if (!modalId) return mk(ABSORB_STATUS.ERROR, 'שדה המזהה בחלון הקליטה לא נמצא', MANUAL_ABSORB_ACTION);
    await absorbSetAndWait(modalId, identity);
    await sleepCheckStop(120, gen);

    if (task.idType === 'passport') {
      const birthEl = $el(ABSORB_IDS.birthDate);
      if (!birthEl) return mk(ABSORB_STATUS.ERROR, 'שדה תאריך לידה בחלון הקליטה לא נמצא', MANUAL_ABSORB_ACTION);
      await absorbSetAndWait(birthEl, task.birthDate);
      await sleepCheckStop(120, gen);
      const countryEl = $el(ABSORB_IDS.countryDdl);
      if (!countryEl) return mk(ABSORB_STATUS.ERROR, 'שדה ארץ דרכון בחלון הקליטה לא נמצא', MANUAL_ABSORB_ACTION);
      const country = await absorbSelectOption(countryEl, task.countryValue, 'ארץ', task.country);
      if (!country.ok) return mk(ABSORB_STATUS.ERROR, country.reason, 'בחר ארץ מהרשימה בשורה ולחץ "תקן והרץ שוב"');
      await sleepCheckStop(150, gen);
    }

    // סקירת ישן-חדש 1.11.2026: שדה ריק = היום, ונכתב במפורש (כמו בישן): המודאל של האתר זוכר תאריך קודם באותה טעינה
    const startDate = absorbResolveStartDate(startDateFromPanel());
    {
      const startEl = $el(ABSORB_IDS.startDate);
      if (startEl && startEl.value !== startDate) await absorbSetAndWait(startEl, startDate);
    }
    // סבב רטוב 31.10.2026: האתר דורש תאריך קליטה >= היום (cvalAcceptanceDate). היומן מספר מה נשלח בפועל.
    try { const d = $el(ABSORB_IDS.startDate); if (d) log(`[מודאל] תאריך תחילת לימודים בחלון: "${d.value || ''}"`); } catch (e) { /* יומן בלבד */ }
    checkStop('after-fields', gen);

    // ── שלב 5: אישור ──
    const confirmBtn = $el(ABSORB_IDS.confirmBtn);
    if (!confirmBtn) return mk(ABSORB_STATUS.ERROR, 'כפתור "אישור" לא נמצא בחלון הקליטה', MANUAL_ABSORB_ACTION);
    const v = absorbRunClientValidation('PopValidation');
    if (!v.ok) return mk(ABSORB_STATUS.ERROR, 'ולידציה בחלון הקליטה: ' + (v.messages.join(' | ') || 'שדה לא תקין'), 'תקן בשורה את המספר, תאריך הלידה או הארץ לפי ההודעה, ולחץ "תקן והרץ שוב"');

    // "אישור" עלול לטעון דף תלמיד-חדש, או (ממצא ב-9) לטעון מחדש את אותו דף: מסמנים לפני.
    // ניסיון חוזר לא מוחק את הסימון שהרישום הקודם אולי הסתיים (#5)
    S.pendingConfirm = { idx: myIdx, identity, endedPrevious: !!(justConfirmed && S.pendingConfirm.endedPrevious) };
    saveAbsorbState();
    beginNavigation();
    const confirmWait = absorbFireElement(confirmBtn, { startTimeoutMs: 3000, totalTimeoutMs: CONFIRM_BUDGET_MS });
    const outcome = await absorbWaitOutcome(confirmWait, CONFIRM_BUDGET_MS, gen);
    log(`[אישור] תוצאה: ${outcome.kind}`);

    // ── שלב 6: דף תלמיד-חדש באותו מסמך (נדיר; בדרך כלל זו טעינה מלאה שממשיכה ב-resume) ──
    if (getPage().kind === 'newStudent') {
      if (absorbNewStudentPageMatches(identity)) return handleNewStudentPage(task, identity, mk, gen, myIdx);
      const res = mk(ABSORB_STATUS.ERROR, 'נפתח דף תלמיד-חדש של מזהה אחר', searchListAction(code, branch));
      if (!recordResult(res, gen, myIdx)) return CONTINUE;
      return leaveNewStudentPage(task, res, gen);
    }

    // ── שלב 7: הודעה → מודאל → אימות ──
    await sleepCheckStop(300, gen);
    const afterConfirm = await absorbAfterConfirmPopup(gen, task);
    if (afterConfirm.pop) {
      // אחרי "המשך" של #5 נוסח התשובה לא ידוע, ולכן הודעה לא מוכרת לא קובעת לבד: קודם בודקים ברשימה.
      if (afterConfirm.blocked && !afterConfirm.endedPrevious) return blockedResult(mk, afterConfirm.pop.text, 'האתר מבקש אישור "המשך". הכלי לא מאשר לבד: בצע את הקליטה ידנית באתר והחלט על ההודעה');
      if (afterConfirm.pop.kind === 'error') return mk(absorbShortStatus(ABSORB_STATUS.ERROR, afterConfirm.pop.text), afterConfirm.pop.text, 'האתר דיווח על תקלה בקליטה. נסה שוב ("תקן והרץ שוב"), או ידנית באתר: "קליטה" בדף סוג-הלימוד, אותם פרטים, "אישור". אם גם ידנית נכשל, זו תקלה באתר (לפנות לתמיכה)');
      popupDetail = afterConfirm.pop.text;
    }
    if (absorbModalVisible()) {
      const errs = absorbCollectValidationMessages();
      return mk(ABSORB_STATUS.NOT_COMPLETED, errs.join(' | ') || popupDetail || 'חלון הקליטה נשאר פתוח', 'פתח את חלון הקליטה ידנית באתר, קרא את ההודעה, תקן את השורה ולחץ "תקן והרץ שוב"');
    }
    checkStop('before-verify', gen);

    const verifyInput = $el(ABSORB_IDS.searchInput);
    const verifyBtn = $el(ABSORB_IDS.searchBtn);
    if (!verifyInput || !verifyBtn) return mk(ABSORB_STATUS.SAVED_UNVERIFIED, popupDetail || 'שדות החיפוש נעלמו אחרי הקליטה', verifyListAction(code, branch));
    const verify = await absorbSearch(verifyInput, verifyBtn, identity, gen);
    if (!verify.executed) return mk(ABSORB_STATUS.SAVED_UNVERIFIED, absorbSearchFailReason(verify), ABSORB_SEARCH_FAILED_ACTION);
    const found = analyzeCurrentGrid(identity, verify);
    if (found.found) { log('◀ נקלט'); return mk(ABSORB_STATUS.OK, popupDetail || (found.matchType === 'single-row-fallback' ? 'התאמה לפי שורה יחידה ברשימה' : ''), ''); }
    if (found.unreadable) {
      log(`◀ הרשימה מדווחת ${verify.count} תוצאות אך לא נקראו מזהים: לאמת ידנית`);
      return mk(ABSORB_STATUS.VERIFY, [popupDetail, absorbUnreadableGridDetail(verify.count)].filter(Boolean).join(' | '), searchListAction(code, branch));
    }
    if (found.singleOther) {
      log(`◀ ברשימה שורה אחת עם מזהה אחר (${maskId(found.singleOther)}): לאמת ידנית`);
      return mk(ABSORB_STATUS.VERIFY, [popupDetail, `ברשימה שורה אחת עם מזהה אחר: ${found.singleOther}`].filter(Boolean).join(' | '), searchListAction(code, branch));
    }
    if (afterConfirm.endedPrevious && afterConfirm.blocked) return blockedResult(mk, popupDetail, 'האתר ביקש אישור נוסף, והכלי לא מאשר אותו לבד. קרא את ההודעה, ואם צריך השלם את הקליטה ידנית');
    if (found.ended || found.leaving) {
      // #4: השורה הישנה הייתה ברשימה גם לפני הקליטה, ולכן אינה ראיה.
      log(`◀ לא אומת: ברשימה רק רישום קודם עם תאריך עזיבה ${found.departDate}`);
      const old = found.ended ? `ברשימה רק רישום קודם שהסתיים ב-${found.departDate}` : `ברשימה רק רישום עם תאריך עזיבה ${found.departDate}`;
      return mk(ABSORB_STATUS.UNVERIFIED, [popupDetail, old].filter(Boolean).join(' | '), activeRowAction(code, branch));
    }
    log('◀ לא אומת ברשימה');
    return mk(ABSORB_STATUS.UNVERIFIED, popupDetail || 'לא נמצא ברשימה אחרי הקליטה', searchListAction(code, branch));
  } finally {
    try {
      // סבב רטוב 31.10.2026: "עצור" אחרי שה-postback של "קליטה" כבר יצא משאיר את חלון הקליטה פתוח
      // (עם רקע שחוסם את הדף, כולל העץ). סגירה ב"ביטול" היא בטוחה: שום דבר לא נשלח. שאר הדף: לא נוגעים.
      if (absorbIsCancelled(gen)) {
        if (absorbModalVisible()) { log('[מודאל] ניסיון שבוטל: סוגרים את חלון הקליטה ב"ביטול", לא נוגעים בשאר הדף'); await absorbCloseAcceptModal(); }
        else log('[מודאל] ניסיון שבוטל: לא נוגעים בדף');
      } else if (absorbModalVisible()) await absorbCloseAcceptModal();
    } catch (e) { /* אצווה לא נתקעת */ }
  }
}

function startDateFromPanel() {
  try { const v = S.hooks.getStartDate ? S.hooks.getStartDate() : ''; return v ? String(v).trim() : ''; } catch (e) { return ''; }
}

function continueOtherInstituteFromPanel() {
  try { return !!(S.hooks.getContinueOtherInstitute && S.hooks.getContinueOtherInstitute()); } catch (e) { return false; }
}

function continueSameInstituteFromPanel() {
  try { return !!(S.hooks.getContinueSameInstitute && S.hooks.getContinueSameInstitute()); } catch (e) { return false; }
}

// ─── חלונית ההודעה אחרי "אישור" (סבב רטוב 31.10.2026) ────────────────────────
// האתר מזהיר על תלמיד "רשום כבר במוסד אחר" ומבקש "המשך" (= מעבר בין מוסדות; לימודיו שם מסתיימים).
// ברירת-המחדל נשארת: לא מאשרים לבד → "נחסם". רק כשבעל-המערכת סימן בפאנל "אשר המשך" בתחילת הריצה,
// לוחצים "המשך", ממתינים ל-postback, וקוראים את ההודעה הבאה (באתר: "הצלחה מעבר תלמיד הצליח").
// #5: "רשום כבר במוסד זה" (מעבר סוג לימוד; הלימודים הקודמים כאן מסתיימים) מאושרת רק ב"אשר מעבר סוג לימוד", וכל אישור תקף
// לאזהרה שלו בלבד. נוסח התשובה של האתר במקרה הזה לא ידוע: נרשם ביומן, והרשימה קובעת (endedPrevious).
// כל חלונית אחרת עם "המשך" (טקסט שונה) נשארת "נחסם" גם כשהאפשרויות מסומנות.
async function absorbAfterConfirmPopup(gen, task) {
  const pop = readMessagePopup();
  if (!pop) return { pop: null, blocked: false };
  const confirmKind = !!pop.hasContinue && pop.kind !== 'success';
  const approval = confirmKind ? absorbPopupApproval(pop.text, { other: S.continueOtherInstitute, same: S.continueSameInstitute && !otherRowOfStudent(task) }) : null;
  const same = approval === 'same';
  if (!approval) {
    return absorbReadAndHidePopup('אחרי אישור', gen);
  }
  log(`[הודעה] אחרי אישור: ${maskIdsInText(pop.text)} · סוג=${pop.kind} · כפתורים=[${(pop.buttons || []).join(', ')}]`);
  log(same ? '[המשך] "אשר מעבר סוג לימוד" מסומן בפאנל: לוחצים "המשך" (הלימודים הקודמים במוסד מסתיימים)'
    : '[המשך] "אשר המשך" מסומן בפאנל: לוחצים "המשך" (מעבר בין מוסדות; לימודיו במוסד האחר מסתיימים)');
  const pressed = pressMessagePopupContinueAsync();
  if (!pressed.pressed) { log('[המשך] כפתור "המשך" לא נמצא: נשאר "נחסם"'); return { pop, blocked: true }; }
  if (same && S.pendingConfirm) { S.pendingConfirm.endedPrevious = true; saveAbsorbState(); } // לפני ההמתנה: שורד timeout, "עצור" וטעינת דף
  if (pressed.wait) await pressed.wait;
  await sleepCheckStop(300, gen);
  const after = await absorbReadAndHidePopup('אחרי המשך', gen);
  if (same) {
    if (!after.pop) log('[המשך] אחרי "המשך" לא הופיעה הודעה: בודקים ברשימה');
    return { pop: after.pop || pop, blocked: after.blocked, continued: true, endedPrevious: true };
  }
  if (after.pop && after.pop.kind !== 'success') return { pop: after.pop, blocked: !!after.blocked };
  return { pop: after.pop || pop, blocked: false, continued: true };
}

// ─── timeout + ניסיון חוזר אחד ──────────────────────────────────────────────
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const clearAll = () => { clearTimeout(timer); clearInterval(poller); };
    const timer = setTimeout(() => { clearAll(); reject(new Error(`תהליך תקוע: חרג מ-${Math.round(ms / 1000)} שניות`)); }, ms);
    const poller = setInterval(() => { if (absorbIsStopped()) { clearAll(); reject(absorbStopError('timeout-poller')); } }, 200);
    promise.then((val) => { clearAll(); resolve(val); }, (err) => { clearAll(); reject(err); });
  });
}

export async function processStudentSafe(task) {
  const myIdx = S.curIdx;
  const errResult = (detail) => makeAbsorbResult(task, ABSORB_STATUS.ERROR, detail, manualRowAction());
  try {
    return await withTimeout(processStudent(task, absorbNextGeneration()), ABSORB_STUDENT_TIMEOUT_MS);
  } catch (err) {
    if (isAbsorbStopError(err)) throw err;
    absorbNextGeneration();
    log(`[ניסיון 1] ${isAbsorbCancelError(err) ? 'בוטל' : 'נכשל'}: ${err && err.message}`);
    await absorbCloseAcceptModal();
    if (absorbIsStopped()) throw absorbStopError('between-attempts');
    if (!absorbShouldRecord(S.lastRecordedIdx, myIdx)) { log('[ניסיון 2] לא נדרש: התוצאה לשורה הזו כבר נרשמה'); return CONTINUE; }
    try {
      await sleep(1000);
      log(`[ניסיון 2] ${maskId(task.identity)}`);
      return await withTimeout(processStudent(task, absorbNextGeneration()), ABSORB_STUDENT_TIMEOUT_MS);
    } catch (err2) {
      if (isAbsorbStopError(err2)) throw err2;
      log(`[ניסיון 2] ${isAbsorbCancelError(err2) ? 'בוטל' : 'נכשל'}: ${err2 && err2.message}: מדלגים`);
      await absorbCloseAcceptModal();
      if (!absorbShouldRecord(S.lastRecordedIdx, myIdx)) return CONTINUE;
      return errResult(`2 ניסיונות: ${err2 && err2.message}`);
    }
  }
}

// #5: אחרי "המשך" על "רשום כבר במוסד זה" הרישום הקודם אולי כבר הסתיים. כל תוצאה של השורה שאינה הצלחה אומרת את זה (גם
// אחרי timeout, "עצור" או טעינת דף), כדי שתלמיד לא יישאר בלי רישום בלי שיידעו.
function noteEndedPrevious(result, idx) {
  const p = S.pendingConfirm;
  if (p && p.endedPrevious && p.idx === idx && !isAbsorbSuccess(result.status)) result.action = `${SAME_CONTINUED_NOTE} ${result.action}`;
  return result;
}

// ─── התור ───────────────────────────────────────────────────────────────────
function recordResult(result, gen, idx) {
  const at = typeof idx === 'number' ? idx : S.curIdx;
  if (absorbIsCancelled(gen)) { log('[תוצאה] ניסיון שבוטל ניסה לרשום תוצאה: מתעלמים'); return false; }
  if (!absorbShouldRecord(S.lastRecordedIdx, at)) { log(`[תוצאה] לשורה ${at + 1} כבר נרשמה תוצאה`); return false; }
  S.lastRecordedIdx = at;
  S.results.push(noteEndedPrevious(result, at));
  // סבב רטוב 1.11.2026: "נקלט" נרשם ביומן ב-◀, אבל "נחסם" / "שגיאה" / "לא נמצא" לא, ובקריאת היומן נראו כשורות בלי תוצאה.
  // "נקלט" כבר נרשם במקום שבו אומת; "נעצר" מסוכם בשורת ⛔ אחת (ולא שורה לכל תלמיד).
  if (!/^(נקלט|נעצר)/.test(String(result && result.status || ''))) log(`◀ ${result.status}`);
  S.curIdx = Math.max(S.curIdx, at + 1);
  if (S.pendingSave && S.pendingSave.idx === at) S.pendingSave = null; // ממצא 4: השמירה נסגרה עם השורה
  if (S.pendingConfirm && S.pendingConfirm.idx === at) S.pendingConfirm = null; // ממצא ב-9
  absorbResetLandings();
  saveAbsorbState();
  hook('onResult', result, S.results);
  return true;
}

// ─── נעילת-ריצה בין לשוניות ובין כלים (ממצא 5; סקירה סופית 1.11.2026: משותפת לכל הכלים ב-core/lock.js) ───
const ABSORB_LOCK_TOOL = 'absorb';

// false = ריצה אחרת (לשונית אחרת, או כלי אחר באותה לשונית) פעילה עכשיו. הפאנל מציג את ההודעה (hook onLocked).
function takeRunLock(where) {
  const held = holdRunLock(ABSORB_LOCK_TOOL);
  if (held.ok) return true;
  log(`[נעילה] ${where}: ${held.message}`);
  hook('onLocked', held.message);
  return false;
}

function absorbDropRunLock() {
  dropRunLock(ABSORB_LOCK_TOOL);
}

function fillRemaining(status, detail, action) {
  while (S.curIdx < S.queue.length) {
    S.results.push(noteEndedPrevious(makeAbsorbResult(S.queue[S.curIdx], status, detail, action), S.curIdx));
    S.curIdx++;
  }
  S.lastRecordedIdx = S.curIdx - 1;
  saveAbsorbState();
}

function finishRun() {
  S.running = false;
  navigating = false;
  clearAbsorbState();
  clearAbsorbStop();
  absorbDropRunLock(); // ממצא 5
  const report = buildRemainingReport(S.results);
  saveAbsorbLastResults(S.results, report, S.listed); // ממצא 6: תמונת-תוצאות אחרונה שורדת טעינת-דף
  log(`═══ סיום · ${report.summary}`);
  hook('onDone', S.results, report);
}

export async function runQueue() {
  S.running = true;
  navigating = false;
  clearWatchdog();
  watchUnload();
  holdRunLock(ABSORB_LOCK_TOOL); // ההמשך אחרי טעינת-דף: הנעילה שלנו (אותה לשונית), הריענון מתחיל מחדש
  log(`🚀 ריצה: ${S.queue.length} תלמידים, מתחילים בשורה ${S.curIdx + 1}`);
  hook('onStart', S.queue, S.curIdx);

  while (S.curIdx < S.queue.length) {
    if (absorbIsStopped()) {
      log('⛔ נעצר: ממלאים את שארית התור');
      fillRemaining(ABSORB_STATUS.STOPPED, 'לא עובד (נעצר)', 'לא רץ. לחץ "תקן והרץ שוב" כדי להריץ את מי שנותר');
      break;
    }
    const taskIdx = S.curIdx;
    const task = S.queue[taskIdx];
    hook('onProgress', taskIdx, S.queue.length, task);

    let result;
    try {
      result = await processStudentSafe(task);
    } catch (stopErr) {
      log(`⛔ נעצר באמצע עיבוד: ${stopErr && stopErr.message}`);
      recordResult(makeAbsorbResult(task, ABSORB_STATUS.STOPPED, 'נעצר באמצע עיבוד', 'בדוק את מצב התלמיד באתר, ואז "תקן והרץ שוב"'), null, taskIdx);
      fillRemaining(ABSORB_STATUS.STOPPED, 'לא עובד (נעצר)', 'לא רץ. לחץ "תקן והרץ שוב" כדי להריץ את מי שנותר');
      break;
    }

    if (result === NAVIGATED || (result && result.__navigated)) {
      S.running = false;
      log('… טעינת דף: ההמשך אחרי הטעינה');
      armWatchdog(taskIdx);
      return;
    }
    if (result === CONTINUE || (result && result.__continue)) {
      if (S.curIdx <= taskIdx) {
        recordResult(makeAbsorbResult(task, ABSORB_STATUS.ERROR, 'לא נרשמה תוצאה לשורה הזו', manualRowAction()), null, taskIdx);
      }
      S.curIdx = Math.max(S.curIdx, taskIdx + 1);
      saveAbsorbState();
      await sleep(250);
      continue;
    }
    recordResult(result, null, taskIdx);
    await sleep(250);
  }
  finishRun();
}

// מחזיר false כשלשונית אחרת רצה (ממצא 5); אחרת את ה-Promise של הריצה.
// #5: ‏listed = כל שורות הטבלה, גם מי שלא ירוץ. ‏rerun = המשך של הריצה הקודמת: בטבלה נשאר רק מי שדורש טיפול, ולכן מצרפים ממנה
// את מי שהופיע בה פעמיים (ורק אותו: מי שהופיע פעם אחת וסוג הלימוד שלו תוקן אינו כפול).
export async function absorbStartRun(tasks, { listed = [], rerun = false } = {}) {
  if (!takeRunLock('התחלה')) return false;
  clearAbsorbStop();
  absorbNextGeneration();
  clearWatchdog();
  absorbResetRun();
  absorbResetLandings();
  S.queue = Array.isArray(tasks) ? tasks.slice() : [];
  const before = (rerun && (loadAbsorbLastResults() || {}).listed) || [];
  S.listed = listed.concat(before.filter((r) => otherRowOfStudent(r, before)));
  S.startedAt = new Date().toISOString();
  S.continueOtherInstitute = continueOtherInstituteFromPanel();
  if (S.continueOtherInstitute) log('[התחלה] "אשר המשך" מסומן: אזהרת "רשום כבר במוסד אחר" תאושר אוטומטית');
  S.continueSameInstitute = continueSameInstituteFromPanel();
  if (S.continueSameInstitute) log('[התחלה] "אשר מעבר סוג לימוד" מסומן: אזהרת "רשום כבר במוסד זה" תאושר בריצה הזו, והלימודים הקודמים יסתיימו');
  saveAbsorbState();
  return runQueue();
}

// ממצא 6: תמונת-התוצאות של הריצה האחרונה (לתצוגה באתחול הלשונית). null כשאין.
export function absorbLastResults() {
  return loadAbsorbLastResults();
}

export function absorbHasSavedQueue() {
  const st = loadAbsorbState();
  return !!(st && Array.isArray(st.queue) && st.queue.length && (st.curIdx || 0) < st.queue.length);
}

export function absorbSavedQueueInfo() {
  const st = loadAbsorbState();
  if (!st || !Array.isArray(st.queue) || !st.queue.length) return null;
  return { total: st.queue.length, curIdx: st.curIdx || 0, startedAt: st.startedAt || null, lastAt: absorbQueueLastActivity(st), stale: absorbQueueIsStale(absorbQueueLastActivity(st), Date.now(), ABSORB_MAX_QUEUE_AGE_MS) };
}

export function absorbDiscardSavedQueue() {
  const st = loadAbsorbState();
  if (endedPreviousPending(st)) {
    // #5: "המשך" כבר נלחץ, ואולי הרישום הקודם הסתיים. לא מוחקים בשקט: השארית "נעצר", והתוצאות מוצגות עם האזהרה. מחזיר false.
    log('[המשך] הריצה בוטלה אחרי אישור מעבר סוג לימוד: מציגים את התוצאות עם אזהרה');
    absorbNextGeneration();
    clearWatchdog();
    finishStopped(st);
    return false;
  }
  absorbNextGeneration();
  clearWatchdog();
  navigating = false;
  absorbResetRun();
  clearAbsorbState();
  clearAbsorbStop();
  absorbDropRunLock();
  log('[המשך] התור השמור נמחק לבקשת המשתמש');
  return true;
}

// השארית מסומנת "נעצר" והתוצאות מוצגות (מצב שמור שלא ממשיכים אותו).
function finishStopped(st) {
  S.queue = st.queue;
  S.listed = Array.isArray(st.listed) ? st.listed : [];
  S.results = Array.isArray(st.results) ? st.results : [];
  S.curIdx = st.curIdx || 0;
  S.lastRecordedIdx = S.curIdx - 1;
  S.startedAt = st.startedAt || null;
  S.pendingConfirm = st.pendingConfirm && typeof st.pendingConfirm === 'object' ? st.pendingConfirm : null;
  fillRemaining(ABSORB_STATUS.STOPPED, 'לא עובד (נעצר)', 'לא רץ. לחץ "תקן והרץ שוב" כדי להריץ את מי שנותר');
  finishRun();
}

// #5: האם לשורה הפתוחה כבר נלחץ "המשך" על "רשום כבר במוסד זה", ועוד לא ידוע מה קרה.
function endedPreviousPending(st) {
  const p = st && st.pendingConfirm;
  return !!(p && p.endedPrevious && p.idx === (st.curIdx || 0) && Array.isArray(st.queue) && st.queue.length);
}

// ממצא 11: ההמשך האוטומטי שייך לדפי הקליטה בלבד. דף אחר (למשל ההודעות), או דף תלמיד-חדש של
// מזהה אחר (המשתמש פתח ידנית), אינם מקום להשתלט עליו: הפאנל מציג "יש תור פתוח" ומחכה ללחיצה.
function absorbForeignPage(page, task) {
  if (!page || page.kind === 'other') return true;
  if (page.kind === 'newStudent') {
    const identity = task ? (task.idType === 'tz' ? padId9(task.identity) : String(task.identity || '').trim()) : '';
    return !identity || !absorbNewStudentPageMatches(identity);
  }
  return false;
}

// בטעינת דף: אם יש תור שמור, ממשיכים. תור ישן (>30 דק') או דף זר ממשיכים רק אחרי "המשך" בפאנל
// (opts.force; ‏allowStale נשמר כשם ישן). ‏false = לא התחילה ריצה כאן.
export async function absorbResumeIfPending(opts) {
  if (S.running) return false;
  const force = !!(opts && (opts.force || opts.allowStale));
  const st = loadAbsorbState();
  if (!st || !Array.isArray(st.queue) || !st.queue.length) return false;

  if (absorbIsStopped()) {
    // ממצא 6: "עצור" נלחץ בזמן טעינת-דף. לא מנקים בשקט: השארית מסומנת "נעצר" והתוצאות מוצגות.
    log('[המשך] דגל עצירה אחרי טעינת דף: מסיימים את הריצה עם "נעצר"');
    finishStopped(st);
    return false;
  }

  const info = { total: st.queue.length, curIdx: st.curIdx || 0, startedAt: st.startedAt || null, lastAt: absorbQueueLastActivity(st), stale: false, reason: '', endedPrevious: endedPreviousPending(st) };
  if (!force && absorbQueueIsStale(absorbQueueLastActivity(st), Date.now(), ABSORB_MAX_QUEUE_AGE_MS)) {
    log(`[המשך] תור שמור מ-${st.startedAt} ישן מ-${Math.round(ABSORB_MAX_QUEUE_AGE_MS / 60000)} דקות: לא ממשיכים אוטומטית`);
    hook('onStaleQueue', Object.assign(info, { stale: true, reason: 'stale' }));
    return false;
  }
  if (!force && absorbForeignPage(getPage(), st.queue[st.curIdx || 0])) {
    log('[המשך] הדף הזה אינו חלק מהקליטה: לא ממשיכים אוטומטית; "המשך" בפאנל ינווט');
    hook('onStaleQueue', Object.assign(info, { reason: 'foreign-page' }));
    return false;
  }
  if (!takeRunLock('המשך')) return false; // ממצא 5: התור נשאר שמור; ינסה שוב בטעינה הבאה או ב"המשך"

  S.queue = st.queue;
  S.results = Array.isArray(st.results) ? st.results : [];
  S.curIdx = st.curIdx || 0;
  S.lastRecordedIdx = S.curIdx - 1;
  S.startedAt = st.startedAt || null;
  S.pendingSave = st.pendingSave && typeof st.pendingSave === 'object' ? st.pendingSave : null;
  // ממצא ב-9: סמן "אישור נלחץ" שייך לשורה הנוכחית בלבד
  S.pendingConfirm = st.pendingConfirm && typeof st.pendingConfirm === 'object' && st.pendingConfirm.idx === S.curIdx ? st.pendingConfirm : null;
  if (S.pendingConfirm) log('[המשך] "אישור" נלחץ לפני הטעינה: אם התלמיד ברשימה, זה "נקלט"');
  S.continueOtherInstitute = !!st.continueOtherInstitute;
  S.continueSameInstitute = !!st.continueSameInstitute;
  S.listed = Array.isArray(st.listed) ? st.listed : [];
  if (S.curIdx >= S.queue.length) { finishRun(); return false; }

  if (S.pendingSave && S.pendingSave.idx === S.curIdx) {
    S.justSaved = S.pendingSave.identity;
    log('[המשך] תלמיד חדש נשמר לפני הטעינה: נאמת ברשימה');
    saveAbsorbState();
  } else {
    S.pendingSave = null;
  }

  const landings = absorbBumpLandings(S.curIdx);
  log(`[המשך] שורה ${S.curIdx + 1}/${S.queue.length} · טעינה ${landings} · דף ${getPage().kind}`);
  if (landings > ABSORB_MAX_LANDINGS) {
    const stuck = S.queue[S.curIdx];
    log(`⚠️ תלמיד ${maskId(stuck.identity)}: ${landings} טעינות דף בלי סיום; מדלגים`);
    recordResult(makeAbsorbResult(stuck, ABSORB_STATUS.SKIPPED, `לולאת ניווט: ${landings} טעינות דף ללא התקדמות`, navFailAction(manualStudyTypeAction(stuck.branch, stuck.studyType))));
    if (S.curIdx >= S.queue.length) { finishRun(); return false; }
  }

  hook('onResume', S.queue, S.results, S.curIdx);
  S.running = true; // לפני ההמתנה: שלחיצת "התחל" בשנייה הזו לא תפתח ריצה מקבילה
  try {
    await sleep(900); // MS AJAX מסיים לאתחל
    await runQueue();
  } catch (e) {
    S.running = false;
    throw e;
  }
  return true;
}

export function absorbStop() {
  requestAbsorbStop();
  absorbNextGeneration();
  clearWatchdog();
  navigating = false;
  if (!S.running) {
    if (S.queue.length && S.curIdx < S.queue.length) {
      fillRemaining(ABSORB_STATUS.STOPPED, 'לא עובד (נעצר)', 'לא רץ. לחץ "תקן והרץ שוב" כדי להריץ את מי שנותר');
      finishRun();
    } else {
      clearAbsorbState();
      clearAbsorbStop();
      absorbDropRunLock();
    }
  }
}
