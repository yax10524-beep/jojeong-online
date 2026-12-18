# 조정위원회 온라인 대전

- `site/`   : 게임 (Netlify 배포) — index.html, online-config.js
- `server/` : 온라인 대전 WebSocket 서버 (Render 등에 배포)

## 가장 쉬운 방법
Render 에 서버만 배포하면 서버가 게임(`site/`)도 함께 제공합니다. 두 사람 모두 `https://xxxx.onrender.com/` 으로 접속하면 설정 없이 온라인 대전이 됩니다.

## SnapDeploy 로 배포 (카드 인증 없음)
1. 이 폴더 전체를 GitHub 저장소에 올립니다(루트에 `Dockerfile`, `server/`, `site/`가 있어야 함).
2. SnapDeploy 가입 → 새 컨테이너/앱 생성 → GitHub 저장소 연결, Dockerfile 로 빌드.
3. 포트는 `8080` (Dockerfile 기본값). 플랫폼이 PORT 를 따로 주면 자동으로 따릅니다.
4. 배포 후 `https://발급주소/healthz` 에서 `jojeong online server OK` 확인.
5. 두 사람 모두 `https://발급주소/` 로 접속하면 설정 없이 온라인 대전이 됩니다.

## 접속 환경 (NAT / UDP 차단)
- 기본 경로는 WSS(443, TCP) 서버 중계라서 NAT·UDP 차단·사내망·모바일 망에서도 연결됩니다.
- 가능하면 WebRTC P2P 로 자동 업그레이드하고, 실패하면 중계를 유지합니다.
- 서버는 초기 접속 실패 시 최대 12회 자동 재시도(무료 서버 깨우기 포함)합니다.
- 선택: TURN 이 있으면 `ICE_SERVERS_JSON` 환경변수에 넣으면 P2P 성공률이 올라갑니다.

## 1) 서버 배포 (Render)
Render → New → Blueprint → 이 저장소 선택 (render.yaml 자동 인식).
배포 후 `https://xxxx.onrender.com/healthz` 에서 "jojeong online server OK" 확인.

## 2) (Netlify 등 별도 호스팅일 때만) 주소 입력
`site/online-config.js` 의 websocketUrl 을 수정:
    wss://xxxx.onrender.com/ws
(wss:// 로 시작, 끝에 /ws)

## 3) 게임 배포 (Netlify)
저장소 연결 시 netlify.toml 이 publish = "site" 로 설정되어 있어 자동 적용됩니다.

## 참고
- Render 무료 플랜은 15분 무접속 시 잠듭니다. 대전 전에 서버 주소를 한 번 열어 깨우세요.
- 선택 환경변수: ALLOWED_ORIGINS=https://내사이트.netlify.app
- 서버 로컬 테스트: `cd server && npm install && npm test`
