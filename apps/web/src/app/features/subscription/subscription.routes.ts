import type { Routes } from '@angular/router';

/**
 * «اشتراك المركز» and its payment pages (docs/CART-PAYMENTS-PLAN.md §C). Lazy-loaded under `subscription` in BOTH the
 * full Shell and the PaywallShell (app.routes.ts), so a locked center pays from the paywall too; under the `/admin`
 * base every path is `/admin/subscription/…` (the router is base-relative). Each page is its own lazy chunk: the card
 * form, the reference, the wallet, myFawry and the result never weigh on the app's first load.
 *  - ''                  the subscription page (invoice mode exactly as before; cart mode: «الاستمرار إلى الدفع», the
 *                        open order «لديك عملية دفع قيد الانتظار»)
 *  - checkout/:ref       «اختيار طريقة الدفع»
 *  - pay/:ref/card       «الدفع بالبطاقة البنكية» (the card form inside ECMS, PCI-hardened)
 *  - pay/:ref/reference  «الدفع في منافذ فوري»
 *  - pay/:ref/wallet     «المحفظة الإلكترونية»
 *  - pay/:ref/myfawry    «تطبيق myFawry»
 *  - result/:ref         the order's `return_url` (Fawry's 3DS comes back here through Odoo)
 */
export const SUBSCRIPTION_ROUTES: Routes = [
  { path: '', pathMatch: 'full', loadComponent: () => import('./subscription.page').then((m) => m.SubscriptionPage) },
  { path: 'checkout/:ref', loadComponent: () => import('./cart/checkout.page').then((m) => m.CartCheckoutPage) },
  { path: 'pay/:ref/card', loadComponent: () => import('./cart/pay-card.page').then((m) => m.CartPayCardPage) },
  { path: 'pay/:ref/reference', loadComponent: () => import('./cart/pay-reference.page').then((m) => m.CartPayReferencePage) },
  { path: 'pay/:ref/wallet', loadComponent: () => import('./cart/pay-wallet.page').then((m) => m.CartPayWalletPage) },
  { path: 'pay/:ref/myfawry', loadComponent: () => import('./cart/pay-myfawry.page').then((m) => m.CartPayMyfawryPage) },
  { path: 'result/:ref', loadComponent: () => import('./cart/result.page').then((m) => m.CartResultPage) },
  { path: '**', redirectTo: '' },
];
