# VOX STUDIO R1.0 RC1 (실험용 통합 후보)
R0.13 기반. 사용자 JSFX 미포함. 외부 JSFX를 직접 등록한다.
## 실행
ZIP 내부 파일 전체를 HTTPS 정적 호스팅(예: GitHub Pages)에 올린 뒤 Safari에서 주소를 열고 공유 > 홈 화면에 추가. 파일 앱의 HTML 직접 열기는 지원하지 않는다. 마이크 권한 필요.
## 변경
희소 메모리를 4096개 Float64 페이지로 변경, FFT 작업 배열 재사용, while(condition) 반복 지원, memset 연산 제한, 함수 재귀 제한, 슬라이더 범위 검사, 실시간 블록 DSP 부하 추정 표시(브라우저에서 performance 지원 시). 전체 CPU 부하가 아니다. 기존 녹음/편집/믹싱/라이브러리/자동 저장 유지.
## 테스트
node rc-test.mjs 및 기존 *test.mjs, test.mjs. 브라우저 및 실제 iPhone 검증 없음. REAPER 널 테스트 없음. 자체 EEL2 부분 구현이며 FFT 순서 및 커스텀 GUI 등 미지원. GitHub DNS 실패 및 emcc 부재로 YSFX 미통합. iOS 네이티브 앱 미구현. 5분 제한 유지. 정식 출시본이 아니다. 중요한 작업은 원본과 프로젝트를 별도 백업할 것.
