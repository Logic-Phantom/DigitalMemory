export interface View {
  el: HTMLElement;
  title: string;
  /** 문서에 붙은 뒤에 부른다 */
  mounted?: () => void;
  destroy?: () => void;
}
