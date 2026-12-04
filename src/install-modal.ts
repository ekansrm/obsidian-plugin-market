import { Modal, Notice } from 'obsidian';
import type { App } from 'obsidian';
import jsQR from 'jsqr';
import { parseInstallLink } from './install-link';
import type { InstallService } from './install-service';
import type { PreparedInstall } from './types';
import { actionLabel } from './version';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('图片无法读取'));
    image.src = url;
  });
}

async function imageDataFromFile(file: File): Promise<ImageData | null> {
  const url = URL.createObjectURL(file);
  try {
    const image = await loadImage(url);
    const scale = Math.min(
      1,
      1280 / Math.max(image.naturalWidth, image.naturalHeight, 1),
    );
    const canvas = createEl('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      return null;
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return context.getImageData(0, 0, canvas.width, canvas.height);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function decodeQrFromFile(file: File): Promise<string | null> {
  const imageData = await imageDataFromFile(file);
  if (!imageData) {
    return null;
  }
  const code = jsQR(imageData.data, imageData.width, imageData.height, {
    inversionAttempts: 'dontInvert',
  });
  return code?.data ?? null;
}

export class InstallModal extends Modal {
  private statusEl: HTMLElement | null = null;
  private cameraStream: MediaStream | null = null;
  private cameraTimer: number | null = null;
  private cameraContainer: HTMLElement | null = null;
  private cameraSlot: HTMLElement | null = null;
  private cameraGeneration = 0;
  private skipAutoScan = false;
  private busy = false;

  constructor(
    app: App,
    private readonly service: InstallService,
  ) {
    super(app);
  }

  onOpen(): void {
    this.modalEl.addClass('opm-installer-modal');
    this.titleEl.setText('扫码安装插件');
    this.renderScan();
  }

  openWithLink(url: string): void {
    this.skipAutoScan = true;
    this.open();
    window.setTimeout(() => {
      void this.handleLink(url);
    }, 0);
  }

  onClose(): void {
    this.stopCamera();
    this.cameraSlot = null;
    this.contentEl.empty();
  }

  private setStatus(message: string, kind: 'normal' | 'error' | 'success' = 'normal'): void {
    if (!this.statusEl) {
      return;
    }
    this.statusEl.setText(message);
    this.statusEl.removeClass('opm-error', 'opm-success');
    if (kind === 'error') {
      this.statusEl.addClass('opm-error');
    } else if (kind === 'success') {
      this.statusEl.addClass('opm-success');
    }
  }

  private setBusy(busy: boolean): void {
    this.busy = busy;
  }

  private renderScan(message = ''): void {
    this.stopCamera();
    this.contentEl.empty();
    this.statusEl = null;
    this.cameraSlot = this.contentEl.createDiv({ cls: 'opm-camera-slot' });

    this.contentEl.createEl('p', {
      cls: 'opm-lead',
      text: '将二维码放入取景框，识别后会自动继续；也可以拍照、选图或粘贴链接。',
    });

    const actions = this.contentEl.createDiv({ cls: 'opm-actions' });

    const fileInput = actions.createEl('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.setAttribute('capture', 'environment');
    fileInput.addClass('opm-hidden-input');
    fileInput.addEventListener('change', () => {
      const file = fileInput.files?.[0];
      fileInput.value = '';
      if (file) {
        void this.handlePhoto(file);
      }
    });

    const photoButton = actions.createEl('button', {
      text: '拍照 / 选图',
    });
    photoButton.type = 'button';
    photoButton.addEventListener('click', () => fileInput.click());

    if ('mediaDevices' in navigator) {
      const cameraButton = actions.createEl('button', {
        cls: 'mod-cta',
        text: '启动扫码',
      });
      cameraButton.type = 'button';
      cameraButton.addEventListener('click', () => {
        void this.startCamera();
      });
    }

    const pasteRow = this.contentEl.createDiv({ cls: 'opm-paste' });
    const input = pasteRow.createEl('input', { cls: 'opm-input' });
    input.type = 'text';
    input.placeholder = '粘贴安装链接，例如 http://100.x.x.x:4780/i/plugin-id';
    const openButton = pasteRow.createEl('button', {
      cls: 'mod-cta',
      text: '打开链接',
    });
    openButton.type = 'button';
    const open = () => {
      void this.handleLink(input.value);
    };
    openButton.addEventListener('click', open);
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        open();
      }
    });

    this.statusEl = this.contentEl.createEl('p', { cls: 'opm-status' });
    this.setStatus(message);

    if (!this.skipAutoScan) {
      this.startScannerIfAvailable();
    }
    this.skipAutoScan = false;
  }

  private startScannerIfAvailable(): void {
    if (!('mediaDevices' in navigator)) {
      return;
    }
    void this.startCamera();
  }

  private async handlePhoto(file: File): Promise<void> {
    if (this.busy) {
      return;
    }
    this.setBusy(true);
    this.setStatus('正在识别二维码…');

    let code: string | null = null;
    try {
      code = await decodeQrFromFile(file);
    } catch (error) {
      this.setBusy(false);
      this.setStatus(messageOf(error), 'error');
      return;
    }
    this.setBusy(false);

    if (!code) {
      this.setStatus('没有识别到二维码，请重试或粘贴安装链接。', 'error');
      return;
    }
    await this.handleLink(code);
  }

  private async handleLink(value: string): Promise<void> {
    if (this.busy) {
      return;
    }
    this.setBusy(true);
    this.setStatus('正在读取插件信息…');
    try {
      const link = parseInstallLink(value);
      const prepared = await this.service.prepare(link);
      this.renderConfirm(prepared);
    } catch (error) {
      this.setStatus(messageOf(error), 'error');
    } finally {
      this.setBusy(false);
    }
  }

  private renderConfirm(prepared: PreparedInstall): void {
    this.stopCamera();
    this.contentEl.empty();
    this.cameraSlot = null;
    this.statusEl = null;

    const { detail } = prepared;
    const title = this.contentEl.createEl('h3', { text: detail.name });
    title.addClass('opm-plugin-name');
    this.contentEl.createEl('p', {
      cls: 'opm-meta-line',
      text: `${detail.id} · 来自 ${prepared.link.baseUrl}`,
    });

    const meta = this.contentEl.createDiv({ cls: 'opm-meta' });
    this.metaRow(meta, '动作', actionLabel(prepared.action));
    this.metaRow(meta, '远端版本', detail.version);
    this.metaRow(meta, '本机版本', prepared.localVersion ?? '未安装');
    this.metaRow(
      meta,
      '发布文件',
      `${detail.fileCount} 个 · ${formatBytes(detail.totalSize)}`,
    );
    this.metaRow(meta, '最低 Obsidian', detail.minAppVersion);

    if (prepared.action === 'downgrade') {
      this.contentEl.createEl('p', {
        cls: 'opm-warning',
        text: '远端版本低于本机版本。继续会覆盖当前插件目录，但会保留 data.json。',
      });
    }
    if (detail.warnings.length > 0) {
      const warnings = this.contentEl.createEl('ul', { cls: 'opm-warning' });
      for (const warning of detail.warnings) {
        warnings.createEl('li', { text: warning });
      }
    }

    this.contentEl.createEl('p', {
      cls: 'opm-lead',
      text: '安装前会备份当前插件目录；写入失败会自动回滚。',
    });

    const actions = this.contentEl.createDiv({ cls: 'opm-actions' });
    const cancel = actions.createEl('button', { text: '取消' });
    cancel.type = 'button';
    cancel.addEventListener('click', () => this.close());

    const confirm = actions.createEl('button', {
      cls: 'mod-cta',
      text: actionLabel(prepared.action),
    });
    confirm.type = 'button';
    confirm.addEventListener('click', () => {
      void this.install(prepared);
    });
  }

  private metaRow(parent: HTMLElement, label: string, value: string): void {
    parent.createEl('span', { cls: 'opm-meta-label', text: label });
    const content = parent.createEl('span', { text: value });
    content.addClass('opm-meta-value');
  }

  private async install(prepared: PreparedInstall): Promise<void> {
    this.stopCamera();
    this.contentEl.empty();
    this.cameraSlot = null;
    this.statusEl = null;
    this.contentEl.createEl('h3', { text: `${actionLabel(prepared.action)} ${prepared.detail.name}` });
    this.contentEl.createEl('p', {
      cls: 'opm-lead',
      text: '请保持 Obsidian 打开，不要关闭这个窗口。',
    });
    const status = this.contentEl.createEl('p', { cls: 'opm-status' });
    this.statusEl = status;

    try {
      await this.service.install(prepared, (message) => {
        this.setStatus(message);
      });
      this.renderDone(prepared);
    } catch (error) {
      this.renderError(messageOf(error));
    }
  }

  private renderDone(prepared: PreparedInstall): void {
    this.contentEl.empty();
    this.statusEl = null;
    this.contentEl.createEl('h3', { text: '完成' });
    this.contentEl.createEl('p', {
      cls: 'opm-success',
      text: `${prepared.detail.name} 已处理完成。`,
    });
    const actions = this.contentEl.createDiv({ cls: 'opm-actions' });
    const close = actions.createEl('button', { cls: 'mod-cta', text: '关闭' });
    close.type = 'button';
    close.addEventListener('click', () => this.close());
  }

  private renderError(message: string): void {
    this.contentEl.empty();
    this.statusEl = null;
    this.contentEl.createEl('h3', { text: '安装失败' });
    this.contentEl.createEl('p', { cls: 'opm-error', text: message });
    this.contentEl.createEl('p', {
      cls: 'opm-lead',
      text: '如果目标插件已被停用，重载 Obsidian 后可在设置里重新启用。',
    });
    const actions = this.contentEl.createDiv({ cls: 'opm-actions' });
    const retry = actions.createEl('button', { cls: 'mod-cta', text: '重新扫描' });
    retry.type = 'button';
    retry.addEventListener('click', () => this.renderScan());
    const close = actions.createEl('button', { text: '关闭' });
    close.type = 'button';
    close.addEventListener('click', () => this.close());
  }

  private async startCamera(): Promise<void> {
    const slot = this.cameraSlot;
    if (!slot) {
      return;
    }

    this.stopCamera();
    const generation = this.cameraGeneration;
    const container = slot.createDiv({ cls: 'opm-camera' });
    this.cameraContainer = container;
    const video = container.createEl('video', { cls: 'opm-video' });
    video.autoplay = true;
    video.muted = true;
    video.playsInline = true;
    container.createDiv({ cls: 'opm-scan-frame' });
    container.createDiv({
      cls: 'opm-scan-hint',
      text: '将二维码放入框内',
    });

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      if (generation !== this.cameraGeneration || !this.cameraContainer) {
        for (const track of stream.getTracks()) {
          track.stop();
        }
        return;
      }
      this.cameraStream = stream;
      video.srcObject = stream;
      await video.play();

      const canvas = createEl('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });

      const tick = (): void => {
        if (!this.cameraStream) {
          return;
        }
        if (context && video.videoWidth > 0 && video.videoHeight > 0) {
          const scale = Math.min(
            1,
            960 / Math.max(video.videoWidth, video.videoHeight),
          );
          canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
          canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const image = context.getImageData(0, 0, canvas.width, canvas.height);
          const code = jsQR(image.data, image.width, image.height, {
            inversionAttempts: 'dontInvert',
          });
          if (code?.data) {
            this.stopCamera();
            void this.handleLink(code.data);
            return;
          }
        }
        this.cameraTimer = window.setTimeout(tick, 250);
      };
      tick();
    } catch (error) {
      if (generation !== this.cameraGeneration) {
        return;
      }
      this.stopCamera();
      new Notice(`无法打开摄像头：${messageOf(error)}`);
      this.setStatus('摄像头不可用，请改用拍照、选图或粘贴链接。', 'error');
    }
  }

  private stopCamera(): void {
    this.cameraGeneration += 1;
    if (this.cameraTimer !== null) {
      window.clearTimeout(this.cameraTimer);
      this.cameraTimer = null;
    }
    if (this.cameraStream) {
      for (const track of this.cameraStream.getTracks()) {
        track.stop();
      }
      this.cameraStream = null;
    }
    if (this.cameraContainer) {
      this.cameraContainer.remove();
      this.cameraContainer = null;
    }
  }
}
