/**
 * 팀 예산관리 — Apps Script 웹앱
 *
 * 이 파일은 스프레드시트에 묶인 Apps Script 편집기에 통째로 붙여 넣어 쓴다.
 * (시트 메뉴: 확장 프로그램 → Apps Script)
 *
 * [보안 한계] 자세한 내용은 prd.md 7장
 * - "실행: 나 / 액세스: 모든 사용자"로 배포하므로 웹앱 주소를 아는 사람은 누구나 읽을 수 있다. (쓰기는 로그인 필요)
 * - 그래서 가상 데이터만 쓴다. 실제 예산·개인정보를 넣지 않는다.
 * - 페이지에 넣는 비밀번호는 브라우저에서 보이므로 보안이 아니다.
 *   그래서 로그인 비밀번호는 스크립트 속성 TEAM_PASSWORD 에만 두고 서버에서만 확인한다. 이 파일에 쓰지 않는다.
 * - 로그인은 쓰기(등록·수정·삭제)만 막는다. 조회는 누구나 가능하다.
 */

// ===== 상수 =====

var TZ = 'Asia/Seoul';
var BUDGET_YEAR = 2026;

var SHEET = {
  BUDGET: '예산',
  EXPENSE: '지출',
  HISTORY: '변경이력'
};

var HEADERS = {
  BUDGET: ['부서', '항목', '연간예산'],
  EXPENSE: ['ID', '일자', '부서', '항목', '금액', '내용', '작성자', '상태', '수정일시'],
  HISTORY: ['일시', '작업', '대상ID', '이전값', '새값']
};

// 지출 시트 열 위치 (0부터)
var EXP = { ID: 0, DATE: 1, DEPT: 2, ITEM: 3, AMOUNT: 4, MEMO: 5, AUTHOR: 6, STATUS: 7, UPDATED: 8 };

var STATUS = { ACTIVE: '정상', DELETED: '삭제' };
var ACTION = { CREATE: '등록', UPDATE: '수정', DELETE: '삭제' };

// ===== 1단계: 시트 초기화 =====

/**
 * 예산 / 지출 / 변경이력 시트를 만들고 가상 데이터를 넣는다.
 * ⚠ 세 시트의 기존 내용을 모두 지운다. 편집기에서 직접 실행할 때만 쓴다 (웹앱으로는 열지 않음).
 */
function setupSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  // --- 예산 ---
  var budget = resetSheet_(ss, SHEET.BUDGET, HEADERS.BUDGET);
  var budgetRows = sampleBudget_();
  budget.getRange(2, 1, budgetRows.length, 3).setValues(budgetRows);
  budget.getRange('C:C').setNumberFormat('#,##0');
  budget.autoResizeColumns(1, 3);

  // --- 지출 ---
  var expense = resetSheet_(ss, SHEET.EXPENSE, HEADERS.EXPENSE);
  // ID·일자·수정일시는 텍스트로 고정 (시트가 날짜로 바꾸면서 생기는 시간대 오차 방지)
  expense.getRange('A:B').setNumberFormat('@');
  expense.getRange('C:D').setNumberFormat('@');
  expense.getRange('E:E').setNumberFormat('#,##0');
  expense.getRange('F:I').setNumberFormat('@');
  var expenseRows = sampleExpenses_();
  expense.getRange(2, 1, expenseRows.length, HEADERS.EXPENSE.length).setValues(expenseRows);
  expense.autoResizeColumns(1, HEADERS.EXPENSE.length);

  // --- 변경이력 (머리글만) ---
  var history = resetSheet_(ss, SHEET.HISTORY, HEADERS.HISTORY);
  history.getRange('A:E').setNumberFormat('@');

  removeDefaultSheet_(ss);

  Logger.log('setupSheets 완료: 예산 ' + budgetRows.length + '행, 지출 ' + expenseRows.length + '행, 변경이력 0행');
}

/** 시트가 있으면 내용을 지우고, 없으면 만든다. 머리글을 쓰고 1행을 고정한다. */
function resetSheet_(ss, name, headers) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  sh.clear();
  sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#eeeeee');
  sh.setFrozenRows(1);
  return sh;
}

/** 새 스프레드시트에 기본으로 있는 빈 시트(시트1 / Sheet1)를 지운다. */
function removeDefaultSheet_(ss) {
  ['시트1', 'Sheet1'].forEach(function (name) {
    var sh = ss.getSheetByName(name);
    if (sh && sh.getLastRow() === 0 && ss.getSheets().length > 1) {
      ss.deleteSheet(sh);
    }
  });
}

// ===== 웹앱 진입점 =====
// 화면은 POST + Content-Type: text/plain 으로 JSON 문자열을 보낸다 (CORS 사전 요청 회피).
// 응답: 성공 {ok:true, data, warnings} / 실패 {ok:false, error:{code, message}}

var ROUTES = {
  meta: apiMeta_,
  list: apiList_,
  summary: apiSummary_,
  create: apiCreate_,
  update: apiUpdate_,
  delete: apiDelete_,
  history: apiHistory_,
  login: apiLogin_,
  logout: apiLogout_,
  session: apiSession_
};

// 로그인(토큰)이 필요한 작업
var WRITE_ACTIONS = { create: true, update: true, delete: true };

/** 동작 확인용. 브라우저 주소창에 웹앱 주소를 열면 alive 가 보인다. */
function doGet(e) {
  return json_({ ok: true, data: 'alive', warnings: [] });
}

function doPost(e) {
  var req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '');
  } catch (err) {
    return json_(fail_('BAD_REQUEST', '요청 본문이 JSON 이 아닙니다.'));
  }
  if (!req || typeof req !== 'object') {
    return json_(fail_('BAD_REQUEST', '요청 형식이 올바르지 않습니다.'));
  }
  var handler = ROUTES.hasOwnProperty(req.action) ? ROUTES[req.action] : null;
  if (!handler) {
    return json_(fail_('UNKNOWN_ACTION', '알 수 없는 작업입니다: ' + String(req.action)));
  }
  try {
    if (WRITE_ACTIONS[req.action]) requireSession_(req.token);
    var result = handler(req);
    return json_({ ok: true, data: result.data, warnings: result.warnings || [] });
  } catch (err) {
    if (err && err.code) return json_(fail_(err.code, err.message));
    console.error(err);
    return json_(fail_('INTERNAL', '서버 처리 중 오류가 났습니다.'));
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(code, message) {
  return { ok: false, error: { code: code, message: message } };
}

/** 사용자에게 보여 줄 오류. doPost 가 code·message 를 그대로 응답한다. */
function apiError_(code, message) {
  var err = new Error(message);
  err.code = code;
  return err;
}

// ===== 2단계: 조회 API =====

/** meta: 부서·항목 목록과 예산표 */
function apiMeta_(req) {
  var budget = readBudget_();
  return {
    data: {
      year: BUDGET_YEAR,
      depts: unique_(budget.map(function (b) { return b.dept; })),
      items: unique_(budget.map(function (b) { return b.item; })),
      budget: budget
    }
  };
}

/** list: 상태=정상인 지출을 필터해서 최신 일자 순으로 */
function apiList_(req) {
  var f = parseFilter_(req);
  var rows = readExpenses_().filter(function (x) {
    return x.status === STATUS.ACTIVE && matchFilter_(x, f);
  });
  rows.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.id < b.id ? 1 : -1;
  });
  return { data: rows };
}

/**
 * summary: 항목별 예산 대비 집행률
 * - 예산: 부서 필터가 없으면 모든 부서의 합 (연간 금액)
 * - 집행액: 상태=정상 + 필터(부서·항목·기간) + BUDGET_YEAR 안의 지출 합
 * - overBudgetDepts: 그 항목에서 연간 집행액이 연간예산을 넘은 부서 (기간 필터와 무관)
 *   부서를 합치면 가려지는 개별 부서 초과를 알려 주기 위함
 */
function apiSummary_(req) {
  var f = parseFilter_(req);
  var budget = readBudget_();
  var expenses = readExpenses_().filter(function (x) {
    return x.status === STATUS.ACTIVE && x.date.indexOf(String(BUDGET_YEAR)) === 0;
  });

  var items = unique_(budget.map(function (b) { return b.item; }));
  if (f.item) items = items.filter(function (it) { return it === f.item; });

  var rows = items.map(function (item) {
    var bRows = budget.filter(function (b) {
      return b.item === item && (!f.dept || b.dept === f.dept);
    });
    var budgetSum = sum_(bRows.map(function (b) { return b.budget; }));
    var spent = sum_(expenses.filter(function (x) {
      return x.item === item && matchFilter_(x, f);
    }).map(function (x) { return x.amount; }));

    var overBudgetDepts = bRows.filter(function (b) {
      var annual = sum_(expenses.filter(function (x) {
        return x.dept === b.dept && x.item === item;
      }).map(function (x) { return x.amount; }));
      return annual > b.budget;
    }).map(function (b) { return b.dept; });

    return {
      item: item,
      budget: budgetSum,
      spent: spent,
      remaining: budgetSum - spent,
      rate: rate_(spent, budgetSum),
      overBudgetDepts: overBudgetDepts
    };
  });

  var totalBudget = sum_(rows.map(function (r) { return r.budget; }));
  var totalSpent = sum_(rows.map(function (r) { return r.spent; }));

  return {
    data: {
      year: BUDGET_YEAR,
      filter: f,
      rows: rows,
      total: {
        budget: totalBudget,
        spent: totalSpent,
        remaining: totalBudget - totalSpent,
        rate: rate_(totalSpent, totalBudget)
      }
    }
  };
}

// ===== 4~6단계: 등록 · 수정 · 삭제 =====
// 쓰기는 모두 withLock_ 안에서: 읽기 → 검증 → 지출 쓰기 → 변경이력 쓰기 를 한 덩어리로 처리한다.

var LIMIT = { AMOUNT_MAX: 100000000, MEMO: 200, AUTHOR: 30, LOCK_MS: 10000 };

/** create: 새 지출 등록 */
function apiCreate_(req) {
  return withLock_(function () {
    var budget = readBudget_();
    var input = validateExpense_(req, budget);
    var expenses = readExpenses_();

    var rec = {
      id: nextId_(expenses),
      date: input.date,
      dept: input.dept,
      item: input.item,
      amount: input.amount,
      memo: input.memo,
      author: input.author,
      status: STATUS.ACTIVE,
      updatedAt: now_()
    };
    var sh = getSheet_(SHEET.EXPENSE);
    sh.getRange(sh.getLastRow() + 1, 1, 1, HEADERS.EXPENSE.length).setValues([toRow_(rec)]);
    writeHistory_(ACTION.CREATE, rec.id, null, rec);

    expenses.push(rec);
    return { data: rec, warnings: budgetWarnings_(rec, budget, expenses) };
  });
}

/** update: 상태=정상인 지출 수정. updatedAt 이 다르면 다른 사람이 먼저 고친 것이므로 거절 */
function apiUpdate_(req) {
  return withLock_(function () {
    var budget = readBudget_();
    var expenses = readExpenses_();
    var old = findActive_(expenses, req);
    var input = validateExpense_(req, budget);

    var rec = {
      id: old.id,
      date: input.date,
      dept: input.dept,
      item: input.item,
      amount: input.amount,
      memo: input.memo,
      author: input.author,
      status: STATUS.ACTIVE,
      updatedAt: old.updatedAt
    };
    if (sameContent_(old, rec)) {
      return { data: publicRec_(old), warnings: ['바뀐 내용이 없어 저장하지 않았습니다.'] };
    }
    rec.updatedAt = freshNow_(old.updatedAt);
    getSheet_(SHEET.EXPENSE).getRange(old.row, 1, 1, HEADERS.EXPENSE.length).setValues([toRow_(rec)]);
    writeHistory_(ACTION.UPDATE, rec.id, old, rec);

    var after = expenses.map(function (x) { return x.id === rec.id ? rec : x; });
    return { data: rec, warnings: budgetWarnings_(rec, budget, after) };
  });
}

/** delete: 행을 지우지 않고 상태만 '삭제'로 */
function apiDelete_(req) {
  return withLock_(function () {
    var expenses = readExpenses_();
    var old = findActive_(expenses, req);
    var rec = publicRec_(old);
    rec.status = STATUS.DELETED;
    rec.updatedAt = freshNow_(old.updatedAt);

    var sh = getSheet_(SHEET.EXPENSE);
    sh.getRange(old.row, EXP.STATUS + 1, 1, 2).setValues([[rec.status, rec.updatedAt]]);
    writeHistory_(ACTION.DELETE, rec.id, old, rec);
    return { data: rec };
  });
}

// ===== 7단계: 변경이력 조회 =====

/** history: 최신순. id 를 주면 그 지출만. limit 기본 50, 최대 200 */
function apiHistory_(req) {
  var id = str_(req.id);
  var limit = Math.min(Math.max(parseInt(req.limit, 10) || 50, 1), 200);
  var sh = getSheet_(SHEET.HISTORY);
  var n = sh.getLastRow() - 1;
  if (n < 1) return { data: [] };
  var out = [];
  var values = sh.getRange(2, 1, n, HEADERS.HISTORY.length).getValues();
  for (var i = values.length - 1; i >= 0 && out.length < limit; i--) {
    var r = values[i];
    if (id && String(r[2]) !== id) continue;
    out.push({
      at: toDateTimeText_(r[0]),
      action: String(r[1]),
      id: String(r[2]),
      before: parseJson_(r[3]),
      after: parseJson_(r[4])
    });
  }
  return { data: out };
}

// ===== 10단계: 로그인 (팀 공용 비밀번호) =====
// 비밀번호: 스크립트 속성 TEAM_PASSWORD (편집기 ⚙️ 프로젝트 설정 → 스크립트 속성). 코드·저장소에 넣지 않는다.
// 세션: 무작위 토큰을 CacheService 에 TTL 동안 보관.

var AUTH = {
  PROP: 'TEAM_PASSWORD',
  TTL_SEC: 21600,        // 6시간 (CacheService 최대값)
  FAIL_MAX: 20,          // 이 횟수만큼 틀리면
  FAIL_WINDOW_SEC: 600,  // 10분 동안 로그인 잠금
  FAIL_DELAY_MS: 1000    // 틀릴 때마다 응답 지연
};

/** login: 비밀번호가 맞으면 세션 토큰 발급 */
function apiLogin_(req) {
  var expected = PropertiesService.getScriptProperties().getProperty(AUTH.PROP);
  if (!expected) {
    throw apiError_('AUTH_NOT_CONFIGURED', '로그인 비밀번호가 아직 설정되지 않았습니다. 관리자에게 문의하세요.');
  }
  var cache = CacheService.getScriptCache();
  var fails = parseInt(cache.get('auth:fails'), 10) || 0;
  if (fails >= AUTH.FAIL_MAX) {
    throw apiError_('AUTH_LOCKED', '로그인 실패가 많아 잠시 막혔습니다. 10분 뒤 다시 시도하세요.');
  }
  var given = req.password === undefined || req.password === null ? '' : String(req.password);
  if (!given || !sameSecret_(given, expected)) {
    cache.put('auth:fails', String(fails + 1), AUTH.FAIL_WINDOW_SEC);
    Utilities.sleep(AUTH.FAIL_DELAY_MS);
    throw apiError_('AUTH_FAILED', '비밀번호가 맞지 않습니다.');
  }
  var token = Utilities.getUuid();
  cache.put('sess:' + token, '1', AUTH.TTL_SEC);
  return { data: { token: token, expiresInSec: AUTH.TTL_SEC } };
}

/** logout: 토큰 폐기 */
function apiLogout_(req) {
  var token = str_(req.token);
  if (isTokenShape_(token)) CacheService.getScriptCache().remove('sess:' + token);
  return { data: true };
}

/** session: 화면이 저장해 둔 토큰이 아직 유효한지 */
function apiSession_(req) {
  return { data: { valid: isValidSession_(str_(req.token)) } };
}

function requireSession_(token) {
  if (!isValidSession_(str_(token))) {
    throw apiError_('AUTH_REQUIRED', '로그인이 필요합니다. (만료되었으면 다시 로그인하세요)');
  }
}

function isValidSession_(token) {
  return isTokenShape_(token) && CacheService.getScriptCache().get('sess:' + token) !== null;
}

function isTokenShape_(t) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t);
}

/** 두 문자열을 SHA-256 다이제스트로 바꿔 끝까지 비교 (길이·앞부분 일치로 시간 차이가 나지 않게) */
function sameSecret_(a, b) {
  var da = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, a, Utilities.Charset.UTF_8);
  var db = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, b, Utilities.Charset.UTF_8);
  var diff = 0;
  for (var i = 0; i < da.length; i++) diff |= (da[i] ^ db[i]);
  return diff === 0;
}

// ===== 쓰기 도우미 =====

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(LIMIT.LOCK_MS)) {
    throw apiError_('BUSY', '다른 저장이 진행 중입니다. 잠시 후 다시 시도하세요.');
  }
  try {
    var result = fn();
    SpreadsheetApp.flush(); // 잠금을 풀기 전에 시트에 확실히 반영
    return result;
  } finally {
    lock.releaseLock();
  }
}

/**
 * 등록·수정 입력 검증. 실패하면 VALIDATION 오류 (문제를 모두 모아 한 문장으로).
 * 등록된 (부서, 항목) 조합 = 예산 시트에 있는 조합
 */
function validateExpense_(req, budget) {
  var errs = [];
  var date = str_(req.date);
  var dept = str_(req.dept);
  var item = str_(req.item);
  var memo = str_(req.memo);
  var author = str_(req.author);
  var amountRaw = typeof req.amount === 'string' ? req.amount.replace(/,/g, '').trim() : req.amount;
  var amount = Number(amountRaw);

  if (!isValidDate_(date)) errs.push('일자는 실제 있는 날짜(yyyy-MM-dd)여야 합니다');
  if (amountRaw === '' || amountRaw === null || amountRaw === undefined || !isFinite(amount) || Math.floor(amount) !== amount) {
    errs.push('금액은 정수여야 합니다');
  } else if (amount <= 0) {
    errs.push('금액은 0보다 커야 합니다');
  } else if (amount > LIMIT.AMOUNT_MAX) {
    errs.push('금액은 ' + comma_(LIMIT.AMOUNT_MAX) + '원 이하여야 합니다');
  }
  var known = budget.some(function (b) { return b.dept === dept && b.item === item; });
  if (!known) errs.push('등록되지 않은 부서·항목입니다 (' + (dept || '부서 없음') + '·' + (item || '항목 없음') + ')');
  if (memo.length > LIMIT.MEMO) errs.push('내용은 ' + LIMIT.MEMO + '자 이하여야 합니다');
  if (!author) errs.push('작성자를 입력하세요');
  else if (author.length > LIMIT.AUTHOR) errs.push('작성자는 ' + LIMIT.AUTHOR + '자 이하여야 합니다');

  if (errs.length) throw apiError_('VALIDATION', errs.join(' / '));
  return { date: date, dept: dept, item: item, amount: amount, memo: memo, author: author };
}

/** 수정·삭제 대상 찾기 + 상태·충돌 검사 */
function findActive_(expenses, req) {
  var id = str_(req.id);
  if (!id) throw apiError_('BAD_REQUEST', 'id 가 없습니다.');
  var old = null;
  for (var i = 0; i < expenses.length; i++) if (expenses[i].id === id) { old = expenses[i]; break; }
  if (!old) throw apiError_('NOT_FOUND', '지출 ' + id + ' 을(를) 찾을 수 없습니다.');
  if (old.status === STATUS.DELETED) throw apiError_('ALREADY_DELETED', '이미 삭제된 지출입니다: ' + id);
  if (str_(req.updatedAt) !== old.updatedAt) {
    throw apiError_('CONFLICT', '다른 사람이 먼저 이 지출을 바꿨습니다. 목록을 다시 불러온 뒤 시도하세요.');
  }
  return old;
}

/** E0001 형식. 기존 최대 번호 + 1 (잠금 안에서 호출) */
function nextId_(expenses) {
  var max = 0;
  expenses.forEach(function (x) {
    var m = /^E(\d+)$/.exec(x.id);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  var n = String(max + 1);
  return 'E' + (n.length < 4 ? ('0000' + n).slice(-4) : n);
}

function now_() {
  return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm:ss');
}

/** 수정일시가 이전 값과 같은 초에 찍히면 충돌 검사가 무력해지므로 1초 기다린다 */
function freshNow_(prev) {
  var t = now_();
  if (t === prev) { Utilities.sleep(1000); t = now_(); }
  return t;
}

/** 시트에 쓸 행. 자유 입력 텍스트는 수식으로 해석되지 않게 막는다 */
function toRow_(x) {
  return [x.id, x.date, x.dept, x.item, x.amount, safeText_(x.memo), safeText_(x.author), x.status, x.updatedAt];
}

/** = + - @ 로 시작하면 앞에 ' 를 붙여 텍스트로 저장 (시트에는 ' 없이 보인다) */
function safeText_(s) {
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

function publicRec_(x) {
  return {
    id: x.id, date: x.date, dept: x.dept, item: x.item, amount: x.amount,
    memo: x.memo, author: x.author, status: x.status, updatedAt: x.updatedAt
  };
}

function sameContent_(a, b) {
  return a.date === b.date && a.dept === b.dept && a.item === b.item &&
    a.amount === b.amount && a.memo === b.memo && a.author === b.author;
}

function writeHistory_(action, id, before, after) {
  var sh = getSheet_(SHEET.HISTORY);
  sh.getRange(sh.getLastRow() + 1, 1, 1, HEADERS.HISTORY.length).setValues([[
    now_(), action, id,
    before ? JSON.stringify(publicRec_(before)) : '',
    after ? JSON.stringify(publicRec_(after)) : ''
  ]]);
}

function parseJson_(v) {
  var s = String(v);
  if (!s) return null;
  try { return JSON.parse(s); } catch (e) { return s; }
}

/** 저장한 지출의 (부서, 항목) 연간 집행액이 예산을 넘으면 경고 문장 */
function budgetWarnings_(rec, budget, expenses) {
  if (rec.date.indexOf(String(BUDGET_YEAR)) !== 0) return [];
  var b = null;
  for (var i = 0; i < budget.length; i++) {
    if (budget[i].dept === rec.dept && budget[i].item === rec.item) { b = budget[i]; break; }
  }
  if (!b) return [];
  var spent = sum_(expenses.filter(function (x) {
    return x.status === STATUS.ACTIVE && x.dept === rec.dept && x.item === rec.item &&
      x.date.indexOf(String(BUDGET_YEAR)) === 0;
  }).map(function (x) { return x.amount; }));
  if (spent <= b.budget) return [];
  return [rec.dept + ' ' + rec.item + ' 연간 예산 초과: ' + comma_(spent) + ' / ' +
    comma_(b.budget) + '원 (' + rate_(spent, b.budget) + '%)'];
}

// ===== 시트 읽기 =====

function readBudget_() {
  var sh = getSheet_(SHEET.BUDGET);
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  return sh.getRange(2, 1, n, 3).getValues()
    .filter(function (r) { return String(r[0]).trim() !== ''; })
    .map(function (r) {
      return { dept: String(r[0]).trim(), item: String(r[1]).trim(), budget: Number(r[2]) || 0 };
    });
}

/** 지출 전체. row 는 시트 행 번호(수정·삭제 때 사용) */
function readExpenses_() {
  var sh = getSheet_(SHEET.EXPENSE);
  var n = sh.getLastRow() - 1;
  if (n < 1) return [];
  var values = sh.getRange(2, 1, n, HEADERS.EXPENSE.length).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var r = values[i];
    if (String(r[EXP.ID]).trim() === '') continue;
    out.push({
      row: i + 2,
      id: String(r[EXP.ID]).trim(),
      date: toDateText_(r[EXP.DATE]),
      dept: String(r[EXP.DEPT]).trim(),
      item: String(r[EXP.ITEM]).trim(),
      amount: Number(r[EXP.AMOUNT]) || 0,
      memo: String(r[EXP.MEMO]),
      author: String(r[EXP.AUTHOR]),
      status: String(r[EXP.STATUS]).trim(),
      updatedAt: toDateTimeText_(r[EXP.UPDATED])
    });
  }
  return out;
}

function getSheet_(name) {
  var sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw apiError_('NO_SHEET', '"' + name + '" 시트가 없습니다. setupSheets 를 먼저 실행하세요.');
  return sh;
}

// ===== 필터 =====

/** 요청에서 필터를 꺼내 검사한다. 빈 값은 "전체". */
function parseFilter_(req) {
  var f = {
    dept: str_(req.dept),
    item: str_(req.item),
    from: str_(req.from),
    to: str_(req.to)
  };
  if (f.from && !isValidDate_(f.from)) throw apiError_('BAD_REQUEST', '시작일 형식이 올바르지 않습니다 (yyyy-MM-dd).');
  if (f.to && !isValidDate_(f.to)) throw apiError_('BAD_REQUEST', '종료일 형식이 올바르지 않습니다 (yyyy-MM-dd).');
  if (f.from && f.to && f.from > f.to) throw apiError_('BAD_REQUEST', '시작일이 종료일보다 늦습니다.');
  return f;
}

function matchFilter_(x, f) {
  if (f.dept && x.dept !== f.dept) return false;
  if (f.item && x.item !== f.item) return false;
  if (f.from && x.date < f.from) return false; // yyyy-MM-dd 는 문자열 비교로 날짜 순서가 맞다
  if (f.to && x.date > f.to) return false;
  return true;
}

// ===== 작은 도우미 =====

function str_(v) {
  return v === undefined || v === null ? '' : String(v).trim();
}

function unique_(arr) {
  var seen = {};
  return arr.filter(function (v) {
    if (seen.hasOwnProperty(v)) return false;
    seen[v] = true;
    return true;
  });
}

/** 1090000 → "1,090,000" */
function comma_(n) {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function sum_(arr) {
  return arr.reduce(function (a, b) { return a + b; }, 0);
}

/** 집행률(%) 소수 첫째 자리. 예산이 0이면 null */
function rate_(spent, budget) {
  if (!budget) return null;
  return Math.round((spent / budget) * 1000) / 10;
}

/** 실제 존재하는 yyyy-MM-dd 인지 */
function isValidDate_(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var p = s.split('-').map(Number);
  var d = new Date(p[0], p[1] - 1, p[2]);
  return d.getFullYear() === p[0] && d.getMonth() === p[1] - 1 && d.getDate() === p[2];
}

/** 누가 시트에서 직접 고쳐 날짜 값이 되어도 텍스트로 맞춘다 */
function toDateText_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  return String(v).trim();
}

function toDateTimeText_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd HH:mm:ss');
  return String(v).trim();
}

// ===== 편집기 테스트 함수 (▶ 실행 후 실행 로그 확인) =====
// doPost 를 실제 요청처럼 불러 응답 JSON 을 로그에 찍는다.

function callApi_(payload) {
  var res = doPost({ postData: { contents: JSON.stringify(payload) } });
  return JSON.parse(res.getContent());
}

/**
 * 기대값
 * 1) 개발팀·출장비: 3건 E0023, E0017, E0008 (최신순)
 * 2) 2026-04-01~2026-04-30: 4건 E0013, E0012, E0011, E0010
 * 3) 잘못된 날짜: ok=false, BAD_REQUEST
 * 4) 없는 action: ok=false, UNKNOWN_ACTION
 */
function test_list() {
  var r1 = callApi_({ action: 'list', dept: '개발팀', item: '출장비' });
  Logger.log('1) 개발팀·출장비 %s건: %s', String(r1.data.length), r1.data.map(function (x) { return x.id; }).join(', '));

  var r2 = callApi_({ action: 'list', from: '2026-04-01', to: '2026-04-30' });
  Logger.log('2) 4월 %s건: %s', String(r2.data.length), r2.data.map(function (x) { return x.id; }).join(', '));

  var r3 = callApi_({ action: 'list', from: '2026-02-30' });
  Logger.log('3) 잘못된 날짜: %s', JSON.stringify(r3));

  var r4 = callApi_({ action: 'nope' });
  Logger.log('4) 없는 action: %s', JSON.stringify(r4));

  var m = callApi_({ action: 'meta' });
  Logger.log('meta: 부서 %s / 항목 %s', m.data.depts.join(','), m.data.items.join(','));
}

/**
 * 기대값
 * 1) 전체: 회의비 699,000/3,000,000 23.3% · 교육비 3,550,000/6,500,000 54.6%
 *         · 소모품비 1,855,000/3,300,000 56.2% (초과부서: 디자인팀) · 출장비 4,390,000/6,000,000 73.2%
 *         · 합계 10,494,000/18,800,000 55.8%
 * 2) 디자인팀: 소모품비 1,090,000/1,000,000 109% (잔액 -90,000)
 */
function test_summary() {
  [{}, { dept: '디자인팀' }].forEach(function (filter, i) {
    var p = { action: 'summary' };
    for (var k in filter) p[k] = filter[k];
    var r = callApi_(p);
    Logger.log((i + 1) + ') 필터 ' + JSON.stringify(filter));
    r.data.rows.forEach(function (row) {
      Logger.log('   ' + row.item + ': 집행 ' + row.spent + ' / 예산 ' + row.budget + ' = ' + row.rate +
        '% 잔액 ' + row.remaining + ' 초과부서 [' + row.overBudgetDepts.join(',') + ']');
    });
    Logger.log('   합계: ' + r.data.total.spent + ' / ' + r.data.total.budget + ' = ' + r.data.total.rate + '%');
  });
}

// ===== 가상 데이터 =====
// 모든 부서·사람 이름·금액은 지어낸 값이다.

function sampleBudget_() {
  return [
    ['기획팀', '회의비', 1200000],
    ['기획팀', '교육비', 2000000],
    ['기획팀', '소모품비', 800000],
    ['기획팀', '출장비', 3000000],
    ['개발팀', '회의비', 1000000],
    ['개발팀', '교육비', 3000000],
    ['개발팀', '소모품비', 1500000],
    ['개발팀', '출장비', 2000000],
    ['디자인팀', '회의비', 800000],
    ['디자인팀', '교육비', 1500000],
    ['디자인팀', '소모품비', 1000000], // 지출 합계 1,090,000 → 예산 초과 시험용
    ['디자인팀', '출장비', 1000000]
  ];
}

function sampleExpenses_() {
  // [일자, 부서, 항목, 금액, 내용, 작성자]
  var base = [
    ['2026-01-08', '기획팀', '회의비', 85000, '신년 기획회의 다과', '김가상'],
    ['2026-01-15', '개발팀', '교육비', 450000, '클라우드 온라인 강의', '이예시'],
    ['2026-01-22', '디자인팀', '소모품비', 320000, '태블릿 펜촉·보호필름', '박테스트'],
    ['2026-02-03', '기획팀', '출장비', 620000, '부산 협력사 방문', '김가상'],
    ['2026-02-11', '개발팀', '소모품비', 210000, '키보드·마우스 교체', '최샘플'],
    ['2026-02-19', '디자인팀', '회의비', 64000, '시안 리뷰 회의 다과', '박테스트'],
    ['2026-03-04', '기획팀', '교육비', 380000, '데이터 분석 교육', '정더미'],
    ['2026-03-12', '개발팀', '출장비', 540000, '대전 기술 세미나', '이예시'],
    ['2026-03-20', '디자인팀', '소모품비', 270000, '인쇄 용지·잉크', '박테스트'],
    ['2026-04-02', '기획팀', '회의비', 120000, '분기 전략회의 식대', '정더미'],
    ['2026-04-09', '개발팀', '회의비', 98000, '스프린트 회고 다과', '최샘플'],
    ['2026-04-17', '디자인팀', '교육비', 350000, 'UX 워크숍 참가비', '한모의'],
    ['2026-04-28', '기획팀', '소모품비', 95000, '사무용품 일괄 구매', '김가상'],
    ['2026-05-07', '개발팀', '교육비', 900000, '보안 교육 과정', '이예시'],
    ['2026-05-15', '디자인팀', '출장비', 410000, '광주 전시회 참관', '한모의'],
    ['2026-05-26', '기획팀', '출장비', 780000, '제주 워크숍 답사', '정더미'],
    ['2026-06-05', '개발팀', '출장비', 620000, '부산 고객사 점검', '최샘플'],
    ['2026-06-16', '디자인팀', '소모품비', 240000, '모니터 보정 소모품', '박테스트'],
    ['2026-06-24', '기획팀', '교육비', 450000, '프로젝트관리 교육', '김가상'],
    ['2026-07-08', '개발팀', '소모품비', 330000, '테스트용 케이블·어댑터', '이예시'],
    ['2026-07-21', '디자인팀', '회의비', 72000, '브랜드 회의 다과', '한모의'],
    ['2026-08-04', '기획팀', '회의비', 150000, '하반기 계획회의 식대', '정더미'],
    ['2026-08-18', '개발팀', '출장비', 480000, '본사 회의 출장', '최샘플'],
    ['2026-08-27', '디자인팀', '소모품비', 260000, '샘플 출력물 제작', '박테스트'],
    ['2026-09-09', '기획팀', '소모품비', 130000, '회의실 비품 보충', '김가상'],
    ['2026-09-22', '개발팀', '회의비', 110000, '아키텍처 리뷰 식대', '이예시'],
    ['2026-10-06', '디자인팀', '교육비', 420000, '모션그래픽 강의', '한모의'],
    ['2026-10-20', '기획팀', '출장비', 560000, '대구 설명회 지원', '정더미'],
    ['2026-11-03', '개발팀', '교육비', 600000, '자격증 시험 응시료', '최샘플'],
    ['2026-11-17', '디자인팀', '출장비', 380000, '디자인 페어 참관', '박테스트']
  ];
  return base.map(function (r, i) {
    var id = 'E' + ('000' + (i + 1)).slice(-4);
    // [ID, 일자, 부서, 항목, 금액, 내용, 작성자, 상태, 수정일시]
    return [id, r[0], r[1], r[2], r[3], r[4], r[5], STATUS.ACTIVE, r[0] + ' 09:00:00'];
  });
}
