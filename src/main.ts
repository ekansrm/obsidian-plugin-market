import { Plugin } from 'obsidian';
import { InstallModal } from './install-modal';
import { InstallService } from './install-service';

export default class ObsidianPluginMarketPlugin extends Plugin {
  private service: InstallService | null = null;

  async onload(): Promise<void> {
    this.service = new InstallService(this.app, this);
    await this.service.load();

    this.addCommand({
      id: 'scan-install',
      name: '扫码安装插件',
      callback: () => {
        if (this.service) {
          new InstallModal(this.app, this.service).open();
        }
      },
    });
  }
}
