export function allowsBenchHeaders(request: Pick<Headers, 'get' | 'has'>): boolean {
  const host = request.get('host') ?? '';
  return /^(localhost|127\.0\.0\.1)(?::\d+)?$/.test(host) &&
    !request.has('x-forwarded-for') &&
    !request.has('forwarded') &&
    (!request.has('x-forwarded-host') || request.get('x-forwarded-host') === host) &&
    (!request.has('x-forwarded-proto') || request.get('x-forwarded-proto') === 'http');
}
