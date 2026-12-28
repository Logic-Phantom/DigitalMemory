export interface View {
  el: HTMLElement;
  title: string;
  /** 상세에서 앞뒤로 넘길 순서. 화면에 다 그리지 않는 목록이 직접 알려 준다 */
  order?: () => string[];
  /** 문서에 붙은 뒤에 부른다 */
  mounted?: () => void;
  destroy?: () => void;
}
