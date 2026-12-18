/* 공개 설정 (비밀키 금지)
 * - 게임을 서버(Render 등)와 같은 주소로 열면 이 파일을 건드릴 필요 없습니다(자동 접속).
 * - Netlify 등 다른 곳에 올렸다면 아래에 본인 서버 주소를 넣으세요. 여러 개면 websocketUrls 에 나열(순서대로 시도).
 */
window.JOJEONG_ONLINE_CONFIG = {
  websocketUrl: "",            // 예: "wss://jojeong-online.onrender.com/ws"
  websocketUrls: []
};
