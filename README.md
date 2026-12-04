# Local Market Installer

Install and update plugins from a local plugin market by scanning a QR code.

[简体中文](README.zh-CN.md)

## What it does

Local Market Installer is an installer plugin. It reads an install link from a QR
code or from the clipboard, downloads the selected plugin from a local market, and
writes it into the current vault.

- Scan with the system camera, use a desktop webcam, or paste an install link.
- Confirm the remote and local versions before installing.
- Verify every file with SHA-256 before writing it.
- Keep the last three plugin backups in `.obsidian/plugins/.obsidian-market/backups`.
- Preserve the plugin's `data.json` and remove only stale files from the previous release.
- Enable the plugin after installation and hot-reload it after updates when Obsidian allows it.

## Install

### Obsidian Community directory

After the plugin is listed:

1. Open **Settings → Community plugins → Browse**.
2. Search for **Local Market Installer**.
3. Select **Install**, then **Enable**.

### Manual install

1. Download `main.js`, `manifest.json`, and `styles.css` from the matching GitHub release.
2. Put them in `<vault>/.obsidian/plugins/local-plugin-market/`.
3. Reload Obsidian and enable **Local Market Installer** in the community plugins settings.
4. Run **扫码安装插件** (Scan and install plugin) from the command palette.

## Usage

The companion market server publishes plugins under a route such as:

```text
http://192.168.1.10:4780/i/my-plugin
```

Open the QR code on the market page, then:

- Run **扫码安装插件** to open a live QR scanner, then point the camera at the market QR code. If camera access is unavailable, use **拍照 / 选图** or paste the link.
- Scanning the market QR code with the system camera also opens Obsidian and continues the install.
- Review the remote version, local version, and action (install, update, reinstall, or downgrade).
- Confirm to install. Updates keep the existing `data.json`.

The market server is a separate project. This repository contains only the
Obsidian installer plugin.

## How it works

The installer calls the market's `/api/plugins/<id>` endpoint and downloads each
published file from `/api/plugins/<id>/files/<path>`. The server returns a SHA-256
hash for every file; the installer verifies it before writing into the vault.

Failures are rolled back from the backup created immediately before the install.
The installer never updates itself. Use Obsidian's community plugin updater or a
manual install for installer updates. This is required by the Obsidian developer
policies, which prohibit plugins from installing or updating themselves.

## Security

Installing a plugin runs arbitrary code. The market server is designed for a
trusted LAN or tailnet and does not add authentication by default. Do not expose
the market server to the public internet.

## Development

```bash
npm install
npm run build
```

The build bundles `src/main.ts` to `main.js` and expects Obsidian to provide the
`obsidian` module at runtime.

## Release

The version in `manifest.json` must match the GitHub release tag. The included
workflow creates a draft release when a tag is pushed and attaches `main.js`,
`manifest.json`, and `styles.css`. Review the draft and publish it.

## License

MIT. See [LICENSE](LICENSE).
