import { customerSession } from './customer-session.js';

// The production storefront can ship before either backend is available.
export const topupEnabled = import.meta.env?.DEV === true || import.meta.env?.VITE_CHEAPBUDDY_TOPUP_ENABLED === 'true';
const ssoEnabled = import.meta.env?.VITE_CHEAPBUDDY_CONSOLE_SSO_ENABLED === 'true'
  || (import.meta.env?.DEV && import.meta.env.VITE_CHEAPBUDDY_SSO_LOCAL === '1');
export const mainCustomer = ssoEnabled ? customerSession('main') : null;
export const customerDashboard = mainCustomer?.sites ? mainCustomer.sites.console + '/dashboard' : null;
