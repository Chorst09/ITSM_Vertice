import type { AppModule } from '../../types/itsm';
import admin from './admin.webp';
import alerts from './alerts.webp';
import catalog from './catalog.webp';
import changes from './changes.webp';
import clients from './clients.webp';
import cmdb from './cmdb.webp';
import dashboard from './dashboard.webp';
import feed from './feed.webp';
import governance from './governance.webp';
import home from './home.webp';
import knowledge from './knowledge.webp';
import monitoring from './monitoring.webp';
import portal from './portal.webp';
import tickets from './tickets.webp';

/**
 * Miniaturas (96x96, WebP) exibidas atrás do ícone de cada item do menu lateral.
 * Fotos do Unsplash (licença Unsplash, uso livre) e do próprio acervo do projeto.
 * Créditos em CREDITS.md.
 */
export const NAV_PHOTOS: Partial<Record<AppModule, string>> = {
  dashboard,
  feed,
  tickets,
  portal,
  catalog,
  knowledge,
  monitoring,
  cmdb,
  changes,
  clients,
  governance,
  alerts,
  admin,
  home,
};
