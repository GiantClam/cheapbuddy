import { customerSession } from './customer-session.js';

export const mainCustomer = customerSession('main');
export const customerDashboard = mainCustomer.sites ? mainCustomer.sites.console + '/dashboard' : null;
