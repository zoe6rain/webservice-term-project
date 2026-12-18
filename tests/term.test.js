// Term Project 에서 추가한 기능(회원가입, 행사 등록·수정·마감·삭제, 신청 마감, 출석) 테스트입니다.
// 각 테스트는 새 임시 DB 에서 시작합니다. 시간은 f.setNow() 로 옮겨서 마감·행사 시작 전후를 확인합니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './helpers.js';

const DAY = 24 * 60 * 60 * 1000;
const iso = ms => new Date(Date.now() + ms).toISOString();
function expect(r, status, code) { assert.equal(r.status, status, JSON.stringify(r.data)); if (code) assert.equal(r.data.code, code); }
const users = f => f.db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
const eventRow = (f, id) => f.db.prepare('SELECT * FROM events WHERE id=?').get(id);
const plain = rows => rows.map(r => ({ ...r }));   // node:sqlite 결과는 프로토타입이 없는 객체라 비교용으로 복사
const apps = f => plain(f.db.prepare('SELECT id,status FROM applications ORDER BY id').all());
const historyRows = f => plain(f.db.prepare('SELECT application_id,action,from_status,to_status FROM application_history ORDER BY id').all());
const newEvent = (over = {}) => ({ title: '해커톤 사전 모임', description: '팀 빌딩', capacity: 2, applyDeadline: iso(2 * DAY), eventAt: iso(3 * DAY), ...over });
const post = (f, path, name, body = {}) => f.request(path, { method: 'POST', token: f.tokens[name], body });
async function approvedOn(f, name, eventId) {
  const a = (await f.apply(name, eventId)).data;
  expect(await f.action(eventId === 2 ? 'manager2' : 'manager1', a.id, 'approve'), 200);
  return a;
}

// ---------- 회원가입
test('P01 회원가입 성공: 학생 역할, 비밀번호는 해시로만 저장, 바로 로그인 가능', async t => {
  const f = await fixture(t);
  const r = await f.request('/api/auth/signup', { method: 'POST', body: { username: 'newbie01', password: 'Hello1234', name: '신입' } });
  expect(r, 201);
  assert.equal(r.data.user.role, 'STUDENT');
  assert.ok(r.data.accessToken);
  const row = f.db.prepare('SELECT * FROM users WHERE username=?').get('newbie01');
  assert.notEqual(row.password_hash, 'Hello1234');
  assert.equal(row.password_hash.length, 128);          // scrypt 64바이트 hex
  assert.ok(row.salt.length >= 32);
  expect(await f.request('/api/auth/login', { method: 'POST', body: { username: 'newbie01', password: 'Hello1234' } }), 200);
  expect(await f.request('/api/auth/login', { method: 'POST', body: { username: 'newbie01', password: 'Wrong1234' } }), 401, 'INVALID_CREDENTIALS');
});

test('P02 회원가입 중복 아이디는 409, 사용자 수 그대로', async t => {
  const f = await fixture(t), before = users(f);
  expect(await f.request('/api/auth/signup', { method: 'POST', body: { username: 'alice', password: 'Hello1234', name: '가짜' } }), 409, 'USERNAME_TAKEN');
  assert.equal(users(f), before);
});

test('P03 회원가입 입력 오류·역할 위조는 400, 사용자 수 그대로', async t => {
  const f = await fixture(t), before = users(f);
  for (const body of [
    { username: 'ab', password: 'Hello1234', name: '짧은아이디' },
    { username: 'newbie02', password: 'short1', name: '짧은비번' },
    { username: 'newbie02', password: 'onlyletters', name: '숫자없음' },
    { username: 'newbie02', password: 'Hello1234', name: '' },
    { username: 'newbie02', password: 'Hello1234', name: '운영자', role: 'MANAGER' }
  ]) expect(await f.request('/api/auth/signup', { method: 'POST', body }), 400, 'BAD_INPUT');
  assert.equal(users(f), before);
});

// ---------- 행사 CRUD
test('P04 행사 등록: 운영진 201, 학생 403, 비로그인 401, 잘못된 날짜 400', async t => {
  const f = await fixture(t);
  const r = await post(f, '/api/events', 'manager1', newEvent());
  expect(r, 201);
  assert.equal(r.data.managerId, 3); assert.equal(r.data.status, 'OPEN'); assert.equal(r.location, `/api/events/${r.data.id}`);
  expect(await post(f, '/api/events', 'alice', newEvent()), 403, 'FORBIDDEN');
  expect(await f.request('/api/events', { method: 'POST', body: newEvent() }), 401);
  expect(await post(f, '/api/events', 'manager1', newEvent({ applyDeadline: iso(5 * DAY) })), 400);   // 마감이 시작보다 늦음
  expect(await post(f, '/api/events', 'manager1', newEvent({ applyDeadline: iso(-DAY) })), 400);      // 과거 마감
  expect(await post(f, '/api/events', 'manager1', newEvent({ capacity: 0 })), 400);
  expect(await post(f, '/api/events', 'manager1', newEvent({ managerId: 4 })), 400);                 // 담당자 위조
  assert.equal(f.db.prepare('SELECT COUNT(*) AS n FROM events').get().n, 3);
});

test('P05 행사 수정: 담당 운영진만, 없는 행사는 404', async t => {
  const f = await fixture(t);
  const r = await f.request('/api/events/1', { method: 'PUT', token: f.tokens.manager1, body: newEvent({ title: '설명회 (장소 변경)', capacity: 5 }) });
  expect(r, 200);
  assert.equal(eventRow(f, 1).title, '설명회 (장소 변경)'); assert.equal(eventRow(f, 1).capacity, 5);
  const before = eventRow(f, 1);
  expect(await f.request('/api/events/1', { method: 'PUT', token: f.tokens.manager2, body: newEvent() }), 403, 'FORBIDDEN');
  expect(await f.request('/api/events/1', { method: 'PUT', token: f.tokens.alice, body: newEvent() }), 403, 'FORBIDDEN');
  expect(await f.request('/api/events/99', { method: 'PUT', token: f.tokens.manager1, body: newEvent() }), 404, 'NOT_FOUND');
  assert.deepEqual(eventRow(f, 1), before);
});

test('P06 승인 인원보다 정원을 줄이는 수정은 409, 행사 그대로', async t => {
  const f = await fixture(t);
  await approvedOn(f, 'alice', 1); await approvedOn(f, 'bob', 1);
  const before = eventRow(f, 1);
  expect(await f.request('/api/events/1', { method: 'PUT', token: f.tokens.manager1, body: newEvent({ capacity: 1 }) }), 409, 'CAPACITY_BELOW_APPROVED');
  assert.deepEqual(eventRow(f, 1), before);
  expect(await f.request('/api/events/1', { method: 'PUT', token: f.tokens.manager1, body: newEvent({ capacity: 2 }) }), 200);
});

// ---------- 신청 마감 시간
test('P07 신청 마감 시간이 지나면 409 DEADLINE_PASSED, 신청 0건', async t => {
  const f = await fixture(t);
  f.setNow(Date.now() + 7 * DAY + 60_000);  // 예시 행사 마감(7일 뒤) + 1분
  expect(await f.apply('alice', 1), 409, 'DEADLINE_PASSED');
  assert.equal(apps(f).length, 0);
  f.setNow(null);
  expect(await f.apply('alice', 1), 201);
});

// ---------- 행사 마감
test('P08 행사 마감: 대기 신청은 CANCELLED + EVENT_CLOSE 이력, 승인은 유지, 이후 신청·수정·재마감 409', async t => {
  const f = await fixture(t);
  const a = await approvedOn(f, 'alice', 1);
  const b = (await f.apply('bob', 1)).data, c = (await f.apply('charlie', 1)).data;
  const r = await post(f, '/api/events/1/close', 'manager1');
  expect(r, 200);
  assert.equal(r.data.cancelledCount, 2); assert.equal(r.data.event.status, 'CLOSED');
  assert.deepEqual(apps(f), [{ id: a.id, status: 'APPROVED' }, { id: b.id, status: 'CANCELLED' }, { id: c.id, status: 'CANCELLED' }]);
  const closeHist = historyRows(f).filter(h => h.action === 'EVENT_CLOSE');
  assert.deepEqual(closeHist.map(h => h.application_id), [b.id, c.id]);
  assert.ok(closeHist.every(h => h.from_status === 'PENDING' && h.to_status === 'CANCELLED'));
  const snap = apps(f);
  expect(await post(f, '/api/events/1/close', 'manager1'), 409, 'INVALID_STATE');
  expect(await f.request('/api/events/1', { method: 'PUT', token: f.tokens.manager1, body: newEvent() }), 409, 'INVALID_STATE');
  expect(await post(f, '/api/events/1/close', 'manager2'), 403, 'FORBIDDEN');
  assert.deepEqual(apps(f), snap);
  // 새로 가입한 학생도 마감된 행사에는 신청할 수 없음
  const s = await f.request('/api/auth/signup', { method: 'POST', body: { username: 'late_one', password: 'Hello1234', name: '늦은학생' } });
  expect(await f.request('/api/events/1/applications', { method: 'POST', token: s.data.accessToken, body: {} }), 409, 'EVENT_CLOSED');
});

test('P09 행사 삭제: 신청이 없으면 삭제, 신청 기록이 있으면 409', async t => {
  const f = await fixture(t);
  const e = (await post(f, '/api/events', 'manager1', newEvent())).data;
  expect(await f.request(`/api/events/${e.id}`, { method: 'DELETE', token: f.tokens.manager2 }), 403, 'FORBIDDEN');
  expect(await f.request(`/api/events/${e.id}`, { method: 'DELETE', token: f.tokens.manager1 }), 200);
  assert.equal(eventRow(f, e.id), undefined);
  const a = (await f.apply('alice', 1)).data;
  expect(await f.action('alice', a.id, 'cancel'), 200);   // 취소된 신청도 기록이므로 삭제 불가
  expect(await f.request('/api/events/1', { method: 'DELETE', token: f.tokens.manager1 }), 409, 'EVENT_HAS_APPLICATIONS');
  assert.ok(eventRow(f, 1));
});

// ---------- 출석
test('P10 출석: 행사 시작 전 409, 시작 후 ATTENDED + ATTEND 이력, 중복 출석 409', async t => {
  const f = await fixture(t);
  const a = await approvedOn(f, 'alice', 1);
  expect(await f.action('manager1', a.id, 'attend'), 409, 'EVENT_NOT_STARTED');
  assert.equal(apps(f)[0].status, 'APPROVED');
  f.setNow(Date.now() + 8 * DAY + 60_000);  // 예시 행사 시작(8일 뒤) + 1분
  const r = await f.action('manager1', a.id, 'attend');
  expect(r, 200); assert.equal(r.data.status, 'ATTENDED');
  assert.deepEqual(historyRows(f).at(-1), { application_id: a.id, action: 'ATTEND', from_status: 'APPROVED', to_status: 'ATTENDED' });
  const count = historyRows(f).length;
  expect(await f.action('manager1', a.id, 'attend'), 409, 'INVALID_STATE');
  assert.equal(historyRows(f).length, count);
});

test('P11 출석 권한·상태: 학생·다른 운영진 403, 대기 신청 409', async t => {
  const f = await fixture(t, { demo: true });   // 지난 행사(3번)에 alice·bob 승인 상태
  const [a] = f.db.prepare("SELECT id FROM applications WHERE event_id=3 ORDER BY id").all();
  expect(await f.action('alice', a.id, 'attend'), 403, 'FORBIDDEN');
  expect(await f.action('manager2', a.id, 'attend'), 403, 'FORBIDDEN');
  expect(await f.action('manager1', 999, 'attend'), 404, 'NOT_FOUND');
  const p = (await f.apply('charlie', 1)).data;
  expect(await f.action('manager1', p.id, 'attend'), 409, 'INVALID_STATE');
  expect(await f.action('manager1', a.id, 'attend'), 200);
});

test('P12 출석한 신청은 승인 취소 불가, 정원 계산에 포함', async t => {
  const f = await fixture(t);
  const a = await approvedOn(f, 'alice', 2);   // 2번 행사 정원 1
  f.setNow(Date.now() + 9 * DAY + 60_000);
  expect(await f.action('manager2', a.id, 'attend'), 200);
  expect(await f.request(`/api/applications/${a.id}/revoke`, { method: 'POST', token: f.tokens.manager2, body: { reason: '출석 후 취소 시도' } }), 409, 'INVALID_STATE');
  assert.equal((await f.request('/api/events/2')).data.approvedCount, 1);
});

// ---------- 트랜잭션 롤백
test('P13 마감 처리 중 오류가 나면 행사·신청·이력 모두 처음 상태로 롤백', async t => {
  const f = await fixture(t);
  const b = (await f.apply('bob', 1)).data; (await f.apply('charlie', 1));
  // 두 번째 대기 신청의 EVENT_CLOSE 이력 저장에서 일부러 실패시킴
  f.db.exec(`CREATE TRIGGER fail_close BEFORE INSERT ON application_history
    WHEN NEW.action='EVENT_CLOSE' AND NEW.application_id<>${b.id} BEGIN SELECT RAISE(ABORT,'forced failure'); END;`);
  const before = { e: eventRow(f, 1), a: apps(f), h: historyRows(f) };
  expect(await post(f, '/api/events/1/close', 'manager1'), 500, 'INTERNAL_ERROR');
  assert.deepEqual({ e: eventRow(f, 1), a: apps(f), h: historyRows(f) }, before);
  assert.equal(eventRow(f, 1).status, 'OPEN');
});

test('P14 출석 이력 저장이 실패하면 상태 변경도 롤백', async t => {
  const f = await fixture(t);
  const a = await approvedOn(f, 'alice', 1);
  f.setNow(Date.now() + 8 * DAY + 60_000);
  f.db.exec(`CREATE TRIGGER fail_attend BEFORE INSERT ON application_history WHEN NEW.action='ATTEND' BEGIN SELECT RAISE(ABORT,'forced failure'); END;`);
  expect(await f.action('manager1', a.id, 'attend'), 500, 'INTERNAL_ERROR');
  assert.equal(apps(f)[0].status, 'APPROVED');
  assert.equal(historyRows(f).filter(h => h.action === 'ATTEND').length, 0);
});
