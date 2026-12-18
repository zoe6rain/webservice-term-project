import jwt from 'jsonwebtoken';
import { scryptSync, timingSafeEqual } from 'node:crypto';
import { AppError } from './errors.js';
import { hashPassword } from './db.js';

const issuer = 'club-event-service', audience = 'club-event-web';

export function createAuth(db, secret) {
  const publicUser = u => ({ id: u.id, username: u.username, name: u.name, role: u.role });
  const sign = user => ({
    accessToken: jwt.sign({}, secret, { algorithm: 'HS256', subject: String(user.id), issuer, audience, expiresIn: '2h' }),
    user: publicUser(user)
  });
  return {
    // 회원가입: 누구나 학생(STUDENT) 계정만 만들 수 있습니다. 운영진 계정은 예시 데이터로만 만듭니다.
    register(username, password, name) {
      if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username))
        throw new AppError(409, 'USERNAME_TAKEN', '이미 사용 중인 아이디입니다.');
      const { salt, hash } = hashPassword(password);
      try {
        const id = Number(db.prepare("INSERT INTO users(username,name,role,salt,password_hash) VALUES (?,?,'STUDENT',?,?)")
          .run(username, name, salt, hash).lastInsertRowid);
        return sign(db.prepare('SELECT * FROM users WHERE id=?').get(id));
      } catch (e) {
        if (String(e.message).includes('UNIQUE')) throw new AppError(409, 'USERNAME_TAKEN', '이미 사용 중인 아이디입니다.');
        throw e;
      }
    },
    login(username, password) {
      const user = db.prepare('SELECT * FROM users WHERE username=?').get(username);
      if (!user || !timingSafeEqual(scryptSync(password, user.salt, 64), Buffer.from(user.password_hash, 'hex')))
        throw new AppError(401, 'INVALID_CREDENTIALS', '아이디 또는 비밀번호가 올바르지 않습니다.');
      return sign(user);
    },
    middleware(req, res, next) {
      const header = req.get('Authorization') || '';
      if (!header.startsWith('Bearer ')) return next(new AppError(401, 'TOKEN_REQUIRED', '로그인이 필요합니다.'));
      try {
        const payload = jwt.verify(header.slice(7), secret, { algorithms: ['HS256'], issuer, audience });
        if (typeof payload !== 'object' || !/^\d+$/.test(payload.sub)) throw new Error();
        const user = db.prepare('SELECT * FROM users WHERE id=?').get(Number(payload.sub));
        if (!user) throw new Error();
        req.user = publicUser(user); // 역할은 요청 본문이 아니라 DB 에서 확인합니다.
        next();
      } catch (e) {
        next(new AppError(401, e.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN', '로그인이 만료되었거나 토큰이 유효하지 않습니다.'));
      }
    }
  };
}
