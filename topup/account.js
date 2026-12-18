// The demo has one public fixture. No action accepts a credential or pasted text.
export const exampleAccount = 'demo@example.com';
export const exampleSession = JSON.stringify({
  demo: true,
  email: exampleAccount,
  purpose: '仅供模拟验证',
  name: '示例用户',
}, null, 2);

const transitions = {
  empty: ['copy', 'copied'],
  copied: ['paste', 'filled'],
  filled: ['verify', 'checking'],
  checking: ['pass', 'passed'],
  passed: ['review', 'ready'],
  ready: ['confirm', 'confirmed'],
};

export function accountReducer(stage, action) {
  if (action === 'clear') return 'empty';
  const next = transitions[stage];
  return next && next[0] === action ? next[1] : stage;
}
