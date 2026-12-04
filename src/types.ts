import type { InstallLink } from './install-link';
import type { InstallAction } from './version';

export interface PluginFileInfo {
  path: string;
  size: number;
  sha256: string | null;
}

export interface PluginDetail {
  id: string;
  name: string;
  version: string;
  minAppVersion: string;
  description: string;
  author: string;
  isDesktopOnly: boolean;
  relativePath: string;
  directoryName: string;
  status: 'ready' | 'conflict';
  origin: 'source' | 'installer';
  warnings: string[];
  fileCount: number;
  totalSize: number;
  installable: boolean;
  installPath: string;
  files: PluginFileInfo[];
}

export interface InstallRecord {
  version: string;
  files: string[];
}

export interface PluginData {
  installs: Record<string, InstallRecord>;
}

export interface PreparedInstall {
  link: InstallLink;
  detail: PluginDetail;
  localVersion: string | null;
  action: InstallAction;
}

export type ProgressReporter = (message: string) => void;
