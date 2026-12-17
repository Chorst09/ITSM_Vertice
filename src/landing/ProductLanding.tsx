/**
 * Página pública do produto (/produto), construída com o método e o motor
 * do scroll-craft. Brief em scrollcraft/builds/vertice-produto/BRIEF.md.
 * Todas as imagens são capturas reais do sistema com dados de demonstração.
 */
import React, { useEffect, useRef } from 'react';
import {
  ArrowRight,
  BellRing,
  BookOpen,
  Boxes,
  FileSpreadsheet,
  GitPullRequestArrow,
  Globe,
  Headphones,
  LayoutDashboard,
  QrCode,
  ScrollText,
  ShieldCheck,
  ShoppingBag,
  Activity,
} from 'lucide-react';
import './scrollcraft/scrollcraft.css';
import './landing.css';
import './scrollcraft/scrollcraft.js';

import imgSala3d from '../assets/landing/sala3d.webp';
import imgDashboard from '../assets/landing/dashboard.webp';
import imgChamados from '../assets/landing/chamados.webp';
import imgMonitoramento from '../assets/landing/monitoramento.webp';
import imgMudancas from '../assets/landing/mudancas.webp';
import imgFicha from '../assets/landing/ficha-ativo.webp';
import imgQr from '../assets/landing/qr-celular.webp';
import imgPlanilha from '../assets/landing/importar-planilha.webp';
import imgInventario from '../assets/landing/inventario.webp';

const LIFECYCLE = [
  {
    cue: '0 0.27 0 0.25',
    step: '01 · Monitoramento',
    title: 'O alerta chega antes do usuário reclamar.',
    body: 'A sonda vê o cluster PostgreSQL com 94% das conexões em uso e abre o incidente sozinha, já ligado ao ativo certo.',
    img: imgMonitoramento,
    alt: 'Tela de monitoramento com disponibilidade da frota e alertas',
    state: 'Alerta',
    tone: 'alert',
  },
  {
    cue: '0.23 0.52 0.2 0.2',
    step: '02 · Chamados',
    title: 'Fila com SLA que se explica sozinho.',
    body: 'O chamado entra como P1 na fila certa. A régua mostra quanto do prazo já foi consumido e quem está atuando.',
    img: imgChamados,
    alt: 'Fila de chamados com régua de vencimento de SLA',
    state: 'Em atendimento',
    tone: 'warn',
  },
  {
    cue: '0.48 0.77 0.2 0.2',
    step: '03 · Ativos e CMDB',
    title: 'Você sabe onde ele está, até a posição no rack.',
    body: 'RACK-B2, U21. A sala 3D mostra o equipamento, o que depende dele e o que cai junto se ele parar.',
    img: imgSala3d,
    alt: 'Sala do datacenter em 3D com racks e equipamentos',
    state: 'Impacto mapeado',
    tone: 'info',
  },
  {
    cue: '0.73 1 0.2 0',
    step: '04 · Mudanças',
    title: 'A correção passa pelo CAB, com plano de volta.',
    body: 'A mudança CHG-2026-0019 tem justificativa, plano de implementação e rollback. Aprovada, o chamado fecha com histórico.',
    img: imgMudancas,
    alt: 'Gestão de mudanças com aprovações do CAB',
    state: 'Resolvido',
    tone: 'ok',
  },
] as const;

const MODULES = [
  { icon: LayoutDashboard, name: 'Painel', text: 'SLA, fila, mudanças e saúde de cada cliente numa tela.' },
  { icon: Headphones, name: 'Chamados', text: 'Kanban, prazos de SLA, níveis N1 a N3 e fila pessoal.' },
  { icon: Globe, name: 'Portal do cliente', text: 'O cliente abre e acompanha chamados e avalia o atendimento.' },
  { icon: ShoppingBag, name: 'Catálogo de serviços', text: 'Pedidos padronizados com prazo e aprovação.' },
  { icon: Activity, name: 'Monitoramento', text: 'Sondas SNMP, HTTP e TCP que abrem incidentes sozinhas.' },
  { icon: Boxes, name: 'Ativos e CMDB', text: 'Inventário, garantias, ciclo de vida, racks e sala 3D.' },
  { icon: GitPullRequestArrow, name: 'Mudanças e problemas', text: 'CAB com aprovação, rollback e análise de causa raiz.' },
  { icon: ShieldCheck, name: 'Governança', text: 'Processos desenhados em BPMN e trilha de auditoria.' },
  { icon: BookOpen, name: 'Base de conhecimento', text: 'Artigos ligados aos chamados que eles resolvem.' },
  { icon: BellRing, name: 'Alertas e canais', text: 'Teams, Google Chat, WhatsApp e e-mail.' },
];

function useScrollCraft(rootRef: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = rootRef.current;
    const engine = window.ScrollCraft;
    if (!root || !engine) return;
    const instance = engine.mount(root);
    // As imagens mudam a altura das seções: refaz o layout quando carregarem
    const imgs = Array.from(root.querySelectorAll('img'));
    const relayout = () => instance.layout();
    imgs.forEach((img) => {
      if (!img.complete) img.addEventListener('load', relayout, { once: true });
    });
    return () => {
      imgs.forEach((img) => img.removeEventListener('load', relayout));
      instance.destroy();
    };
  }, [rootRef]);
}

export default function ProductLanding() {
  const rootRef = useRef<HTMLElement | null>(null);
  useScrollCraft(rootRef);

  useEffect(() => {
    const prev = document.title;
    document.title = 'Vértice ITSM · Do alerta à resolução';
    return () => {
      document.title = prev;
    };
  }, []);

  return (
    <main ref={rootRef} className="vl">
      <div className="vl-progress" data-sc-progress aria-hidden="true" />

      <header className="vl-nav">
        <a href="/produto" className="vl-brand" aria-label="Vértice ITSM">
          <span className="vl-brand__mark">V</span>
          <span>Vértice ITSM</span>
        </a>
        <nav className="vl-nav__links" aria-label="Seções">
          <a href="#chamado">Como funciona</a>
          <a href="#modulos">Módulos</a>
          <a href="#inventario">Inventário</a>
        </nav>
        <a className="vl-nav__cta" href="/">
          Entrar
        </a>
      </header>

      {/* ATO 1 · Abertura em camadas */}
      <section className="vl-hero" data-sc-act="pin" data-sc-span="1.4" aria-labelledby="vl-hero-title">
        <div data-sc-stage className="vl-hero__stage">
          <div className="vl-hero__grid" data-sc-parallax="0.12" aria-hidden="true" />
          <div className="vl-hero__glow" data-sc-parallax="0.05" aria-hidden="true" />

          <div className="vl-hero__copy">
            <p className="sc-label vl-kicker" data-sc-cue="0 0.62 0 0.3" data-sc-rise="0">
              ITSM para quem cuida da TI de várias empresas
            </p>
            <h1 id="vl-hero-title" className="sc-display vl-hero__title" data-sc-cue="0 0.62 0 0.3" data-sc-rise="0">
              Do alerta à resolução, numa só tela.
            </h1>
            <p className="sc-lede vl-hero__lede" data-sc-cue="0 0.62 0 0.3" data-sc-rise="0">
              Chamados com SLA, inventário com racks em 3D, monitoramento e mudanças. Tudo ligado ao mesmo ativo.
            </p>
            <div className="vl-hero__actions" data-sc-cue="0 0.62 0 0.3" data-sc-rise="0">
              <a className="vl-btn vl-btn--primary" href="/">
                Entrar no sistema <ArrowRight aria-hidden="true" />
              </a>
              <a className="vl-btn" href="#chamado">
                Ver um chamado de ponta a ponta
              </a>
            </div>
            <p className="sc-display vl-hero__second" data-sc-cue="0.58 1 0.25 0">
              Cada chamado sabe em qual rack está o problema.
            </p>
          </div>

          <div className="vl-hero__scene" data-sc-parallax="-0.18">
            <div className="vl-hero__frame" data-sc-tilt="5">
              <img src={imgSala3d} alt="Sala do datacenter em 3D no Vértice ITSM" width={1107} height={797} fetchPriority="high" />
            </div>
          </div>

          <div className="vl-chip vl-chip--a" data-sc-parallax="-0.55" aria-hidden="true">
            <span className="vl-dot vl-dot--alert" /> DB-PG-PROD01 · RACK-B2 U21
          </div>
          <div className="vl-chip vl-chip--b" data-sc-parallax="-0.85" aria-hidden="true">
            <span className="vl-dot vl-dot--ok" /> SLA no prazo · P2
          </div>
          <div className="vl-chip vl-chip--c" data-sc-parallax="-0.35" aria-hidden="true">
            <span className="vl-dot vl-dot--warn" /> Garantia vence em 24 dias
          </div>
        </div>
      </section>

      {/* ATO 2 · Silêncio */}
      <section className="vl-quiet sc-section" aria-label="O problema">
        <div className="sc-wrap">
          <p className="sc-display sc-display--lg vl-quiet__line" data-sc-in>
            Chamado num sistema. Inventário em outro.{' '}
            <span className="vl-muted">O rack, numa planilha que ninguém atualiza.</span>
          </p>
        </div>
      </section>

      {/* ATO 3 · Pico: a vida de um chamado */}
      <section id="chamado" className="vl-life" data-sc-act="pin" data-sc-span="4.2" aria-labelledby="vl-life-title">
        <div data-sc-stage className="vl-life__stage">
          <div className="vl-life__text">
            <h2 id="vl-life-title" className="sc-label vl-kicker">A vida de um chamado</h2>
            <div className="vl-life__steps">
              {LIFECYCLE.map((s) => (
                <article key={s.step} className="vl-step" data-sc-cue={s.cue}>
                  <p className="vl-step__n">{s.step}</p>
                  <h3 className="sc-display sc-display--md">{s.title}</h3>
                  <p className="sc-body">{s.body}</p>
                </article>
              ))}
            </div>
          </div>

          <div className="vl-life__device">
            <div className="vl-window">
              <div className="vl-window__bar" aria-hidden="true">
                <i /><i /><i />
              </div>
              <div className="vl-window__screens">
                {LIFECYCLE.map((s) => (
                  <img key={s.step} src={s.img} alt={s.alt} data-sc-cue={s.cue} data-sc-rise="0" loading="lazy" />
                ))}
              </div>
            </div>

            {/* Movimento assinatura: o mesmo chamado atravessa as quatro telas */}
            <div className="vl-ticket" role="status" aria-label="Chamado INC-2026-0142">
              <div className="vl-ticket__head">
                <span className="vl-ticket__code">INC-2026-0142</span>
                <span className="vl-ticket__states">
                  {LIFECYCLE.map((s) => (
                    <span key={s.state} className={`vl-state vl-state--${s.tone}`} data-sc-cue={s.cue} data-sc-rise="0">
                      {s.state}
                    </span>
                  ))}
                </span>
              </div>
              <p className="vl-ticket__title">Lentidão crítica na emissão de notas fiscais</p>
              <div className="vl-ticket__sla">
                <span>SLA</span>
                <div className="vl-ticket__bar" aria-hidden="true">
                  <div className="vl-ticket__fill" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ATO 4 · Trilho de módulos */}
      <section id="modulos" className="vl-rail" data-sc-act="pan" data-sc-span="2.4" aria-labelledby="vl-rail-title">
        <div data-sc-stage className="vl-rail__stage">
          <div className="vl-rail__head sc-wrap">
            <h2 id="vl-rail-title" className="sc-display sc-display--md">Um sistema, do pedido do cliente ao rack.</h2>
          </div>
          <div className="vl-rail__track" data-sc-pan="0.1">
            {MODULES.map(({ icon: Icon, name, text }, i) => (
              <article key={name} className="vl-module">
                <span className="vl-module__n">{String(i + 1).padStart(2, '0')}</span>
                <Icon className="vl-module__icon" aria-hidden="true" />
                <h3>{name}</h3>
                <p>{text}</p>
              </article>
            ))}
            <figure className="vl-module vl-module--shot">
              <img src={imgDashboard} alt="Painel com SLA, fila e saúde da carteira de clientes" loading="lazy" />
            </figure>
          </div>
        </div>
      </section>

      {/* ATO 5 · Inventário de perto */}
      <section id="inventario" className="vl-inv sc-section" aria-labelledby="vl-inv-title">
        <div className="sc-wrap">
          <div className="vl-inv__head" data-sc-in>
            <p className="sc-label vl-kicker">Ativos e CMDB</p>
            <h2 id="vl-inv-title" className="sc-display sc-display--md">O inventário que a equipe consegue manter em dia.</h2>
          </div>

          <div className="vl-inv__wide" data-sc-in>
            <img src={imgInventario} alt="Inventário de ativos com garantias e ciclo de vida" loading="lazy" />
          </div>

          <div className="vl-inv__grid" data-sc-in data-sc-stagger="90">
            <figure className="vl-inv__item">
              <div className="vl-inv__media vl-inv__media--ficha">
                <img src={imgFicha} alt="Ficha do ativo com ciclo de vida, garantia e valor contábil" loading="lazy" />
              </div>
              <figcaption>
                <ScrollText aria-hidden="true" />
                <strong>Ficha com ciclo de vida.</strong> Garantia, depreciação e cada mudança registrada no histórico.
              </figcaption>
            </figure>
            <figure className="vl-inv__item">
              <div className="vl-inv__media vl-inv__media--phone">
                <div className="vl-phone">
                  <img src={imgQr} alt="Ficha do ativo aberta no celular depois de ler a etiqueta QR" loading="lazy" />
                </div>
              </div>
              <figcaption>
                <QrCode aria-hidden="true" />
                <strong>Etiqueta QR.</strong> O técnico aponta o celular para o equipamento e cai direto na ficha.
              </figcaption>
            </figure>
            <figure className="vl-inv__item">
              <div className="vl-inv__media">
                <img src={imgPlanilha} alt="Importação de planilha com conferência das colunas" loading="lazy" />
              </div>
              <figcaption>
                <FileSpreadsheet aria-hidden="true" />
                <strong>Planilha de entrada.</strong> Traga o inventário que já existe e confira as colunas antes de importar.
              </figcaption>
            </figure>
          </div>

          <dl className="vl-facts" data-sc-in data-sc-stagger="80">
            <div>
              <dt>Perfis de acesso</dt>
              <dd data-sc-count="0 4">4</dd>
            </div>
            <div>
              <dt>Níveis de atendimento</dt>
              <dd>N1 a N3</dd>
            </div>
            <div>
              <dt>Canais de alerta</dt>
              <dd data-sc-count="0 4">4</dd>
            </div>
            <div>
              <dt>Unidades por rack</dt>
              <dd data-sc-count="0 42">42U</dd>
            </div>
          </dl>
        </div>
      </section>

      {/* ATO 6 · Fechamento */}
      <section className="vl-close" data-sc-act="flow" data-sc-drift="#06251b" aria-labelledby="vl-close-title">
        <div className="sc-wrap vl-close__inner">
          <h2 id="vl-close-title" className="sc-display sc-display--lg" data-sc-in>
            Abra o próximo chamado já sabendo onde está o problema.
          </h2>
          <a className="vl-btn vl-btn--primary vl-btn--lg" href="/" data-sc-in>
            Entrar no Vértice ITSM <ArrowRight aria-hidden="true" />
          </a>
          <p className="vl-close__note">Imagens: capturas reais do sistema com dados de demonstração.</p>
        </div>
      </section>
    </main>
  );
}
