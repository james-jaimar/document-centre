/**
 * The customer's account pages (orders, bookshelf, quotes, company, account) use the calm,
 * centred e-commerce frame. Shop, builders, cart, checkout and Build a Pack keep their own layouts.
 */
const ACCOUNT_PAGE =
  /\/(?:orders(?:\/[0-9a-f]{8}-[0-9a-f-]{27})?|bookshelf|quotes(?:\/[^/]+)?|account(?:\/(?:company|approvals(?:\/[^/]+)?))?)\/?$/i;

export function isAccountPage(pathname: string): boolean {
  return ACCOUNT_PAGE.test(pathname);
}
