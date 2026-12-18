import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, scryptSync } from 'node:crypto';

export const defaultDbPath = fileURLToPath(new URL('../data/app.sqlite', import.meta.url));

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: scryptSync(password, salt, 64).toString('hex') };
}

const STATUSES = "'PENDING','APPROVED','CANCELLED','REVOKED','ATTENDED'";

export function openDb(path = defaultDbPath, { seedPassword = process.env.SEED_PASSWORD || 'Classroom123!', demo = false } = {}) {
  if (path !== ':memory:') mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('STUDENT','MANAGER')),
      salt TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      capacity INTEGER NOT NULL CHECK(capacity>0),
      manager_id INTEGER NOT NULL REFERENCES users(id),
      apply_deadline TEXT NOT NULL,
      event_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN','CLOSED')),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_id INTEGER NOT NULL REFERENCES events(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN (${STATUSES})),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      UNIQUE(event_id,user_id)
    );
    CREATE TABLE IF NOT EXISTS application_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      application_id INTEGER NOT NULL REFERENCES applications(id),
      actor_id INTEGER NOT NULL REFERENCES users(id),
      action TEXT NOT NULL CHECK(action IN ('APPLY','CANCEL','APPROVE','REVOKE','AUTO_APPROVE','ATTEND','EVENT_CLOSE')),
      from_status TEXT CHECK(from_status IN (${STATUSES})),
      to_status TEXT NOT NULL CHECK(to_status IN (${STATUSES})),
      reason TEXT,
      cause_history_id INTEGER REFERENCES application_history(id),
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );`);
  if (db.prepare('SELECT COUNT(*) AS n FROM users').get().n === 0) seed(db, seedPassword, demo);
  return db;
}

// 예시 데이터. 계정 5개와 행사 2개는 항상 만들고, demo 가 true 이면 출석 시연용 '지난 행사'를 하나 더 만듭니다.
// 비밀번호는 환경변수 SEED_PASSWORD 로 바꿀 수 있습니다 (기본값은 수업 연습용 비밀번호).
function seed(db, password, demo) {
  const day = 24 * 60 * 60 * 1000, now = Date.now();
  const at = offset => new Date(now + offset).toISOString();
  db.exec('BEGIN');
  try {
    const users = [['alice', '민지', 'STUDENT'], ['bob', '준호', 'STUDENT'], ['manager1', '운영진 A', 'MANAGER'],
      ['manager2', '운영진 B', 'MANAGER'], ['charlie', '서연', 'STUDENT']];
    const ids = {};
    for (const [username, name, role] of users) {
      const { salt, hash } = hashPassword(password);
      ids[username] = Number(db.prepare('INSERT INTO users(username,name,role,salt,password_hash) VALUES (?,?,?,?,?)')
        .run(username, name, role, salt, hash).lastInsertRowid);
    }
    const ev = db.prepare('INSERT INTO events(title,description,capacity,manager_id,apply_deadline,event_at) VALUES (?,?,?,?,?,?)');
    ev.run('웹 개발 동아리 신입 설명회', '동아리 소개와 프로젝트 시연. 선착순이 아니라 운영진이 신청서를 보고 승인합니다.', 2, ids.manager1, at(7 * day), at(8 * day));
    ev.run('알고리즘 스터디 1회차', '정원 1명인 소규모 스터디입니다.', 1, ids.manager2, at(7 * day), at(9 * day));
    if (demo) {
    const past = Number(ev.run('지난주 코딩 모임', '이미 진행한 모임입니다. 승인된 참가자의 출석을 처리합니다.', 3, ids.manager1, at(-3 * day), at(-1 * day)).lastInsertRowid);
    const app = db.prepare("INSERT INTO applications(event_id,user_id,status) VALUES (?,?,?)");
    const hist = db.prepare('INSERT INTO application_history(application_id,actor_id,action,from_status,to_status) VALUES (?,?,?,?,?)');
    for (const name of ['alice', 'bob']) {
      const id = Number(app.run(past, ids[name], 'APPROVED').lastInsertRowid);
      hist.run(id, ids[name], 'APPLY', null, 'PENDING');
      hist.run(id, ids.manager1, 'APPROVE', 'PENDING', 'APPROVED');
    }
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
