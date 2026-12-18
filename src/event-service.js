import { badInput, conflict, missing, forbidden, invalidState } from './errors.js';
import { inTransaction, systemClock } from './transaction.js';

// [추가] 행사 등록·수정·마감·삭제. 운영진(MANAGER)만 쓸 수 있고, 수정·마감·삭제는 그 행사 담당자만 가능합니다.
// 행사 상태: OPEN ─마감→ CLOSED (되돌릴 수 없음)

export function createEventService(repo, { now = systemClock } = {}) {
  const db = repo.db;
  const tx = work => inTransaction(db, work);

  function findOwned(actor, eventId) {
    const event = repo.event(eventId);
    if (!event) throw missing('행사');
    if (actor.role !== 'MANAGER' || event.managerId !== actor.id) throw forbidden();
    return event;
  }

  return {
    create(actor, input) {
      if (actor.role !== 'MANAGER') throw forbidden();
      if (new Date(input.applyDeadline) <= now())
        throw badInput('신청 마감 시간은 현재보다 뒤여야 합니다.');
      return tx(() => repo.insertEvent({ ...input, managerId: actor.id }));
    },
    update(actor, eventId, input) {
      return tx(() => {
        const event = findOwned(actor, eventId);
        if (event.status !== 'OPEN') throw invalidState('마감된 행사는 수정할 수 없습니다.');
        // 이미 승인한 인원보다 정원을 줄이면 정원 규칙이 깨지므로 거부합니다.
        if (input.capacity < event.approvedCount)
          throw conflict('CAPACITY_BELOW_APPROVED', `이미 승인된 인원(${event.approvedCount}명)보다 정원을 줄일 수 없습니다.`);
        return repo.updateEvent(event.id, input);
      });
    },
    // 마감: 행사를 CLOSED 로 바꾸고, 남아 있는 PENDING 신청을 모두 CANCELLED 로 정리합니다(이력 EVENT_CLOSE).
    // 행사 1건 + 신청 N건 + 이력 N건을 한 트랜잭션으로 처리합니다.
    close(actor, eventId) {
      return tx(() => {
        const event = findOwned(actor, eventId);
        if (event.status !== 'OPEN') throw invalidState('이미 마감된 행사입니다.');
        const pending = repo.pendingIds(event.id);
        for (const id of pending) {
          repo.setStatus(id, 'CANCELLED');
          repo.addHistory({ applicationId: id, actorId: actor.id, action: 'EVENT_CLOSE',
            fromStatus: 'PENDING', toStatus: 'CANCELLED', reason: '행사 마감' });
        }
        return { event: repo.closeEvent(event.id), cancelledCount: pending.length };
      });
    },
    // 삭제: 신청이 한 건도 없을 때만 허용합니다. 신청 기록이 있으면 이력을 지키기 위해 마감을 쓰도록 합니다.
    remove(actor, eventId) {
      return tx(() => {
        const event = findOwned(actor, eventId);
        if (repo.applicationCount(event.id) > 0)
          throw conflict('EVENT_HAS_APPLICATIONS', '신청 기록이 있는 행사는 삭제할 수 없습니다. 마감을 사용하세요.');
        repo.deleteEvent(event.id);
        return { deleted: event.id };
      });
    }
  };
}
