export interface InstallLink {
  baseUrl: string;
  pluginId: string;
  rawUrl: string;
}

export const OBSIDIAN_INSTALL_ACTION = 'local-plugin-market';

const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

export function parseInstallLink(input: string): InstallLink {
  const raw = input.trim();
  if (!raw) {
    throw new Error('安装链接为空');
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('不是合法的安装链接');
  }

  if (url.protocol === 'obsidian:') {
    if (url.hostname !== OBSIDIAN_INSTALL_ACTION) {
      throw new Error('不是本插件的安装链接');
    }
    const install = url.searchParams.get('install');
    if (!install) {
      throw new Error('安装链接缺少 install 参数');
    }
    return parseHttpInstallLink(install, raw);
  }

  return parseHttpInstallLink(raw, raw);
}

function parseHttpInstallLink(raw: string, rawUrl: string): InstallLink {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('不是合法的安装链接');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('安装链接必须是 http 或 https');
  }

  const marker = '/i/';
  const index = url.pathname.lastIndexOf(marker);
  if (index < 0) {
    throw new Error('安装链接缺少 /i/<插件id> 路径');
  }

  const pluginId = decodeURIComponent(
    url.pathname.slice(index + marker.length).replace(/\/+$/, ''),
  );
  if (!PLUGIN_ID_PATTERN.test(pluginId)) {
    throw new Error('安装链接里的插件 id 不合法');
  }

  const basePath = url.pathname.slice(0, index);
  const baseUrl = `${url.origin}${basePath}`.replace(/\/+$/, '');

  return { baseUrl, pluginId, rawUrl };
}
