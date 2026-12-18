// DB 에 실제로 저장된 내용을 확인하는 스크립트 (읽기 전용). 시연 때 처리 전후 비교용으로 사용합니다.
// 사용: npm run db:show
import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defaultDbPath } from '../src/db.js';

const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);
const dbPath = process.env.DB_PATH || defaultDbPath;
if (!existsSync(dbPath)) { console.log('DB 파일이 아직 없습니다. 서버를 한 번 실행하세요.'); process.exit(0); }
const db = new DatabaseSync(dbPath, { readOnly: true });

console.log('\n[events] 행사');
console.table(db.prepare(`SELECT id, title, status, capacity, apply_deadline AS deadline, event_at FROM events ORDER BY id`).all());
console.log('\n[applications] 신청');
console.table(db.prepare(`SELECT a.id, a.event_id AS event, u.username AS user, a.status, a.updated_at
  FROM applications a JOIN users u ON u.id = a.user_id ORDER BY a.id`).all());
console.log('\n[application_history] 최근 이력 10건');
console.table(db.prepare(`SELECT h.id, h.application_id AS app, u.username AS actor, h.action, h.from_status AS "from", h.to_status AS "to", h.created_at
  FROM application_history h JOIN users u ON u.id = h.actor_id ORDER BY h.id DESC LIMIT 10`).all().reverse());
db.close();
