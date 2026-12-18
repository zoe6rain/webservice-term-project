// 과제 2 에서 만든 트랜잭션 도우미를 행사 서비스에서도 쓰려고 별도 파일로 옮겼습니다.
// BEGIN IMMEDIATE 로 쓰기 잠금을 먼저 잡고, 검사(SELECT)와 변경(UPDATE/INSERT)을 한 묶음으로 처리합니다.
// 중간에 오류가 나면(규칙 위반으로 던진 오류 포함) ROLLBACK 해서 요청 전 데이터로 되돌립니다.
export function inTransaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) { /* 이미 끝난 트랜잭션이면 무시 */ }
    throw err;
  }
}

// 테스트에서 시간을 바꿔 볼 수 있도록 현재 시각을 함수로 받습니다.
export const systemClock = () => new Date();
