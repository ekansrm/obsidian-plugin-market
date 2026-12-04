import { Plugin } from 'obsidian';
import { InstallModal } from './install-modal';
import { InstallService } from './install-service';
import { OBSIDIAN_INSTALL_ACTION } from './install-link';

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

    this.registerObsidianProtocolHandler(
      OBSIDIAN_INSTALL_ACTION,
      (params) => {
        const install = params.install;
        if (typeof install !== 'string' || install.length === 0) {
          return;
        }
        if (this.service) {
          new InstallModal(this.app, this.service).openWithLink(install);
        }
      },
    );
  }
}
