const $ = id => document.getElementById(id);
let token = '', user = null, selectedId = null, events = [], refreshVersion = 0, editingId = null;
const labels = { PENDING: '승인 대기', APPROVED: '참가 승인', CANCELLED: '취소됨', REVOKED: '승인 취소', ATTENDED: '출석 완료' };
const actionLabels = { APPLY: '신청', CANCEL: '본인 취소', APPROVE: '승인', REVOKE: '승인 취소', AUTO_APPROVE: '자동 승급', ATTEND: '출석', EVENT_CLOSE: '행사 마감으로 취소' };
const fmt = s => new Date(s).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit' });
// datetime-local 입력값 <-> ISO 문자열
const toLocalInput = iso => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const fromLocalInput = v => new Date(v).toISOString();

function notice(message, error = false) { $('notice').textContent = message; $('notice').className = error ? 'error' : ''; }
function node(tag, text, className = '') { const n = document.createElement(tag); n.textContent = text; n.className = className; return n; }
function button(text, className, onclick) { const b = node('button', text, className); b.onclick = () => onclick(b); return b; }
function identity() {
  $('identity').textContent = user ? `${user.name} (${user.username}) · ${user.role === 'STUDENT' ? '학생' : '운영진'}` : '로그인 전';
  $('logout').hidden = !user; $('login-section').hidden = !!user; $('create-section').hidden = user?.role !== 'MANAGER';
}
function clearAuth() { token = ''; user = null; refreshVersion++; identity(); }

async function api(path, { method = 'GET', body, inspect = true } = {}) {
  const requestToken = token; let res;
  try { res = await fetch(path, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }); }
  catch { throw new Error('응답을 받지 못했습니다. 변경이 저장되었을 수 있으니 새로고침으로 확인하세요.'); }
  const data = await res.json();
  if (inspect) { $('response-meta').textContent = `${method} ${path} → HTTP ${res.status}`; const safe = { ...data }; delete safe.accessToken; $('response-body').textContent = JSON.stringify(Array.isArray(data) ? data : safe, null, 2); }
  if (res.status === 401 && requestToken && requestToken === token) clearAuth();
  if (!res.ok) throw new Error(`${res.status} ${data.code}: ${data.message}`);
  return data;
}

async function act(btn, path, { method = 'POST', body = {}, done = '처리가 완료되었습니다.' } = {}) {
  btn.disabled = true;
  try { await api(path, { method, body }); notice(done); }
  catch (e) { notice(e.message, true); }
  finally { try { await refresh(); } catch (e) { notice(e.message, true); } btn.disabled = false; }
}

function renderEvents() {
  if (!events.length) { $('events').replaceChildren(node('p', '등록된 행사가 없습니다.', 'empty')); return; }
  $('events').replaceChildren(...events.map(e => {
    const card = node('article', '', 'event' + (e.id === selectedId ? ' selected' : '') + (e.status === 'CLOSED' ? ' closed' : ''));
    const head = node('div', '', 'row'); head.append(node('h3', e.title), node('span', e.status === 'OPEN' ? (new Date(e.applyDeadline) < new Date() ? '신청 마감' : '모집 중') : '행사 마감', 'status ev-' + e.status));
    card.append(head, node('p', e.description || '설명 없음'));
    card.append(node('p', `신청 마감 ${fmt(e.applyDeadline)} · 행사 ${fmt(e.eventAt)} · 담당 ${e.managerName}`, 'meta'));
    const row = node('div', '', 'row');
    row.append(node('span', `승인 ${e.approvedCount} / 정원 ${e.capacity}명 · 대기 ${e.pendingCount}`, 'capacity'));
    row.append(button(e.id === selectedId ? '선택됨' : '선택', 'quiet', () => { selectedId = e.id; refresh().catch(err => notice(err.message, true)); }));
    card.append(row); return card;
  }));
}

function managerEventActions(event) {
  const box = node('div', '', 'event-actions');
  if (event.status === 'OPEN') {
    box.append(button('행사 수정', 'quiet', () => startEdit(event)));
    box.append(button('행사 마감 (대기 신청 일괄 취소)', 'danger', b => act(b, `/api/events/${event.id}/close`, { done: '행사를 마감했습니다. 대기 중이던 신청은 취소 처리되었습니다.' })));
  }
  box.append(button('행사 삭제', 'danger', b => act(b, `/api/events/${event.id}`, { method: 'DELETE', body: undefined, done: '행사를 삭제했습니다.' })
    .then(() => { if (!events.find(e => e.id === event.id)) selectedId = null; })));
  return box;
}

function historyToggle(a) {
  const historyBox = node('div', '', 'history');
  const b = button('변경 이력', 'quiet', async btn => {
    if (historyBox.childElementCount) { historyBox.replaceChildren(); return; }
    btn.disabled = true;
    try {
      const rows = await api(`/api/applications/${a.id}/history`);
      historyBox.replaceChildren(...rows.map(h => node('p', `#${h.id} ${actionLabels[h.action] || h.action} · ${labels[h.fromStatus] || '없음'} → ${labels[h.toStatus]} · ${h.actorName}` +
        (h.reason ? ` · 사유: ${h.reason}` : '') + (h.causeHistoryId ? ` · 원인 이력 #${h.causeHistoryId}` : '') + ` · ${fmt(h.createdAt)}`)));
    } catch (e) { notice(e.message, true); } finally { btn.disabled = false; }
  });
  return [b, historyBox];
}

function applicationRow(a, who, event) {
  const box = node('article', '', 'app-row'), row = node('div', '', 'row');
  row.append(node('strong', who.role === 'MANAGER' ? `${a.applicantName} · #${a.id}` : `내 신청 #${a.id}`), node('span', labels[a.status] || a.status, 'status ' + a.status));
  box.append(row, node('p', `신청 ${fmt(a.createdAt)} · 최근 변경 ${fmt(a.updatedAt)}`));
  if (who.role === 'STUDENT' && a.status === 'PENDING') box.append(button('신청 취소', 'danger', b => act(b, `/api/applications/${a.id}/cancel`, { done: '신청을 취소했습니다.' })));
  if (who.role === 'MANAGER') {
    if (a.status === 'PENDING') box.append(button('참가 승인', '', b => act(b, `/api/applications/${a.id}/approve`, { done: '승인했습니다.' })));
    if (a.status === 'APPROVED') {
      box.append(button('출석 체크', '', b => act(b, `/api/applications/${a.id}/attend`, { done: '출석 처리했습니다.' })));
      const label = node('label', '승인 취소 사유 (5~200자)'), input = document.createElement('input');
      input.maxLength = 200; input.placeholder = '예: 행사 운영 사정으로 승인 취소'; label.append(input);
      box.append(label, button('승인 취소 및 다음 대기자 승급', 'danger', b => act(b, `/api/applications/${a.id}/revoke`, { body: { reason: input.value }, done: '승인을 취소했습니다. 대기자가 있으면 1명이 자동 승인됩니다.' })));
    }
  }
  box.append(...historyToggle(a));
  return box;
}

async function refresh() {
  const revision = ++refreshVersion, who = user;
  const list = await api('/api/events', { inspect: false }); if (revision !== refreshVersion) return;
  events = list; if (selectedId === null && events.length) selectedId = events[0].id; if (!events.find(e => e.id === selectedId)) selectedId = events[0]?.id ?? null;
  renderEvents();
  const event = events.find(e => e.id === selectedId);
  $('selected-title').textContent = event?.title || '행사 없음';
  $('event-actions').replaceChildren(); $('applications').replaceChildren();
  if (!event) return;
  if (!who) { $('list-label').textContent = '신청 현황'; $('list-help').textContent = '로그인하면 신청하거나 신청 상태를 확인할 수 있습니다.'; return; }
  if (who.role === 'MANAGER') {
    $('list-label').textContent = '신청자 명단';
    if (event.managerId !== who.id) { $('list-help').textContent = '담당 운영진만 명단을 보고 처리할 수 있습니다.'; return; }
    $('list-help').textContent = '승인 취소 시 가장 먼저 대기한 1명이 자동 승인됩니다. 출석 체크는 행사 시작 후에 가능합니다.';
    $('event-actions').append(managerEventActions(event));
    const apps = await api(`/api/events/${event.id}/applications`, { inspect: false }); if (revision !== refreshVersion) return;
    $('applications').replaceChildren(...(apps.length ? apps.map(a => applicationRow(a, who, event)) : [node('p', '아직 신청자가 없습니다.', 'empty')]));
  } else {
    $('list-label').textContent = '내 신청';
    $('list-help').textContent = '마감 전까지 신청할 수 있고, 승인 대기 중인 신청만 취소할 수 있습니다.';
    const apps = (await api('/api/applications/mine', { inspect: false })).filter(a => a.eventId === event.id); if (revision !== refreshVersion) return;
    if (!apps.length) $('applications').replaceChildren(node('p', '아직 신청하지 않은 행사입니다.', 'empty'), button('참가 신청', '', b => act(b, `/api/events/${event.id}/applications`, { done: '신청했습니다. 운영진 승인을 기다려 주세요.' })));
    else $('applications').replaceChildren(...apps.map(a => applicationRow(a, who, event)));
  }
}

// ---- 행사 등록·수정 폼 (운영진)
function resetForm() {
  editingId = null; $('form-title').textContent = '새 행사 만들기'; $('ev-submit').textContent = '행사 등록'; $('ev-cancel').hidden = true;
  $('event-form').reset();
  const d = new Date(Date.now() + 3 * 864e5), s = new Date(Date.now() + 4 * 864e5); d.setHours(23, 59, 0, 0); s.setHours(18, 0, 0, 0);
  $('ev-deadline').value = toLocalInput(d.toISOString()); $('ev-at').value = toLocalInput(s.toISOString());
}
function startEdit(e) {
  editingId = e.id; $('form-title').textContent = `행사 수정: ${e.title}`; $('ev-submit').textContent = '수정 저장'; $('ev-cancel').hidden = false;
  $('ev-title').value = e.title; $('ev-description').value = e.description; $('ev-capacity').value = e.capacity;
  $('ev-deadline').value = toLocalInput(e.applyDeadline); $('ev-at').value = toLocalInput(e.eventAt);
  $('create-section').scrollIntoView({ behavior: 'smooth' });
}
$('ev-cancel').onclick = resetForm;
$('event-form').onsubmit = async ev => {
  ev.preventDefault(); const b = $('ev-submit'); b.disabled = true;
  const body = { title: $('ev-title').value, description: $('ev-description').value, capacity: Number($('ev-capacity').value), applyDeadline: fromLocalInput($('ev-deadline').value), eventAt: fromLocalInput($('ev-at').value) };
  try {
    const saved = await api(editingId ? `/api/events/${editingId}` : '/api/events', { method: editingId ? 'PUT' : 'POST', body });
    notice(editingId ? '행사를 수정했습니다.' : '행사를 등록했습니다.'); selectedId = saved.id; resetForm(); await refresh();
  } catch (e) { notice(e.message, true); } finally { b.disabled = false; }
};

// ---- 로그인·회원가입
async function signedIn(r, message) { token = r.accessToken; user = r.user; identity(); notice(message); await refresh(); }
$('login-form').onsubmit = async e => {
  e.preventDefault(); const b = e.submitter; b.disabled = true;
  try { await signedIn(await api('/api/auth/login', { method: 'POST', body: { username: $('username').value, password: $('password').value } }), '로그인했습니다.'); }
  catch (err) { notice(err.message, true); } finally { b.disabled = false; }
};
$('signup-form').onsubmit = async e => {
  e.preventDefault(); const b = e.submitter; b.disabled = true;
  try { await signedIn(await api('/api/auth/signup', { method: 'POST', body: { username: $('su-username').value, password: $('su-password').value, name: $('su-name').value } }), '회원가입이 완료되어 로그인했습니다.'); $('signup-form').reset(); }
  catch (err) { notice(err.message, true); } finally { b.disabled = false; }
};
$('logout').onclick = () => { clearAuth(); notice('로그아웃했습니다.'); refresh().catch(e => notice(e.message, true)); };
$('refresh').onclick = () => refresh().then(() => notice('현재 저장 상태를 다시 불러왔습니다.')).catch(e => notice(e.message, true));
for (const b of document.querySelectorAll('[data-user]')) b.onclick = () => { $('username').value = b.dataset.user; $('password').value = 'Classroom123!'; };
resetForm(); identity(); refresh().catch(e => notice(e.message, true));
