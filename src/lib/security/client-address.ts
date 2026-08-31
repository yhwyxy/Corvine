export function resolveClientAddress(
  request: Request,
  directAddress?: string,
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  if (env.CORVINE_TRUST_PROXY !== 'true') {
    return directAddress;
  }

  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-real-ip') ||
    directAddress
  );
}
