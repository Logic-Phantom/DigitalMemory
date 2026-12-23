// Worker 진입점. Workers 런타임은 진입 파일에서 핸들러가 아닌 값(문자열 등)을 내보내면 시작하지 못하므로
// 테스트에서 쓰는 이름들은 app.ts 에 둔다.
export { default } from './app';
