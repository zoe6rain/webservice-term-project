# 동아리 행사 신청·출석 서비스

곽우현 (202446609) · 웹서비스설계 Term Project (개인)

동아리 운영진이 행사를 열고, 학생이 마감 전에 신청하면 운영진이 정원 안에서 승인하고, 행사 당일에 출석을 체크하는 웹 서비스입니다. 과제 2 의 신청·승인 서비스를 이어서 확장했습니다.

- 배포 주소: http://s.jedutools.io:40081 (JCloud)
- 보고서: [docs/report.pdf](docs/report.pdf)

## 주요 기능

| 구분 | 기능 | 누가 |
|---|---|---|
| 계정 | 회원가입 (학생), 로그인, 비밀번호 scrypt 해시 저장, JWT 인증 | 누구나 |
| 행사 | 목록·상세 조회 | 누구나 |
| 행사 | 등록, 수정, 마감, 삭제 | 운영진 (수정·마감·삭제는 담당자만) |
| 신청 | 신청, 대기 중 신청 취소, 내 신청 조회 | 학생 |
| 신청 | 명단 조회, 승인, 승인 취소(사유 필수, 대기자 자동 승급), 출석 체크 | 담당 운영진 |
| 이력 | 신청별 변경 이력 (누가, 언제, 어떤 상태에서 어떤 상태로) | 본인, 담당 운영진 |

### 업무 규칙

- 신청은 행사가 OPEN 이고 신청 마감 시간 전일 때만 가능합니다. 같은 행사에는 한 번만 신청할 수 있습니다 (취소한 뒤 재신청도 안 됨).
- 승인은 정원 안에서만 됩니다. 정원은 승인(APPROVED)과 출석(ATTENDED) 인원을 합쳐서 셉니다.
- 승인 취소를 하면 같은 행사에서 가장 먼저 신청한 대기자 1명이 자동으로 승인됩니다.
- 출석 체크는 행사 시작 시간 이후에, 승인된 신청에만 할 수 있습니다. 출석한 신청은 승인 취소할 수 없습니다.
- 행사 마감을 하면 남아 있던 대기 신청이 모두 취소되고, 이후 신청·수정은 막힙니다.
- 행사 삭제는 신청 기록이 하나도 없을 때만 됩니다. 기록이 있으면 마감을 써야 합니다.
- 정원은 이미 승인된 인원보다 적게 줄일 수 없습니다.
- 상태를 바꾸는 요청은 모두 트랜잭션 안에서 처리하고, 중간에 실패하면 전부 롤백합니다.

### 신청 상태

```
(신청) → PENDING ──승인──→ APPROVED ──출석──→ ATTENDED
           │                  │
           ├─본인 취소/행사 마감→ CANCELLED
           │                  └─승인 취소──→ REVOKED (대기자 1명 자동 승급)
```

## 사용 기술

- Node.js 24 (내장 `node:sqlite` 로 SQLite 사용, 별도 DB 서버 없음)
- Express 5.3.0, jsonwebtoken 9.0.3
- 화면: HTML, CSS, JavaScript (프레임워크 없음)
- 테스트: Node 내장 `node:test`
- 배포: JCloud Ubuntu 인스턴스, systemd

## 폴더 구조

```
src/
  server.js               서버 시작, .env 읽기
  app.js                  라우터, 입력 검사, 오류 응답
  auth.js                 회원가입·로그인·토큰 검사
  db.js                   테이블 생성, 예시 데이터
  repository.js           SQL 모음
  transaction.js          트랜잭션 도우미
  application-service.js  신청·취소·승인·승인 취소·출석 규칙
  event-service.js        행사 등록·수정·마감·삭제 규칙
public/                   화면 (index.html, app.js, style.css)
tests/                    자동 테스트
scripts/                  Node 버전 확인, DB 초기화, DB 내용 보기
deploy/                   systemd 서비스 파일
docs/                     보고서
```

## 설치와 실행 (로컬)

Node.js 24.x 가 필요합니다.

```sh
git clone https://github.com/zoe6rain/webservice-term-project.git
cd webservice-term-project
node --version     # v24.x 확인
npm ci
cp .env.example .env    # Windows PowerShell: Copy-Item .env.example .env
npm start
```

브라우저에서 http://127.0.0.1:3000 을 엽니다.

## 환경 변수

`.env.example` 을 `.env` 로 복사해서 씁니다. `.env` 는 git 에 올리지 않습니다.

| 이름 | 설명 | 기본값 |
|---|---|---|
| `HOST` | 서버가 받을 주소. JCloud 에서는 `0.0.0.0` | `127.0.0.1` |
| `PORT` | 포트 | `3000` |
| `JWT_SECRET` | 토큰 서명 키 (32자 이상) | 비우면 처음 실행 때 무작위로 만들어 `data/jwt-secret.txt` 에 저장 |
| `DB_PATH` | SQLite 파일 경로 | `data/app.sqlite` |
| `SEED_PASSWORD` | 예시 계정 공통 비밀번호 | 로컬 연습용 기본값 (배포 서버는 따로 지정) |
| `SEED_DEMO` | 출석 시연용 지난 행사를 만들지 여부 | `true` |

## DB 초기화와 예시 데이터

서버를 처음 실행하면 `data/app.sqlite` 가 만들어지고 아래 데이터가 들어갑니다.

| 아이디 | 이름 | 역할 |
|---|---|---|
| alice | 민지 | 학생 |
| bob | 준호 | 학생 |
| charlie | 서연 | 학생 |
| manager1 | 운영진 A | 운영진 (1번, 3번 행사 담당) |
| manager2 | 운영진 B | 운영진 (2번 행사 담당) |

로컬에서 `.env` 의 `SEED_PASSWORD` 를 비워 두면 과제 2 와 같은 연습용 비밀번호(`Classroom123!`)가 들어갑니다. 배포 서버는 `SEED_PASSWORD` 를 따로 지정했고, 그 비밀번호는 저장소에 적지 않고 LMS 제출란에만 적었습니다.

행사는 1번 신입 설명회 (정원 2), 2번 알고리즘 스터디 (정원 1), 3번 지난주 코딩 모임 (이미 끝난 행사, alice·bob 승인 상태라서 바로 출석 체크를 해 볼 수 있음) 입니다.

처음 상태로 되돌리려면 서버를 끄고 아래를 실행한 뒤 `RESET` 을 입력합니다.

```sh
npm run db:reset
```

DB 에 실제로 저장된 행사·신청·이력을 표로 보려면 아래를 실행합니다 (읽기 전용).

```sh
npm run db:show
```

## 테스트

```sh
npm test                  # 전체 50개 (기본 4 + 과제 2 규칙 32 + Term Project 14)
npm run test:term         # Term Project 에서 추가한 14개만
npm run test:concurrency  # 서버 2개가 마지막 한 자리를 동시에 승인 (20회 반복)
```

테스트마다 임시 DB 를 새로 만들어서 쓰기 때문에 실제 `data/app.sqlite` 는 건드리지 않습니다.

| 파일 | 내용 |
|---|---|
| `tests/starter.test.js` | 실행, 로그인, 조회 권한, 위조 필드 거부 |
| `tests/assignment.test.js` | 과제 2 규칙 T01~T32 (신청·취소·승인·승인 취소·자동 승급·이력·롤백) |
| `tests/term.test.js` | P01~P14 회원가입, 행사 등록·수정·마감·삭제, 신청 마감, 출석, 롤백 |
| `tests/concurrency.test.js` | 동시 승인 |

## API 요약

| 메서드 | 경로 | 설명 |
|---|---|---|
| POST | /api/auth/signup | 회원가입 (학생) |
| POST | /api/auth/login | 로그인 |
| GET | /api/me | 내 정보 |
| GET | /api/events | 행사 목록 |
| GET | /api/events/:id | 행사 상세 |
| POST | /api/events | 행사 등록 (운영진) |
| PUT | /api/events/:id | 행사 수정 (담당 운영진) |
| POST | /api/events/:id/close | 행사 마감 (담당 운영진) |
| DELETE | /api/events/:id | 행사 삭제 (담당 운영진, 신청 없을 때) |
| POST | /api/events/:id/applications | 신청 (학생) |
| GET | /api/events/:id/applications | 신청 명단 (담당 운영진) |
| GET | /api/applications/mine | 내 신청 |
| GET | /api/applications/:id | 신청 상세 (본인, 담당 운영진) |
| GET | /api/applications/:id/history | 변경 이력 (본인, 담당 운영진) |
| POST | /api/applications/:id/cancel | 대기 신청 취소 (본인) |
| POST | /api/applications/:id/approve | 승인 (담당 운영진) |
| POST | /api/applications/:id/revoke | 승인 취소, body `{ "reason": "5~200자" }` (담당 운영진) |
| POST | /api/applications/:id/attend | 출석 체크 (담당 운영진) |

오류 응답은 `{ "code": "...", "message": "..." }` 형식이고, 검사 순서는 401 (로그인) → 400 (입력) → 404 (대상 없음) → 403 (권한) → 409 (상태·규칙 충돌) 입니다.

## 배포 (JCloud)

| 항목 | 값 |
|---|---|
| 서비스 주소 | http://s.jedutools.io:40081 |
| 서버 | JCloud students 프로젝트 인스턴스 1대 (Ubuntu 24.04, micro: vCPU 2, RAM 2GiB) |
| 포트 | 서버 안에서 3000 번으로 실행, JCloud 가 공인 포트 40081 로 연결 (인스턴스 세부 정보의 "접속 주소" 표) |
| 실행 방식 | systemd 서비스 `club-event` (재부팅해도 자동 실행) |
| 앱 위치 | /home/ubuntu/webservice-term-project |
| DB | /home/ubuntu/webservice-term-project/data/app.sqlite |

JCloud 의 접속 주소는 인스턴스마다 다르고, 인스턴스 세부 정보의 "접속 주소" 표에서 내부 포트 3000 줄을 보면 됩니다. SSH 접속 정보와 키 파일은 공개 저장소라 적지 않았습니다.

### 처음 설치

```sh
# Node.js 24 설치 (Ubuntu 기본 저장소는 18 이라서 NodeSource 사용)
curl -fSL https://deb.nodesource.com/setup_24.x -o nodesource_setup.sh
sudo -E bash nodesource_setup.sh
sudo apt-get install -y nodejs

# 코드 받기, 설치, 테스트
git clone https://github.com/zoe6rain/webservice-term-project.git
cd webservice-term-project
npm ci
npm test

# 환경 변수: HOST 를 0.0.0.0 으로, JWT_SECRET 과 SEED_PASSWORD 는 직접 정한 값으로
cp .env.example .env
nano .env
chmod 600 .env

# 서비스 등록
sudo cp deploy/club-event.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now club-event
curl -s http://127.0.0.1:3000/api/health     # {"status":"ok"}
```

### 코드 갱신

```sh
cd ~/webservice-term-project
git pull --ff-only
npm ci
npm test
sudo systemctl restart club-event
```

### 상태 확인

```sh
systemctl status club-event --no-pager
journalctl -u club-event -n 50 --no-pager
```

## 기능 확인 순서

배포 주소에서 아래 순서로 확인할 수 있습니다. 계정 비밀번호는 LMS 제출란에 적었습니다.

1. 회원가입: 오른쪽 "회원가입 (학생)" 에 새 아이디로 가입하면 바로 로그인됩니다.
2. 신청: 학생으로 "웹 개발 동아리 신입 설명회" 를 선택하고 "참가 신청" 을 누르면 "승인 대기" 가 됩니다.
3. 신청 마감 예외: 학생으로 "지난주 코딩 모임" 에 신청하면 `409 DEADLINE_PASSED` 로 거절됩니다.
4. 승인: 로그아웃 후 manager1 로 로그인, 설명회를 선택하고 "참가 승인" 을 누릅니다.
5. 출석: manager1 로 "지난주 코딩 모임" 을 선택하고 "출석 체크" 를 누르면 "출석 완료" 가 되고, 한 번 더 요청하면 409 로 거절됩니다.
6. 행사 관리: manager1 로 위쪽 "새 행사 만들기" 에서 행사를 등록하고, 수정과 마감을 해 봅니다. 마감하면 대기 중이던 신청이 취소됩니다.
7. 권한: manager2 로 로그인하면 manager1 담당 행사의 명단을 볼 수 없습니다.
8. 각 신청의 "변경 이력" 에서 누가 어떤 상태를 바꿨는지 볼 수 있습니다.
