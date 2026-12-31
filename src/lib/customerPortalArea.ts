/**
 * The customer's account pages (orders, bookshelf, quotes, company, account) use the calm,
 * centred e-commerce frame, also used by cart and checkout. Shop, builders and Build a Pack keep their own layouts.
 */
const ACCOUNT_PAGE =
  /\/(?:cart|checkout|orders(?:\/[0-9a-f]{8}-[0-9a-f-]{27})?|bookshelf|quotes(?:\/[^/]+)?|account(?:\/(?:company|approvals(?:\/[^/]+)?))?)\/?$/i;

export function isAccountPage(pathname: string): boolean {
  return ACCOUNT_PAGE.test(pathname);
}
