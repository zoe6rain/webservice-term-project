// SQL 을 모아 둔 파일입니다. 여기 함수들은 권한·업무 규칙을 검사하지 않고, 서비스에서 판단한 뒤 사용합니다.
export function createRepository(db) {
  const selection = `SELECT a.id,a.event_id AS eventId,a.user_id AS userId,a.status,
    a.created_at AS createdAt,a.updated_at AS updatedAt,u.name AS applicantName,e.title AS eventTitle
    FROM applications a JOIN users u ON u.id=a.user_id JOIN events e ON e.id=a.event_id`;
  const eventSelection = `SELECT e.id,e.title,e.description,e.capacity,e.manager_id AS managerId,m.name AS managerName,
    e.apply_deadline AS applyDeadline,e.event_at AS eventAt,e.status,e.created_at AS createdAt,e.updated_at AS updatedAt,
    (SELECT COUNT(*) FROM applications a WHERE a.event_id=e.id AND a.status IN ('APPROVED','ATTENDED')) AS approvedCount,
    (SELECT COUNT(*) FROM applications a WHERE a.event_id=e.id AND a.status='PENDING') AS pendingCount
    FROM events e JOIN users m ON m.id=e.manager_id`;
  return {
    db,
    // ---- 행사
    event(id) { return db.prepare(eventSelection + ' WHERE e.id=?').get(id); },
    events() { return db.prepare(eventSelection + " ORDER BY (e.status='CLOSED'), e.event_at, e.id").all(); },
    insertEvent({ title, description, capacity, managerId, applyDeadline, eventAt }) {
      const r = db.prepare('INSERT INTO events(title,description,capacity,manager_id,apply_deadline,event_at) VALUES (?,?,?,?,?,?)')
        .run(title, description, capacity, managerId, applyDeadline, eventAt);
      return this.event(Number(r.lastInsertRowid));
    },
    updateEvent(id, { title, description, capacity, applyDeadline, eventAt }) {
      db.prepare(`UPDATE events SET title=?,description=?,capacity=?,apply_deadline=?,event_at=?,
        updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?`).run(title, description, capacity, applyDeadline, eventAt, id);
      return this.event(id);
    },
    closeEvent(id) {
      db.prepare("UPDATE events SET status='CLOSED',updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").run(id);
      return this.event(id);
    },
    deleteEvent(id) { db.prepare('DELETE FROM events WHERE id=?').run(id); },
    applicationCount(eventId) { return db.prepare('SELECT COUNT(*) AS n FROM applications WHERE event_id=?').get(eventId).n; },
    // ---- 신청
    application(id) { return db.prepare(selection + ' WHERE a.id=?').get(id); },
    existing(eventId, userId) { return db.prepare(selection + ' WHERE a.event_id=? AND a.user_id=?').get(eventId, userId); },
    mine(userId) { return db.prepare(selection + ' WHERE a.user_id=? ORDER BY a.id DESC').all(userId); },
    forEvent(eventId) { return db.prepare(selection + ' WHERE a.event_id=? ORDER BY a.id').all(eventId); },
    pendingIds(eventId) { return db.prepare("SELECT id FROM applications WHERE event_id=? AND status='PENDING' ORDER BY id").all(eventId).map(r => r.id); },
    // 자동 승급 대상: 같은 행사 PENDING 중 created_at ASC, id ASC 첫 1건
    nextPending(eventId) { return db.prepare("SELECT id FROM applications WHERE event_id=? AND status='PENDING' ORDER BY created_at ASC, id ASC LIMIT 1").get(eventId); },
    // 정원에는 승인(APPROVED)과 출석(ATTENDED)을 함께 셉니다.
    approvedCount(eventId) { return db.prepare("SELECT COUNT(*) AS n FROM applications WHERE event_id=? AND status IN ('APPROVED','ATTENDED')").get(eventId).n; },
    insert(eventId, userId) {
      const r = db.prepare("INSERT INTO applications(event_id,user_id,status) VALUES (?,?,'PENDING')").run(eventId, userId);
      return this.application(Number(r.lastInsertRowid));
    },
    setStatus(id, status) {
      db.prepare("UPDATE applications SET status=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=?").run(status, id);
      return this.application(id);
    },
    // ---- 이력
    history(id) {
      return db.prepare(`SELECT h.id,h.application_id AS applicationId,h.actor_id AS actorId,u.name AS actorName,
        h.action,h.from_status AS fromStatus,h.to_status AS toStatus,h.reason,h.cause_history_id AS causeHistoryId,
        h.created_at AS createdAt FROM application_history h JOIN users u ON u.id=h.actor_id WHERE h.application_id=? ORDER BY h.id`).all(id);
    },
    addHistory({ applicationId, actorId, action, fromStatus = null, toStatus, reason = null, causeHistoryId = null }) {
      const r = db.prepare(`INSERT INTO application_history(application_id,actor_id,action,from_status,to_status,reason,cause_history_id)
        VALUES (?,?,?,?,?,?,?)`).run(applicationId, actorId, action, fromStatus, toStatus, reason, causeHistoryId);
      return Number(r.lastInsertRowid);
    }
  };
}
