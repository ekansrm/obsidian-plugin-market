export type InstallAction = 'install' | 'update' | 'reinstall' | 'downgrade';

export function compareVersions(left: string, right: string): number {
  const parse = (value: string): number[] => {
    const core = value.split(/[-+]/)[0] ?? '';
    return core.split('.').map((part) => {
      const parsed = Number.parseInt(part, 10);
      return Number.isFinite(parsed) ? parsed : 0;
    });
  };

  const a = parse(left);
  const b = parse(right);
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    const leftPart = a[index] ?? 0;
    const rightPart = b[index] ?? 0;
    if (leftPart !== rightPart) {
      return leftPart < rightPart ? -1 : 1;
    }
  }
  return 0;
}

export function actionFor(
  localVersion: string | null,
  remoteVersion: string,
): InstallAction {
  if (!localVersion) {
    return 'install';
  }
  const comparison = compareVersions(localVersion, remoteVersion);
  if (comparison < 0) {
    return 'update';
  }
  if (comparison > 0) {
    return 'downgrade';
  }
  return 'reinstall';
}

export function actionLabel(action: InstallAction): string {
  switch (action) {
    case 'install':
      return '新装';
    case 'update':
      return '更新';
    case 'reinstall':
      return '重装';
    case 'downgrade':
      return '降级';
  }
}
