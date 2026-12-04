export function staleFiles(
  previous: readonly string[] | undefined,
  next: readonly string[],
): string[] {
  if (!previous) {
    return [];
  }

  const nextSet = new Set(next);
  return previous.filter((path) => {
    if (nextSet.has(path)) {
      return false;
    }
    if (path === 'data.json') {
      return false;
    }
    if (path.startsWith('/') || path.split('/').includes('..')) {
      return false;
    }
    return true;
  });
}
