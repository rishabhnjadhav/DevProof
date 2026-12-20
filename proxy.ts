import { NextRequest, NextResponse } from "next/server";

/**
 * Per-request Content-Security-Policy.
 *
 * Nonces require dynamic rendering, so the nonce policy is applied only to the
 * dynamic shared-report route `/r/[id]`. Statically rendered pages keep the
 * inline-script allowance that Next's prerendered bootstrap needs. The theme
 * bootstrap is an external same-origin script either way.
 *
 * `style-src` keeps 'unsafe-inline' because React writes inline style
 * attributes (for example progress widths); scripts are the meaningful gain.
 */
function contentSecurityPolicy(nonce?: string): string {
  // 'wasm-unsafe-eval' is required by Chromium to instantiate the optional
  // Rust/WASM analysis module; it does not permit JavaScript eval.
  const scriptSource = nonce
    ? `script-src 'self' 'nonce-${nonce}'`
    : "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'";
  return [
    "default-src 'self'",
    scriptSource,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "frame-src 'none'",
  ].join("; ");
}

export function proxy(request: NextRequest): NextResponse {
  const isSharedReport = request.nextUrl.pathname.startsWith("/r/");
  const nonce = isSharedReport
    ? Buffer.from(crypto.randomUUID()).toString("base64")
    : undefined;
  const policy = contentSecurityPolicy(nonce);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", policy);
  if (nonce) requestHeaders.set("x-nonce", nonce);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", policy);
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|theme.js).*)"],
};
