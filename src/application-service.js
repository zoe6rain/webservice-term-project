import { conflict, missing, forbidden, invalidState } from './errors.js';
import { inTransaction, systemClock } from './transaction.js';

// 신청 상태 흐름
//   (신청) → PENDING ─승인→ APPROVED ─출석→ ATTENDED
//            PENDING ─본인 취소/행사 마감→ CANCELLED
//            APPROVED ─운영진 승인 취소→ REVOKED (대기자 1명 자동 승급)
// 검사 순서는 401 → 400 → 404 → 403 → 409 입니다. 401·400 은 app.js 에서 먼저 처리합니다.

const alreadyApplied = () => conflict('ALREADY_APPLIED', '이미 신청한 행사입니다.');
const capacityFull = () => conflict('CAPACITY_FULL', '정원이 가득 차서 승인할 수 없습니다.');
const eventClosed = () => conflict('EVENT_CLOSED', '마감된 행사입니다.');
const deadlinePassed = () => conflict('DEADLINE_PASSED', '신청 마감 시간이 지났습니다.');
const notStarted = () => conflict('EVENT_NOT_STARTED', '행사 시작 전에는 출석 처리를 할 수 없습니다.');

export function createApplicationService(repo, { now = systemClock } = {}) {
  const db = repo.db;
  const tx = work => inTransaction(db, work);

  // 신청을 찾고, 그 행사의 담당 운영진인지 확인 (approve, revoke, attend 공통)
  function findForManager(actor, applicationId) {
    const app = repo.application(applicationId);
    if (!app) throw missing('신청');
    const event = repo.event(app.eventId);
    if (actor.role !== 'MANAGER' || event.managerId !== actor.id) throw forbidden();
    return { app, event };
  }

  return {
    apply(actor, eventId) {
      return tx(() => {
        const event = repo.event(eventId);
        if (!event) throw missing('행사');
        if (actor.role !== 'STUDENT') throw forbidden();
        if (event.status !== 'OPEN') throw eventClosed();                        // [추가] 마감된 행사
        if (now() > new Date(event.applyDeadline)) throw deadlinePassed();       // [추가] 신청 마감 시간
        if (repo.existing(eventId, actor.id)) throw alreadyApplied();            // CANCELLED·REVOKED 포함 1회만
        const created = repo.insert(eventId, actor.id);
        repo.addHistory({ applicationId: created.id, actorId: actor.id, action: 'APPLY', toStatus: 'PENDING' });
        return created;
      });
    },
    cancel(actor, applicationId) {
      return tx(() => {
        const app = repo.application(applicationId);
        if (!app) throw missing('신청');
        if (actor.role !== 'STUDENT' || app.userId !== actor.id) throw forbidden();
        if (app.status !== 'PENDING') throw invalidState();
        const updated = repo.setStatus(app.id, 'CANCELLED');
        repo.addHistory({ applicationId: app.id, actorId: actor.id, action: 'CANCEL', fromStatus: 'PENDING', toStatus: 'CANCELLED' });
        return updated;
      });
    },
    approve(actor, applicationId) {
      return tx(() => {
        const { app, event } = findForManager(actor, applicationId);
        if (app.status !== 'PENDING') throw invalidState();
        if (event.status !== 'OPEN') throw eventClosed();
        if (repo.approvedCount(event.id) >= event.capacity) throw capacityFull();
        const updated = repo.setStatus(app.id, 'APPROVED');
        repo.addHistory({ applicationId: app.id, actorId: actor.id, action: 'APPROVE', fromStatus: 'PENDING', toStatus: 'APPROVED' });
        return updated;
      });
    },
    revoke(actor, applicationId, reason) {
      // 신청 2건 + 이력 2건을 한 트랜잭션으로 묶어서 하나라도 실패하면 전부 롤백합니다.
      return tx(() => {
        const { app } = findForManager(actor, applicationId);
        if (app.status !== 'APPROVED') throw invalidState();   // 출석(ATTENDED)한 신청은 취소 불가
        const revoked = repo.setStatus(app.id, 'REVOKED');
        const revokeHistoryId = repo.addHistory({ applicationId: app.id, actorId: actor.id,
          action: 'REVOKE', fromStatus: 'APPROVED', toStatus: 'REVOKED', reason });
        const next = repo.nextPending(app.eventId);
        let promoted = null;
        if (next) {
          promoted = repo.setStatus(next.id, 'APPROVED');
          repo.addHistory({ applicationId: next.id, actorId: actor.id, action: 'AUTO_APPROVE',
            fromStatus: 'PENDING', toStatus: 'APPROVED', causeHistoryId: revokeHistoryId });
        }
        return { revoked, promoted };
      });
    },
    // [추가] 출석 처리: 담당 운영진만, 행사 시작 이후, APPROVED 인 신청만 ATTENDED 로 바꿉니다.
    attend(actor, applicationId) {
      return tx(() => {
        const { app, event } = findForManager(actor, applicationId);
        if (app.status !== 'APPROVED') throw invalidState('승인된 신청만 출석 처리할 수 있습니다. (중복 출석 포함)');
        if (now() < new Date(event.eventAt)) throw notStarted();
        const updated = repo.setStatus(app.id, 'ATTENDED');
        repo.addHistory({ applicationId: app.id, actorId: actor.id, action: 'ATTEND', fromStatus: 'APPROVED', toStatus: 'ATTENDED' });
        return updated;
      });
    }
  };
}
