// 效果库条目的中文显示名与一句话说明，以及分类名、参数名（键是代码里的英文 id，不变）。
// 库里列出的每个转场 / 特效 / 文字动画 / 标题组件都要有一条（test/i18n.test.ts 检查）。
export const fxZhCN = {
  category: {} as Record<string, string>,
  param: {} as Record<string, string>,
  value: {} as Record<string, string>,
  transition: {} as Record<string, [string, string]>,
  effect: {} as Record<string, [string, string]>,
  textAnimation: {} as Record<string, [string, string]>,
  textPreset: {} as Record<string, [string, string]>,
  title: {} as Record<string, [string, string]>,
};
