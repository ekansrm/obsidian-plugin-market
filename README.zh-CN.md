# Local Market Installer

这是一个装在 Obsidian 里的扫码安装器。它读取本机插件市场页面上的二维码或安装链接，把对应插件下载、校验并写入当前 vault 的 `.obsidian/plugins/<id>/`。

## 首次安装

网页不能直接写入 vault，所以安装器第一次需要手动安装：

1. 在市场页面点击「下载安装器 zip」，或直接访问 `/api/installer/archive`。
2. 解压 zip，得到 `local-plugin-market/` 文件夹。
3. 把整个文件夹放进当前 vault 的 `.obsidian/plugins/`。
4. 在 Obsidian 设置 → 第三方插件中重载插件列表，然后启用 `Local Market Installer`。
5. 在命令面板运行「扫码安装插件」。

## 使用

- 运行「扫码安装插件」会直接打开取景框，对着市场二维码自动识别。摄像头不可用时可以拍照、选图或粘贴链接。
- 也可以用系统相机扫描市场页二维码，系统会打开 Obsidian 并弹出安装确认。
- 安装前会显示远端版本、本机版本和动作（新装 / 更新 / 重装 / 降级）。
- 更新前会备份当前插件目录到 `.obsidian/plugins/.obsidian-market/backups/<id>/<时间戳>/`，保留最近 3 份。
- 更新只清理「上次发布过、这次不存在」的文件，不会覆盖或删除 `data.json`。
- 安装器不会通过市场更新自身；请使用 Obsidian 的社区插件更新或手动安装新版本。

## 安全边界

安装插件等于执行任意代码。服务端默认无鉴权，只应在可信局域网或 tailnet 内使用。
