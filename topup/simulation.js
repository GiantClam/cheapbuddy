import { pricedPlan } from './plans.js';

export const demoPayment = Object.freeze({ id: 'alipay', name: '支付宝' });

export function reviewErrors(plan, { accepted, method = demoPayment.id, verified }) {
  if (!pricedPlan(plan?.id)) return { plan: '请选择有演示价的套餐' };
  const errors = {};
  if (method !== demoPayment.id) errors.method = '仅支持模拟支付宝付款';
  if (verified !== true) errors.verified = '请先验证账号信息并在弹窗中确认此账号';
  if (accepted !== true) errors.accepted = '请先阅读并确认购买须知';
  return errors;
}

// Only the final purchase action on the checkout page can create a demo order.
export function prepareOrder(plan, input, createdAt = Date.now()) {
  const errors = reviewErrors(plan, input);
  if (Object.keys(errors).length) return { errors };

  const suffix = crypto.getRandomValues(new Uint32Array(1))[0].toString(16).padStart(8, '0');
  return { order: { id: 'DEMO-' + suffix.toUpperCase(), planId: plan.id, method: demoPayment.id, createdAt } };
}

export const paymentWindow = 2 * 60 * 60 * 1000;
export const detailsDelay = 5000;
export const processingDuration = 8000;

export function timeLeft(order, now) {
  const elapsed = Math.max(0, now - order.createdAt);
  const seconds = Math.ceil(Math.max(0, paymentWindow - elapsed) / 1000);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}

export const initialState = { stage: 'review', order: null };

export function deadlineFor(state) {
  if (state.stage === 'pay' || state.stage === 'failure') return state.order.createdAt + paymentWindow;
  if (state.stage === 'success') return state.order.paidAt + detailsDelay;
  if (state.stage === 'processing') return state.startedAt + processingDuration;
  return null;
}

// Sample the clock in the event handler, keeping this reducer deterministic.
// The deadline also guards clicks that arrive before a delayed timer fires.
export function paymentReducer(state, action) {
  const deadline = deadlineFor(state);
  if (deadline !== null) {
    if (!Number.isFinite(action.now)) return state;
    // Manual and automatic entry share one transition. A late wake still shows
    // the entire processing phase, measured from the first actual entry.
    if (state.stage === 'success' && (action.type === 'details' || action.now >= deadline)) {
      return { stage: 'processing', order: state.order, startedAt: action.now, now: action.now };
    }
    if (action.now >= deadline) {
      return { stage: state.stage === 'processing' ? 'complete' : 'expired', order: state.order };
    }
    if (action.type === 'tick') return { ...state, now: action.now };
  }

  switch (state.stage) {
    case 'review':
      if (action.type === 'submit' && action.order?.method === demoPayment.id) {
        return { stage: 'pay', order: action.order, now: action.order.createdAt };
      }
      break;
    case 'pay':
      if (action.type === 'success') {
        return { stage: 'success', order: { ...state.order, paidAt: action.now }, now: action.now };
      }
      if (['failure', 'cancel'].includes(action.type)) {
        return { stage: action.type, order: state.order, now: action.now };
      }
      break;
    case 'failure':
      if (action.type === 'retry') return { ...state, stage: 'pay', now: action.now };
      if (action.type === 'cancel') return { ...state, stage: 'cancel' };
      break;
    case 'expired':
    case 'cancel':
      if (action.type === 'restart') return initialState;
      break;
  }
  return state;
}
