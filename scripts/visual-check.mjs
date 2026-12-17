#!/usr/bin/env node
/**
 * Verificação visual (método scroll-craft): abre o sistema num navegador de
 * verdade, tira capturas no computador, no celular e com movimento reduzido,
 * e falha se algo quebrar.
 *
 * Uso:
 *   npm run dev                              # em outro terminal
 *   npm run visual:check
 *   VISUAL_EMAIL=... VISUAL_PASSWORD=... npm run visual:check   # inclui a sala 3D
 *
 * Variáveis:
 *   VISUAL_URL       endereço do sistema (padrão http://localhost:3000)
 *   VISUAL_EMAIL     usuário para entrar e verificar a sala 3D (opcional)
 *   VISUAL_PASSWORD  senha desse usuário (opcional; nunca grave no código)
 *   VISUAL_OUT       pasta das capturas (padrão lab/visual/<data-hora>)
 *   CHROME_PATH      Chrome/Chromium a usar, se o do Playwright não estiver instalado
 *
 * Primeira vez numa máquina nova: npx playwright install chromium
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = (process.env.VISUAL_URL || 'http://localhost:3000').replace(/\/$/, '');
const EMAIL = process.env.VISUAL_EMAIL || '';
const PASSWORD = process.env.VISUAL_PASSWORD || '';
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const OUT = process.env.VISUAL_OUT || path.join('lab', 'visual', stamp);
fs.mkdirSync(OUT, { recursive: true });

const VIEWPORTS = {
  computador: { viewport: { width: 1440, height: 900 } },
  celular: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 },
};

const results = [];
const failures = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  if (!ok) failures.push(`${name}${detail ? `: ${detail}` : ''}`);
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? ` (${detail})` : ''}`);
};

async function launch() {
  const args = ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  try {
    return await chromium.launch({ args });
  } catch (err) {
    if (!process.env.CHROME_PATH) {
      console.error('Não encontrei o Chromium do Playwright. Rode: npx playwright install chromium (ou defina CHROME_PATH).');
      throw err;
    }
    return chromium.launch({ args, executablePath: process.env.CHROME_PATH });
  }
}

/** Conta chamadas de desenho do WebGL, para provar que a cena parada não desenha. */
function instrumentWebgl() {
  window.__vcDraws = 0;
  for (const C of [window.WebGLRenderingContext, window.WebGL2RenderingContext]) {
    if (!C) continue;
    for (const f of ['drawElements', 'drawArrays']) {
      const orig = C.prototype[f];
      C.prototype[f] = function (...a) {
        window.__vcDraws++;
        return orig.apply(this, a);
      };
    }
  }
}

async function newPage(browser, device, { reduced = false } = {}) {
  const ctx = await browser.newContext({
    ...VIEWPORTS[device],
    reducedMotion: reduced ? 'reduce' : 'no-preference',
  });
  await ctx.addInitScript(instrumentWebgl);
  const page = await ctx.newPage();
  page.__errors = [];
  page.on('pageerror', (e) => page.__errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text())) page.__errors.push(m.text());
  });
  return page;
}

const shot = (page, name) => page.screenshot({ path: path.join(OUT, `${name}.png`) });
const tag = (device, reduced) => `${device}${reduced ? '-sem-animacao' : ''}`;

async function checkProduto(browser, device, reduced) {
  const t = tag(device, reduced);
  const page = await newPage(browser, device, { reduced });
  await page.goto(`${BASE}/produto`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  const vh = page.viewportSize().height;
  const positions = 8;
  for (let i = 0; i <= positions; i++) {
    await page.evaluate((y) => window.scrollTo(0, y), Math.round(((height - vh) * i) / positions));
    await page.waitForTimeout(700);
    await shot(page, `produto-${t}-${String(i).padStart(2, '0')}`);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`/produto ${t}: sem rolagem lateral`, overflow <= 1, overflow > 1 ? `${overflow}px a mais` : '');
  const broken = await page.evaluate(() =>
    Array.from(document.images).filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.src)
  );
  check(`/produto ${t}: todas as imagens carregaram`, broken.length === 0, broken.join(', '));
  const h1 = await page.locator('h1').first().isVisible().catch(() => false);
  check(`/produto ${t}: título principal presente`, h1);
  check(`/produto ${t}: sem erros no console`, page.__errors.length === 0, page.__errors.slice(0, 3).join(' | '));
  await page.context().close();
}

async function checkLogin(browser, device) {
  const page = await newPage(browser, device);
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
  await shot(page, `login-${device}`);
  const form = await page.locator('input[type=email]').first().isVisible().catch(() => false);
  check(`login ${device}: formulário visível`, form);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(`login ${device}: sem rolagem lateral`, overflow <= 1);
  check(`login ${device}: sem erros no console`, page.__errors.length === 0, page.__errors.slice(0, 3).join(' | '));
  await page.context().close();
}

async function checkSala3d(browser, device, reduced) {
  const t = tag(device, reduced);
  const page = await newPage(browser, device, { reduced });
  await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
  await page.fill('input[type=email]', EMAIL);
  await page.fill('input[type=password]', PASSWORD);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(2500);
  if (device === 'celular') {
    await page.getByRole('button', { name: 'Abrir navegação' }).click();
    await page.waitForTimeout(400);
  }
  await page.locator('text=Ativos e CMDB >> visible=true').first().click();
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: 'Sala 3D' }).click();
  const canvas = page.locator('canvas').first();
  await canvas.waitFor({ timeout: 15000 });
  await canvas.scrollIntoViewIfNeeded();
  await page.waitForTimeout(3000);
  await shot(page, `sala3d-${t}-1-inicio`);

  const webglError = await page.getByText(/Não foi possível inicializar|Contexto WebGL pausado/).count();
  check(`sala 3D ${t}: cena iniciou`, webglError === 0);

  await page.evaluate(() => (window.__vcDraws = 0));
  await page.waitForTimeout(2500);
  const idleDraws = await page.evaluate(() => window.__vcDraws);
  check(`sala 3D ${t}: parada, não desenha`, idleDraws === 0, `${idleDraws} desenhos em 2,5 s`);

  if (device === 'celular') {
    await page.getByRole('button', { name: 'Controles' }).click();
    await page.waitForTimeout(300);
  }
  await page.getByRole('button', { name: 'Tour guiado' }).click();
  await page.waitForTimeout(2500);
  await shot(page, `sala3d-${t}-2-tour-entrada`);
  await page.getByRole('button', { name: 'Próxima parada' }).click();
  await page.getByRole('button', { name: 'Próxima parada' }).click();
  await page.waitForTimeout(3000);
  await shot(page, `sala3d-${t}-3-tour-rack`);
  const stops = await page.getByRole('tab').count();
  check(`sala 3D ${t}: tour com paradas`, stops >= 3, `${stops} paradas`);
  await page.getByRole('button', { name: 'Sair do tour' }).click();
  await page.waitForTimeout(500);

  const alerts = page.getByRole('button', { name: /^Alertas \(/ });
  if (await alerts.count()) {
    await alerts.click();
    await page.waitForTimeout(3000);
    await shot(page, `sala3d-${t}-4-foco`);
    const card = await page.getByRole('dialog').count();
    check(`sala 3D ${t}: foco abre a ficha rápida`, card > 0);
  }
  check(`sala 3D ${t}: sem erros no console`, page.__errors.length === 0, page.__errors.slice(0, 3).join(' | '));
  await page.context().close();
}

const browser = await launch();
try {
  for (const device of Object.keys(VIEWPORTS)) {
    await checkProduto(browser, device, false);
    await checkLogin(browser, device);
  }
  await checkProduto(browser, 'computador', true);
  if (EMAIL && PASSWORD) {
    await checkSala3d(browser, 'computador', false);
    await checkSala3d(browser, 'computador', true);
    await checkSala3d(browser, 'celular', false);
  } else {
    console.log('… sala 3D não verificada: defina VISUAL_EMAIL e VISUAL_PASSWORD para incluí-la.');
  }
} catch (err) {
  check('execução', false, err instanceof Error ? err.message.split('\n')[0] : String(err));
} finally {
  await browser.close();
}

fs.writeFileSync(path.join(OUT, 'relatorio.json'), JSON.stringify({ base: BASE, results }, null, 2));
console.log(`\nCapturas e relatório em ${OUT}`);
if (failures.length) {
  console.error(`\n${failures.length} verificação(ões) falharam.`);
  process.exit(1);
}
console.log('Tudo certo.');
