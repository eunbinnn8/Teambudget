// 팀 예산관리 — 화면 동작
// 규칙: 서버 값은 textContent 로만 넣는다 (innerHTML 금지). prd.md 7장 참고.
// 검증은 서버(Code.gs)가 기준이고, 여기 검증은 미리 알려 주는 편의용이다.

(function () {
  'use strict';

  var API_URL = (window.APP_CONFIG && window.APP_CONFIG.API_URL) || '';
  var LIMIT = { AMOUNT_MAX: 100000000, MEMO: 200, AUTHOR: 30 };
  // 로그인 토큰을 실어 보내는 작업 (비밀번호는 서버에서만 확인한다 — 이 파일에 비밀번호 없음)
  var TOKEN_ACTIONS = { create: true, update: true, delete: true, logout: true, session: true };
  var TOKEN_KEY = 'tb.token';
  var FIELD_LABEL = { date: '일자', dept: '부서', item: '항목', amount: '금액', memo: '내용', author: '작성자', status: '상태' };

  // ===== API =====

  /**
   * Apps Script 호출. CORS 사전 요청을 피하려고 POST + text/plain 으로 보낸다.
   * 성공하면 {data, warnings}, 실패하면 Error(message) (err.code 에 서버 오류 코드) 를 던진다.
   */
  async function api(action, payload) {
    if (!/^https:\/\/script\.google\.com\//.test(API_URL)) {
      throw new Error('config.js 에 웹앱 주소(API_URL)가 없습니다.');
    }
    var body = Object.assign({}, payload || {}, { action: action });
    if (TOKEN_ACTIONS[action] && state.token) body.token = state.token;
    var res;
    try {
      res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(body)
      });
    } catch (e) {
      throw new Error('서버에 연결하지 못했습니다. 네트워크나 웹앱 주소를 확인하세요.');
    }
    if (!res.ok) throw new Error('서버 응답 오류 (HTTP ' + res.status + ')');
    var json;
    try {
      json = await res.json();
    } catch (e) {
      throw new Error('서버 응답이 JSON 이 아닙니다. 웹앱 배포 설정(액세스: 모든 사용자)을 확인하세요.');
    }
    if (!json.ok) {
      var err = new Error((json.error && json.error.message) || '알 수 없는 오류');
      err.code = json.error && json.error.code;
      throw err;
    }
    return { data: json.data, warnings: json.warnings || [] };
  }

  // ===== DOM 도우미 =====

  var $ = function (id) { return document.getElementById(id); };

  /** el('td', {className:'num'}, '1,000') — 텍스트는 항상 텍스트 노드로 */
  function el(tag, props, children) {
    var node = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) { node[k] = props[k]; });
    [].concat(children === undefined ? [] : children).forEach(function (c) {
      if (c === null || c === undefined || c === '') return;
      node.appendChild(typeof c === 'object' ? c : document.createTextNode(String(c)));
    });
    return node;
  }

  function won(n) { return Number(n).toLocaleString('ko-KR'); }

  function setStatus(msg, kind) {
    var s = $('status');
    s.textContent = msg || '';
    s.className = kind || '';
  }

  function fillSelect(select, values) {
    values.forEach(function (v) { select.appendChild(el('option', { value: v }, v)); });
  }

  function today() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  // ===== 상태 =====

  var state = {
    meta: null,
    busy: false,
    editing: null,   // 수정 중인 지출 {id, updatedAt, ...}
    historyId: '',   // 변경이력을 볼 지출 ID ('' 이면 최근 전체)
    rows: [],
    token: sessionStorage.getItem(TOKEN_KEY) || ''   // 탭을 닫으면 사라짐
  };

  function readFilter() {
    return { dept: $('fDept').value, item: $('fItem').value, from: $('fFrom').value, to: $('fTo').value };
  }

  function setBusy(b) {
    state.busy = b;
    ['btnSearch', 'btnReset', 'btnSave', 'btnCancel', 'btnHistoryAll', 'btnLogin', 'btnLogout'].forEach(function (id) { $(id).disabled = b; });
    document.querySelectorAll('#listBody button').forEach(function (btn) { btn.disabled = b; });
  }

  // ===== 그리기: 집행률 =====

  function renderSummary(data, filter) {
    var body = $('summaryBody');
    body.replaceChildren();
    $('summaryYear').textContent = '(' + data.year + '년 예산 기준)';

    data.rows.forEach(function (r) {
      var over = r.rate !== null && r.rate > 100;
      // 부서 하나만 볼 때는 집행률 강조로 충분. 전체로 볼 때는 합쳐서 가려지는 개별 부서 초과를 적는다.
      var note = '';
      if (r.overBudgetDepts.length && !(filter.dept && over)) {
        note = '⚠ ' + r.overBudgetDepts.join(', ') + ' 연간 예산 초과';
      }
      body.appendChild(el('tr', { className: over ? 'over' : '' }, [
        el('td', null, r.item),
        el('td', { className: 'num' }, won(r.budget)),
        el('td', { className: 'num' }, won(r.spent)),
        el('td', { className: 'num' }, won(r.remaining)),
        el('td', { className: 'num rate' }, r.rate === null ? '-' : r.rate.toFixed(1) + '%'),
        el('td', null, note ? el('span', { className: 'flag' }, note) : '')
      ]));
    });

    if (!data.rows.length) {
      body.appendChild(el('tr', null, el('td', { colSpan: 6, className: 'empty' }, '해당 항목이 없습니다.')));
      return;
    }
    var t = data.total;
    body.appendChild(el('tr', { className: 'total' + (t.rate > 100 ? ' over' : '') }, [
      el('td', null, '합계'),
      el('td', { className: 'num' }, won(t.budget)),
      el('td', { className: 'num' }, won(t.spent)),
      el('td', { className: 'num' }, won(t.remaining)),
      el('td', { className: 'num rate' }, t.rate === null ? '-' : t.rate.toFixed(1) + '%'),
      el('td', null, '')
    ]));
  }

  // ===== 그리기: 지출 목록 =====

  function renderList(rows) {
    state.rows = rows;
    var body = $('listBody');
    body.replaceChildren();
    var total = rows.reduce(function (a, r) { return a + r.amount; }, 0);
    $('listCount').textContent = '(' + rows.length + '건, 합계 ' + won(total) + '원)';

    if (!rows.length) {
      body.appendChild(el('tr', null, el('td', { colSpan: 8, className: 'empty' }, '조건에 맞는 지출이 없습니다.')));
      return;
    }
    rows.forEach(function (r) {
      body.appendChild(el('tr', null, [
        el('td', null, r.date),
        el('td', null, r.dept),
        el('td', null, r.item),
        el('td', { className: 'num' }, won(r.amount)),
        el('td', { className: 'memo' }, r.memo),
        el('td', null, r.author),
        el('td', { className: 'muted' }, r.updatedAt),
        el('td', { className: 'actions' }, [
          state.token ? el('button', { type: 'button', title: r.id + ' 수정', onclick: function () { startEdit(r); } }, '수정') : null,
          state.token ? el('button', { type: 'button', className: 'danger', title: r.id + ' 삭제', onclick: function () { removeRow(r); } }, '삭제') : null,
          el('button', { type: 'button', title: r.id + ' 변경이력', onclick: function () { showHistory(r.id); } }, '이력')
        ])
      ]));
    });
  }

  // ===== 그리기: 변경이력 =====

  function describeRec(x) {
    return x.date + ' ' + x.dept + ' ' + x.item + ' ' + won(x.amount) + '원' +
      (x.memo ? ' "' + x.memo + '"' : '') + ' (' + x.author + ')';
  }

  function diffNodes(h) {
    if (h.action === '등록' && h.after) return [el('span', null, '새 지출: ' + describeRec(h.after))];
    if (!h.before || !h.after || typeof h.before !== 'object') return [el('span', null, String(h.after || ''))];
    var parts = [];
    ['date', 'dept', 'item', 'amount', 'memo', 'author', 'status'].forEach(function (k) {
      if (h.before[k] === h.after[k]) return;
      var fmt = function (v) { return k === 'amount' ? won(v) : (v === '' ? '(빈칸)' : String(v)); };
      if (parts.length) parts.push(el('br'));
      parts.push(el('span', null, [
        FIELD_LABEL[k] + ': ',
        el('del', null, fmt(h.before[k])),
        ' → ',
        el('ins', null, fmt(h.after[k]))
      ]));
    });
    if (h.action === '삭제') {
      parts.push(el('br'));
      parts.push(el('span', { className: 'muted' }, describeRec(h.before)));
    }
    return parts;
  }

  function renderHistory(list) {
    var body = $('historyBody');
    body.replaceChildren();
    $('historyLabel').textContent = state.historyId ? '(' + state.historyId + ')' : '(최근 20건)';
    $('btnHistoryAll').hidden = !state.historyId;
    if (!list.length) {
      body.appendChild(el('tr', null, el('td', { colSpan: 4, className: 'empty' }, '변경이력이 없습니다.')));
      return;
    }
    list.forEach(function (h) {
      body.appendChild(el('tr', null, [
        el('td', null, h.at),
        el('td', null, h.action),
        el('td', null, h.id),
        el('td', { className: 'diff' }, diffNodes(h))
      ]));
    });
  }

  // ===== 조회 =====

  /** 목록·집행률·변경이력을 다시 불러온다. 실패하면 Error 를 던진다 */
  async function loadAll() {
    var f = readFilter();
    var results = await Promise.all([
      api('list', f),
      api('summary', f),
      api('history', { id: state.historyId, limit: 20 })
    ]);
    renderList(results[0].data);
    renderSummary(results[1].data, f);
    renderHistory(results[2].data);
    // 수정 중인 지출이 목록에서 사라졌으면(다른 사람이 삭제 등) 수정 모드 해제
    if (state.editing && !state.rows.some(function (r) { return r.id === state.editing.id; })) {
      resetForm();
    }
  }

  async function search() {
    if (state.busy) return;
    var f = readFilter();
    if (f.from && f.to && f.from > f.to) {
      setStatus('시작일이 종료일보다 늦습니다.', 'error');
      return;
    }
    setBusy(true);
    setStatus('불러오는 중…');
    try {
      await loadAll();
      setStatus('조회 완료 · ' + new Date().toLocaleTimeString('ko-KR'));
    } catch (e) {
      setStatus(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function showHistory(id) {
    if (state.busy) return;
    state.historyId = id || '';
    setBusy(true);
    try {
      renderHistory((await api('history', { id: state.historyId, limit: 20 })).data);
      if (id) $('historyBody').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {
      setStatus(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  // ===== 등록 · 수정 폼 =====

  function readForm() {
    return {
      date: $('eDate').value,
      dept: $('eDept').value,
      item: $('eItem').value,
      amount: $('eAmount').value === '' ? '' : Number($('eAmount').value),
      memo: $('eMemo').value.trim(),
      author: $('eAuthor').value.trim()
    };
  }

  /** 서버와 같은 규칙으로 미리 검사. 문제 목록을 돌려준다 */
  function validateForm(v) {
    var errs = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) errs.push('일자를 입력하세요');
    if (v.amount === '' || !Number.isInteger(v.amount)) errs.push('금액은 정수로 입력하세요');
    else if (v.amount <= 0) errs.push('금액은 0보다 커야 합니다');
    else if (v.amount > LIMIT.AMOUNT_MAX) errs.push('금액은 ' + won(LIMIT.AMOUNT_MAX) + '원 이하여야 합니다');
    var known = state.meta && state.meta.budget.some(function (b) { return b.dept === v.dept && b.item === v.item; });
    if (!known) errs.push('부서와 항목을 선택하세요');
    if (v.memo.length > LIMIT.MEMO) errs.push('내용은 ' + LIMIT.MEMO + '자 이하');
    if (!v.author) errs.push('작성자를 입력하세요');
    else if (v.author.length > LIMIT.AUTHOR) errs.push('작성자는 ' + LIMIT.AUTHOR + '자 이하');
    return errs;
  }

  function setFormMsg(msg, isError) {
    $('formMsg').textContent = msg || '';
    $('formMsg').className = isError ? 'error' : '';
  }

  function resetForm() {
    state.editing = null;
    $('formPanel').classList.remove('editing');
    $('formTitle').textContent = '지출 등록';
    $('btnSave').textContent = '등록';
    $('btnCancel').hidden = true;
    $('eDate').value = today();
    $('eDept').value = '';
    $('eItem').value = '';
    $('eAmount').value = '';
    $('eMemo').value = '';
    $('eAuthor').value = localStorage.getItem('tb.author') || '';
    setFormMsg('');
  }

  function startEdit(r) {
    if (state.busy) return;
    state.editing = r;
    $('formPanel').classList.add('editing');
    $('formTitle').textContent = '지출 수정 (' + r.id + ')';
    $('btnSave').textContent = '저장';
    $('btnCancel').hidden = false;
    $('eDate').value = r.date;
    $('eDept').value = r.dept;
    $('eItem').value = r.item;
    $('eAmount').value = r.amount;
    $('eMemo').value = r.memo;
    $('eAuthor').value = r.author;
    setFormMsg('');
    $('formPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function save() {
    if (state.busy) return;
    var v = readForm();
    var errs = validateForm(v);
    if (errs.length) {
      setFormMsg(errs.join(' / '), true);
      return;
    }
    setFormMsg('');
    setBusy(true);
    setStatus('저장 중…');
    var editing = state.editing;
    try {
      var res = editing
        ? await api('update', Object.assign({ id: editing.id, updatedAt: editing.updatedAt }, v))
        : await api('create', v);
      if (!editing) localStorage.setItem('tb.author', v.author);
      var doneMsg = res.data.id + (editing ? ' 수정했습니다.' : ' 등록했습니다.');
      resetForm();
      await loadAll();
      if (res.warnings.length) setStatus(doneMsg + ' ⚠ ' + res.warnings.join(' / '), 'warn');
      else setStatus(doneMsg);
    } catch (e) {
      if (e.code === 'AUTH_REQUIRED') {
        setLoggedOut();
        setStatus(e.message, 'error');
      } else if (e.code === 'VALIDATION') {
        setFormMsg(e.message, true);
        setStatus('');
      } else if (e.code === 'CONFLICT' || e.code === 'ALREADY_DELETED' || e.code === 'NOT_FOUND') {
        resetForm();
        try { await loadAll(); } catch (ignore) { /* 아래 메시지가 더 중요 */ }
        setStatus(e.message + ' (목록을 다시 불러왔습니다)', 'error');
      } else {
        setStatus(e.message, 'error');
      }
    } finally {
      setBusy(false);
    }
  }

  async function removeRow(r) {
    if (state.busy) return;
    var ok = window.confirm(r.id + ' — ' + r.date + ' ' + r.dept + ' ' + r.item + ' ' + won(r.amount) + '원\n이 지출을 삭제할까요?');
    if (!ok) return;
    setBusy(true);
    setStatus('삭제 중…');
    try {
      await api('delete', { id: r.id, updatedAt: r.updatedAt });
      if (state.editing && state.editing.id === r.id) resetForm();
      await loadAll();
      setStatus(r.id + ' 삭제했습니다. (시트에는 상태 "삭제"로 남습니다)');
    } catch (e) {
      if (e.code === 'AUTH_REQUIRED') setLoggedOut();
      try { await loadAll(); } catch (ignore) { /* 아래 메시지가 더 중요 */ }
      setStatus(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  // ===== 로그인 =====

  /** 로그인 여부에 맞춰 화면을 바꾼다 */
  function applyAuth() {
    var on = !!state.token;
    $('loginForm').hidden = on;
    $('authState').hidden = !on;
    $('btnLogout').hidden = !on;
    $('loginHint').hidden = on;
    $('formPanel').hidden = !on;
    if (!on && state.editing) resetForm();
    renderList(state.rows); // 수정·삭제 버튼 표시 여부 갱신
  }

  function setLoggedIn(token) {
    state.token = token;
    sessionStorage.setItem(TOKEN_KEY, token);
    applyAuth();
  }

  function setLoggedOut() {
    state.token = '';
    sessionStorage.removeItem(TOKEN_KEY);
    applyAuth();
  }

  async function login() {
    if (state.busy) return;
    var pw = $('loginPw').value;
    if (!pw) { setStatus('비밀번호를 입력하세요.', 'error'); return; }
    setBusy(true);
    setStatus('로그인 중…');
    try {
      var res = await api('login', { password: pw });
      $('loginPw').value = '';
      setLoggedIn(res.data.token);
      setStatus('로그인했습니다. 등록·수정·삭제를 할 수 있습니다.');
    } catch (e) {
      $('loginPw').select();
      setStatus(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    if (state.busy) return;
    setBusy(true);
    try { await api('logout'); } catch (ignore) { /* 토큰은 어차피 화면에서 지운다 */ }
    setLoggedOut();
    setStatus('로그아웃했습니다.');
    setBusy(false);
  }

  // ===== 시작 =====

  async function init() {
    $('filterForm').addEventListener('submit', function (ev) { ev.preventDefault(); search(); });
    $('btnReset').addEventListener('click', function () {
      ['fDept', 'fItem', 'fFrom', 'fTo'].forEach(function (id) { $(id).value = ''; });
      search();
    });
    $('expenseForm').addEventListener('submit', function (ev) { ev.preventDefault(); save(); });
    $('btnCancel').addEventListener('click', resetForm);
    $('btnHistoryAll').addEventListener('click', function () { showHistory(''); });
    $('loginForm').addEventListener('submit', function (ev) { ev.preventDefault(); login(); });
    $('btnLogout').addEventListener('click', logout);

    setBusy(true);
    setStatus('부서·항목 목록을 불러오는 중…');
    try {
      var meta = (await api('meta')).data;
      state.meta = meta;
      fillSelect($('fDept'), meta.depts);
      fillSelect($('fItem'), meta.items);
      fillSelect($('eDept'), meta.depts);
      fillSelect($('eItem'), meta.items);
      // 저장된 토큰이 아직 유효한지 확인 (만료됐으면 로그아웃 상태로)
      if (state.token && !(await api('session')).data.valid) {
        state.token = '';
        sessionStorage.removeItem(TOKEN_KEY);
      }
    } catch (e) {
      setStatus(e.message, 'error');
      return; // busy 상태 유지: 목록 없이 조회하지 않음
    }
    resetForm();
    applyAuth();
    setBusy(false);
    search();
  }

  init();
})();
