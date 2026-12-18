import express from 'express';
import { fileURLToPath } from 'node:url';
import { createAuth } from './auth.js';
import { createRepository } from './repository.js';
import { createApplicationService } from './application-service.js';
import { createEventService } from './event-service.js';
import { systemClock } from './transaction.js';
import { AppError, badInput, missing, forbidden } from './errors.js';

const bad = badInput;
function positiveId(value) { if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) throw bad(); return Number(value); }
function emptyBody(req) { const b = req.body; if (b !== undefined && (!b || Array.isArray(b) || typeof b !== 'object' || Object.keys(b).length)) throw bad(); }
function onlyKeys(b, keys) { if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !keys.includes(k))) throw bad(); }

// [추가] 회원가입 입력 검사
function signupInput(b) {
  onlyKeys(b, ['username', 'password', 'name']);
  const { username, password, name } = b;
  if (typeof username !== 'string' || !/^[a-z0-9_]{4,20}$/.test(username))
    throw bad('아이디는 영문 소문자·숫자·밑줄 4~20자입니다.');
  if (typeof password !== 'string' || password.length < 8 || password.length > 64 || !/[A-Za-z]/.test(password) || !/\d/.test(password))
    throw bad('비밀번호는 영문과 숫자를 포함한 8~64자입니다.');
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 30) throw bad('이름은 1~30자입니다.');
  return { username, password, name: name.trim() };
}

// [추가] 행사 입력 검사. 시간은 ISO 8601 문자열로 받습니다.
function eventInput(b) {
  onlyKeys(b, ['title', 'description', 'capacity', 'applyDeadline', 'eventAt']);
  const { title, description = '', capacity, applyDeadline, eventAt } = b;
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 100) throw bad('제목은 1~100자입니다.');
  if (typeof description !== 'string' || description.length > 1000) throw bad('설명은 1000자 이하입니다.');
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 500) throw bad('정원은 1~500 사이 정수입니다.');
  const d = new Date(applyDeadline), e = new Date(eventAt);
  if (typeof applyDeadline !== 'string' || typeof eventAt !== 'string' || isNaN(d) || isNaN(e)) throw bad('날짜 형식이 올바르지 않습니다.');
  if (d > e) throw bad('신청 마감은 행사 시작보다 늦을 수 없습니다.');
  return { title: title.trim(), description: description.trim(), capacity, applyDeadline: d.toISOString(), eventAt: e.toISOString() };
}

export function createApp({ db, secret, now = systemClock, serviceFactory = createApplicationService }) {
  const app = express(), repo = createRepository(db), auth = createAuth(db, secret);
  const service = serviceFactory(repo, { now }), events = createEventService(repo, { now });
  app.disable('x-powered-by'); app.use(express.json({ limit: '8kb' }));
  app.use('/api', (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

  // ---- 인증
  app.post('/api/auth/signup', (req, res) => {
    const { username, password, name } = signupInput(req.body);
    res.status(201).json(auth.register(username, password, name));
  });
  app.post('/api/auth/login', (req, res) => {
    const b = req.body;
    if (!b || typeof b.username !== 'string' || typeof b.password !== 'string' || !b.username || b.username.length > 40 || !b.password || b.password.length > 100 || Object.keys(b).some(k => !['username', 'password'].includes(k))) throw bad();
    res.json(auth.login(b.username, b.password));
  });
  app.get('/api/me', auth.middleware, (req, res) => res.json(req.user));

  // ---- 행사
  app.get('/api/events', (_req, res) => res.json(repo.events()));
  app.get('/api/events/:id', (req, res) => { const e = repo.event(positiveId(req.params.id)); if (!e) throw missing('행사'); res.json(e); });
  app.post('/api/events', auth.middleware, (req, res) => {
    const e = events.create(req.user, eventInput(req.body));
    res.status(201).location(`/api/events/${e.id}`).json(e);
  });
  app.put('/api/events/:id', auth.middleware, (req, res) => {
    const id = positiveId(req.params.id);
    res.json(events.update(req.user, id, eventInput(req.body)));
  });
  app.post('/api/events/:id/close', auth.middleware, (req, res) => {
    const id = positiveId(req.params.id); emptyBody(req);
    res.json(events.close(req.user, id));
  });
  app.delete('/api/events/:id', auth.middleware, (req, res) => {
    res.json(events.remove(req.user, positiveId(req.params.id)));
  });

  // ---- 신청
  app.get('/api/applications/mine', auth.middleware, (req, res) => res.json(repo.mine(req.user.id)));
  app.get('/api/events/:id/applications', auth.middleware, (req, res) => {
    const e = repo.event(positiveId(req.params.id)); if (!e) throw missing('행사');
    if (req.user.role !== 'MANAGER' || e.managerId !== req.user.id) throw forbidden();
    res.json(repo.forEvent(e.id));
  });
  app.get('/api/applications/:id', auth.middleware, (req, res) => {
    const a = repo.application(positiveId(req.params.id)); if (!a) throw missing('신청');
    const e = repo.event(a.eventId);
    if (a.userId !== req.user.id && !(req.user.role === 'MANAGER' && e.managerId === req.user.id)) throw forbidden();
    res.json(a);
  });
  app.get('/api/applications/:id/history', auth.middleware, (req, res) => {
    const a = repo.application(positiveId(req.params.id)); if (!a) throw missing('신청');
    const e = repo.event(a.eventId);
    if (a.userId !== req.user.id && !(req.user.role === 'MANAGER' && e.managerId === req.user.id)) throw forbidden();
    res.json(repo.history(a.id));
  });
  app.post('/api/applications/:id/revoke', auth.middleware, (req, res) => {
    const id = positiveId(req.params.id), b = req.body;
    if (!b || typeof b.reason !== 'string' || Object.keys(b).length !== 1) throw bad();
    const reason = b.reason.trim(); if (reason.length < 5 || reason.length > 200) throw bad('사유는 5~200자입니다.');
    res.json(service.revoke(req.user, id, reason));
  });
  app.post('/api/events/:id/applications', auth.middleware, (req, res) => {
    const id = positiveId(req.params.id); emptyBody(req);
    const a = service.apply(req.user, id); res.status(201).location(`/api/applications/${a.id}`).json(a);
  });
  for (const action of ['cancel', 'approve', 'attend']) app.post(`/api/applications/:id/${action}`, auth.middleware, (req, res) => {
    const id = positiveId(req.params.id); emptyBody(req); res.json(service[action](req.user, id));
  });

  app.use('/api', (_req, _res, next) => next(missing('API')));
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url))));
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') err = bad();
    const status = err instanceof AppError ? err.status : 500;
    if (status === 401) res.set('WWW-Authenticate', 'Bearer');
    if (status === 500) console.error(err.message);
    res.status(status).json({ code: status === 500 ? 'INTERNAL_ERROR' : err.code, message: status === 500 ? '서버에서 처리하지 못했습니다.' : err.message });
  });
  return app;
}
