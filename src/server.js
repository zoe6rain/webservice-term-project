import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { createApp } from './app.js';

// .env 파일이 있으면 읽어서 환경변수로 씁니다 (Node 24 기본 기능, 이미 있는 환경변수가 우선).
const envPath = fileURLToPath(new URL('../.env', import.meta.url));
if (existsSync(envPath)) process.loadEnvFile(envPath);

const dataDir = fileURLToPath(new URL('../data/', import.meta.url)); mkdirSync(dataDir, { recursive: true });
const keyPath = fileURLToPath(new URL('../data/jwt-secret.txt', import.meta.url));
let secret = process.env.JWT_SECRET;
if (!secret) {
  // JWT_SECRET 이 없으면 처음 한 번 무작위 키를 만들어 data/ 에 저장합니다 (data/ 는 git 에 올리지 않음).
  try { secret = readFileSync(keyPath, 'utf8').trim(); }
  catch (e) { if (e.code !== 'ENOENT') throw e; secret = randomBytes(48).toString('hex'); writeFileSync(keyPath, secret, { mode: 0o600, flag: 'wx' }); }
}
if (secret.length < 32) throw new Error('JWT_SECRET은 32자 이상이어야 합니다.');
const port = Number(process.env.PORT || 3000); if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT는 1~65535 정수여야 합니다.');
const host = process.env.HOST || '127.0.0.1';
const db = openDb(process.env.DB_PATH || undefined, { demo: process.env.SEED_DEMO !== 'false' });
const app = createApp({ db, secret });
const server = app.listen(port, host, () => console.log(`동아리 행사 신청·출석 서비스 시작: http://${host}:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => { db.close(); process.exit(0); }));
