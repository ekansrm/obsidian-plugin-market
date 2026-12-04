import { Notice, normalizePath, requestUrl } from 'obsidian';
import type { App, DataAdapter, Plugin } from 'obsidian';
import { staleFiles } from './install-record';
import type { InstallLink } from './install-link';
import { sha256Hex } from './sha256';
import type {
  InstallRecord,
  PluginData,
  PluginDetail,
  PluginFileInfo,
  PreparedInstall,
  ProgressReporter,
} from './types';
import { actionFor, compareVersions } from './version';

interface PluginsApi {
  loadManifests?: () => Promise<void>;
  enablePlugin?: (id: string) => Promise<void>;
  disablePlugin?: (id: string) => Promise<void>;
  enablePluginAndSave?: (id: string) => Promise<void>;
  disablePluginAndSave?: (id: string) => Promise<void>;
  enabledPlugins?: Set<string>;
  plugins?: Record<string, unknown>;
}

const BACKUP_KEEP = 3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringField(
  record: Record<string, unknown>,
  key: string,
): string {
  const value = record[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`服务端返回的 ${key} 不合法`);
  }
  return value;
}

function numberField(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`服务端返回的 ${key} 不合法`);
  }
  return value;
}

function parseFile(raw: unknown): PluginFileInfo {
  if (!isRecord(raw)) {
    throw new Error('服务端返回的文件信息不合法');
  }
  const sha256 = raw.sha256;
  return {
    path: stringField(raw, 'path'),
    size: numberField(raw, 'size'),
    sha256: typeof sha256 === 'string' ? sha256 : null,
  };
}

function parseDetail(raw: unknown): PluginDetail {
  if (!isRecord(raw)) {
    throw new Error('服务端返回的插件信息不合法');
  }
  if (!Array.isArray(raw.files)) {
    throw new Error('服务端返回的文件清单不合法');
  }
  const status = raw.status;
  const origin = raw.origin;
  if (status !== 'ready' && status !== 'conflict') {
    throw new Error('服务端返回的插件状态不合法');
  }
  if (origin !== 'source' && origin !== 'installer') {
    throw new Error('服务端返回的插件来源不合法');
  }
  if (!Array.isArray(raw.warnings)) {
    throw new Error('服务端返回的警告信息不合法');
  }

  return {
    id: stringField(raw, 'id'),
    name: stringField(raw, 'name'),
    version: stringField(raw, 'version'),
    minAppVersion: stringField(raw, 'minAppVersion'),
    description: stringField(raw, 'description'),
    author: stringField(raw, 'author'),
    isDesktopOnly: raw.isDesktopOnly === true,
    relativePath: stringField(raw, 'relativePath'),
    directoryName: stringField(raw, 'directoryName'),
    status,
    origin,
    warnings: raw.warnings.filter(
      (warning): warning is string => typeof warning === 'string',
    ),
    fileCount: numberField(raw, 'fileCount'),
    totalSize: numberField(raw, 'totalSize'),
    installable: raw.installable === true,
    installPath: stringField(raw, 'installPath'),
    files: raw.files.map(parseFile),
  };
}

function parsePluginData(raw: unknown): PluginData {
  if (!isRecord(raw) || !isRecord(raw.installs)) {
    return { installs: {} };
  }

  const installs: Record<string, InstallRecord> = {};
  for (const [id, value] of Object.entries(raw.installs)) {
    if (!isRecord(value)) {
      continue;
    }
    const version = value.version;
    const files = value.files;
    if (typeof version !== 'string' || !Array.isArray(files)) {
      continue;
    }
    installs[id] = {
      version,
      files: files.filter((file): file is string => typeof file === 'string'),
    };
  }
  return { installs };
}

function basename(path: string): string {
  const parts = path.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class InstallService {
  private data: PluginData = { installs: {} };

  constructor(
    private readonly app: App,
    private readonly plugin: Plugin,
  ) {}

  private get adapter(): DataAdapter {
    return this.app.vault.adapter;
  }

  async load(): Promise<void> {
    try {
      this.data = parsePluginData(await this.plugin.loadData());
    } catch {
      this.data = { installs: {} };
    }
  }

  isSelf(id: string): boolean {
    return id === this.plugin.manifest.id;
  }

  async prepare(link: InstallLink): Promise<PreparedInstall> {
    let detail: PluginDetail;
    try {
      detail = await this.fetchDetail(link);
    } catch (error) {
      throw new Error(
        `无法访问 ${link.baseUrl}：${messageOf(error)}。请确认手机与服务器在同一网络，或在市场页切换路线后重新扫码。`,
      );
    }
    if (detail.id !== link.pluginId) {
      throw new Error('服务端返回的插件 id 与安装链接不一致');
    }
    if (!detail.installable || detail.status !== 'ready') {
      throw new Error('该插件存在重复 id，暂不可安装');
    }
    if (this.isSelf(detail.id)) {
      throw new Error(
        '安装器不能通过市场更新自身。请使用 Obsidian 的社区插件更新，或手动安装新版本。',
      );
    }

    const appVersion = (this.app as unknown as { appVersion?: unknown }).appVersion;
    if (
      typeof appVersion === 'string' &&
      compareVersions(appVersion, detail.minAppVersion) < 0
    ) {
      throw new Error(
        `需要 Obsidian ${detail.minAppVersion} 或更高版本，当前为 ${appVersion}`,
      );
    }

    const localVersion = await this.readLocalVersion(detail.id);
    return {
      link,
      detail,
      localVersion,
      action: actionFor(localVersion, detail.version),
    };
  }

  async install(
    prepared: PreparedInstall,
    report: ProgressReporter,
  ): Promise<void> {
    const { detail } = prepared;
    const id = detail.id;
    const pluginDir = normalizePath(`${this.pluginsDir()}/${id}`);
    const existed = await this.adapter.exists(pluginDir);
    const previousRecord = this.data.installs[id];

    report(existed ? '备份当前插件…' : '准备安装…');
    const backupDir = existed ? await this.backup(id, pluginDir) : null;

    report('准备安装…');
    const wasEnabled = await this.disableIfEnabled(id);

    try {
      report('下载发布文件…');
      const payloads: Array<{ path: string; data: ArrayBuffer }> = [];
      for (const file of detail.files) {
        const data = await this.fetchFile(prepared.link, file);
        payloads.push({ path: file.path, data });
      }

      report('写入 Vault 插件目录…');
      await this.ensureDir(pluginDir);
      for (const payload of payloads) {
        await this.writeAtomic(pluginDir, payload.path, payload.data);
      }

      const nextFiles = detail.files.map((file) => file.path);
      for (const stale of staleFiles(previousRecord?.files, nextFiles)) {
        await this.removeIfExists(normalizePath(`${pluginDir}/${stale}`));
      }

      this.data.installs[id] = {
        version: detail.version,
        files: nextFiles,
      };
      await this.plugin.saveData(this.data);

      await this.enableAfterInstall(id, existed, wasEnabled);
      new Notice(
        existed
          ? `${detail.name} 已更新到 ${detail.version}`
          : `${detail.name} 已安装`,
      );
    } catch (error) {
      report('安装失败，正在回滚…');
      if (previousRecord) {
        this.data.installs[id] = previousRecord;
      } else {
        delete this.data.installs[id];
      }
      await this.rollback(pluginDir, backupDir);
      if (wasEnabled) {
        await this.enableAfterInstall(id, true, true).catch(() => undefined);
      }
      throw error;
    }
  }

  private pluginsDir(): string {
    return normalizePath(`${this.app.vault.configDir}/plugins`);
  }

  private pluginsApi(): PluginsApi | null {
    const candidate = (this.app as unknown as { plugins?: unknown }).plugins;
    if (!isRecord(candidate)) {
      return null;
    }
    return candidate as PluginsApi;
  }

  private async disableIfEnabled(id: string): Promise<boolean> {
    const api = this.pluginsApi();
    if (!api?.disablePlugin) {
      return false;
    }
    const enabled =
      api.enabledPlugins?.has(id) ?? Boolean(api.plugins?.[id]);
    if (!enabled) {
      return false;
    }
    try {
      await api.disablePlugin(id);
      return true;
    } catch {
      throw new Error('无法停用目标插件，请重载 Obsidian 后重试');
    }
  }

  private async enableAfterInstall(
    id: string,
    existed: boolean,
    wasEnabled: boolean,
  ): Promise<void> {
    const api = this.pluginsApi();
    if (!api) {
      new Notice('发布文件已写入，请重载 Obsidian 并手动启用插件');
      return;
    }

    try {
      if (existed) {
        if (!wasEnabled) {
          return;
        }
        if (api.enablePlugin) {
          await api.enablePlugin(id);
          return;
        }
        if (api.enablePluginAndSave) {
          await api.enablePluginAndSave(id);
          return;
        }
      } else {
        if (api.loadManifests) {
          await api.loadManifests();
        }
        if (api.enablePluginAndSave) {
          await api.enablePluginAndSave(id);
          return;
        }
        if (api.enablePlugin) {
          await api.enablePlugin(id);
          return;
        }
      }
      new Notice('发布文件已写入，请重载 Obsidian 并手动启用插件');
    } catch {
      new Notice('发布文件已写入，但自动启用失败，请重载 Obsidian');
    }
  }

  private async readLocalVersion(id: string): Promise<string | null> {
    const manifestPath = normalizePath(`${this.pluginsDir()}/${id}/manifest.json`);
    if (!(await this.adapter.exists(manifestPath))) {
      return null;
    }
    try {
      const parsed: unknown = JSON.parse(await this.adapter.read(manifestPath));
      if (isRecord(parsed) && typeof parsed.version === 'string') {
        return parsed.version;
      }
    } catch {
      return null;
    }
    return null;
  }

  private async fetchDetail(link: InstallLink): Promise<PluginDetail> {
    const url = `${link.baseUrl}/api/plugins/${encodeURIComponent(link.pluginId)}`;
    const response = await requestUrl({ url, method: 'GET', throw: false });
    if (response.status !== 200) {
      throw new Error(this.errorFrom(response, response.status));
    }
    return parseDetail(response.json);
  }

  private async fetchFile(
    link: InstallLink,
    file: PluginFileInfo,
  ): Promise<ArrayBuffer> {
    const encoded = file.path.split('/').map(encodeURIComponent).join('/');
    const url = `${link.baseUrl}/api/plugins/${encodeURIComponent(link.pluginId)}/files/${encoded}`;
    const response = await requestUrl({ url, method: 'GET', throw: false });
    if (response.status !== 200) {
      throw new Error(this.errorFrom(response, response.status));
    }
    const data = response.arrayBuffer;
    if (file.sha256) {
      const actual = await sha256Hex(data);
      if (actual !== file.sha256) {
        throw new Error(`文件校验失败: ${file.path}`);
      }
    }
    return data;
  }

  private errorFrom(response: { json?: unknown }, status: number): string {
    if (isRecord(response.json)) {
      const error = response.json.error;
      if (typeof error === 'string' && error.length > 0) {
        return error;
      }
    }
    return `请求失败 (${status})`;
  }

  private async backup(id: string, pluginDir: string): Promise<string> {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const root = normalizePath(
      `${this.pluginsDir()}/.obsidian-market/backups/${id}`,
    );
    const target = normalizePath(`${root}/${stamp}`);
    await this.copyDirectory(pluginDir, target);
    await this.pruneBackups(root).catch(() => undefined);
    return target;
  }

  private async pruneBackups(root: string): Promise<void> {
    if (!(await this.adapter.exists(root))) {
      return;
    }
    const listing = await this.adapter.list(root);
    const folders = listing.folders
      .map((folder) => basename(folder))
      .sort((left, right) => left.localeCompare(right));
    while (folders.length > BACKUP_KEEP) {
      const oldest = folders.shift();
      if (oldest) {
        await this.adapter.rmdir(normalizePath(`${root}/${oldest}`), true);
      }
    }
  }

  private async rollback(
    pluginDir: string,
    backupDir: string | null,
  ): Promise<void> {
    try {
      if (await this.adapter.exists(pluginDir)) {
        await this.adapter.rmdir(pluginDir, true);
      }
      if (backupDir) {
        await this.copyDirectory(backupDir, pluginDir);
      }
    } catch {
      new Notice('回滚失败，请从插件目录的 .obsidian-market/backups 手动恢复');
    }
  }

  private async copyDirectory(source: string, target: string): Promise<void> {
    await this.ensureDir(target);
    const listing = await this.adapter.list(source);

    for (const file of listing.files) {
      const relative = file.startsWith(`${source}/`)
        ? file.slice(source.length + 1)
        : basename(file);
      const destination = normalizePath(`${target}/${relative}`);
      const parent = destination.slice(0, destination.lastIndexOf('/'));
      await this.ensureDir(parent);
      await this.adapter.writeBinary(
        destination,
        await this.adapter.readBinary(file),
      );
    }

    for (const folder of listing.folders) {
      const relative = folder.startsWith(`${source}/`)
        ? folder.slice(source.length + 1)
        : basename(folder);
      await this.copyDirectory(
        normalizePath(`${source}/${relative}`),
        normalizePath(`${target}/${relative}`),
      );
    }
  }

  private async ensureDir(directory: string): Promise<void> {
    const normalized = normalizePath(directory);
    const parts = normalized.split('/').filter(Boolean);
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!(await this.adapter.exists(current))) {
        await this.adapter.mkdir(current);
      }
    }
  }

  private async writeAtomic(
    pluginDir: string,
    relativePath: string,
    data: ArrayBuffer,
  ): Promise<void> {
    const target = normalizePath(`${pluginDir}/${relativePath}`);
    const parent = target.slice(0, target.lastIndexOf('/'));
    await this.ensureDir(parent);
    const temporary = normalizePath(`${target}.market-tmp`);
    await this.removeIfExists(temporary);
    await this.adapter.writeBinary(temporary, data);
    await this.removeIfExists(target);
    await this.adapter.rename(temporary, target);
  }

  private async removeIfExists(path: string): Promise<void> {
    if (await this.adapter.exists(path)) {
      await this.adapter.remove(path);
    }
  }
}
