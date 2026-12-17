import React, { useEffect, useRef } from 'react';
import { ArrowRight, Building2, Headphones, KeyRound, ShieldCheck, UserCheck } from 'lucide-react';
import salaImg from '../../assets/landing/sala3d.webp';

const ROLES = [
  { icon: KeyRound, name: 'Master', hint: 'todas as empresas', color: 'text-cyan-300' },
  { icon: Building2, name: 'Administrador', hint: 'matriz e filiais', color: 'text-emerald-300' },
  { icon: Headphones, name: 'Técnico', hint: 'chamados e ativos', color: 'text-amber-300' },
  { icon: UserCheck, name: 'Cliente', hint: 'portal e SLA', color: 'text-indigo-300' },
];

/**
 * Painel de abertura da tela de login, em camadas (método scroll-craft):
 * grade ao fundo, sala 3D real no meio e fichas de status à frente, cada
 * plano reagindo ao ponteiro numa velocidade diferente. Com movimento
 * reduzido ou toque, fica parado e continua completo.
 */
export function LoginHeroPanel() {
  const rootRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!fine.matches || reduce.matches) return;

    let raf = 0;
    let tx = 0;
    let ty = 0;
    let x = 0;
    let y = 0;
    const step = () => {
      x += (tx - x) * 0.08;
      y += (ty - y) * 0.08;
      el.style.setProperty('--px', x.toFixed(4));
      el.style.setProperty('--py', y.toFixed(4));
      raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.0005 ? requestAnimationFrame(step) : 0;
    };
    const kick = () => {
      if (!raf) raf = requestAnimationFrame(step);
    };
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width - 0.5) * 2;
      ty = ((e.clientY - r.top) / r.height - 0.5) * 2;
      kick();
    };
    const onLeave = () => {
      tx = 0;
      ty = 0;
      kick();
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  const plane = (depth: number): React.CSSProperties => ({
    transform: `translate3d(calc(var(--px, 0) * ${depth}px), calc(var(--py, 0) * ${depth * 0.6}px), 0)`,
  });

  return (
    <section
      ref={rootRef}
      className="relative isolate overflow-hidden rounded-2xl border border-[#18262C] bg-[#070c0e] text-white shadow-lg min-h-[300px] sm:min-h-[420px] lg:min-h-[560px] flex flex-col justify-between"
    >
      {/* Plano 1: grade e brilho */}
      <div
        aria-hidden="true"
        className="absolute -inset-10 -z-10 opacity-60"
        style={{
          ...plane(-6),
          backgroundImage:
            'linear-gradient(rgba(238,243,241,0.07) 1px, transparent 1px), linear-gradient(90deg, rgba(238,243,241,0.07) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
          maskImage: 'radial-gradient(ellipse 80% 70% at 70% 60%, #000 25%, transparent 75%)',
        }}
      />
      <div
        aria-hidden="true"
        className="absolute -right-32 -bottom-32 -z-10 h-[28rem] w-[28rem] rounded-full"
        style={{ background: 'radial-gradient(circle, rgba(16,185,129,0.22), rgba(34,211,238,0.06) 45%, transparent 70%)' }}
      />

      {/* Plano 2: a sala 3D real */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -z-10 right-[-22%] bottom-[-6%] w-[92%] sm:right-[-14%] sm:w-[80%] lg:bottom-[14%]"
        style={{ ...plane(14), perspective: '1200px' }}
      >
        <div
          className="overflow-hidden rounded-xl border border-cyan-400/30 shadow-[0_40px_90px_-30px_rgba(0,0,0,0.95)]"
          style={{ transform: 'rotateY(-16deg) rotateX(5deg)' }}
        >
          <img src={salaImg} alt="" className="block w-full h-auto" width={1107} height={797} decoding="async" />
        </div>
      </div>
      {/* Escurece o lado do texto para manter o contraste */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10"
        style={{ background: 'linear-gradient(100deg, #070c0e 30%, rgba(7,12,14,0.75) 52%, rgba(7,12,14,0) 75%)' }}
      />

      {/* Plano 3: fichas de status, à frente */}
      <div
        aria-hidden="true"
        className="hidden sm:flex absolute right-[5%] top-[50%] lg:top-[47%] items-center gap-2 rounded-lg border border-cyan-400/30 bg-[#061229]/95 px-3 py-1.5 font-mono text-[11px] shadow-xl"
        style={plane(30)}
      >
        <span className="h-2 w-2 rounded-full bg-red-400 shadow-[0_0_8px_#f87171]" />
        DB-PG-PROD01 · RACK-B2 U21
      </div>
      <div
        aria-hidden="true"
        className="hidden sm:flex absolute right-[38%] top-[80%] lg:top-[76%] items-center gap-2 rounded-lg border border-cyan-400/30 bg-[#061229]/95 px-3 py-1.5 font-mono text-[11px] shadow-xl"
        style={plane(44)}
      >
        <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
        SLA no prazo · P2
      </div>

      {/* Texto */}
      <div className="relative p-6 sm:p-8 max-w-[22rem] space-y-3">
        <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-400">
          <ShieldCheck className="w-4 h-4" />
          Acesso por perfil e por empresa
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight leading-[1.05]">
          Do alerta à resolução, numa só tela.
        </h1>
        <p className="text-sm text-slate-300 leading-relaxed">
          Chamados com SLA, ativos em racks 3D, monitoramento e mudanças. Cada sessão recebe só o que o seu perfil permite, validado no servidor.
        </p>
        <a
          href="/produto"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-300 hover:text-emerald-200"
        >
          Conheça o produto <ArrowRight className="w-3.5 h-3.5" />
        </a>
      </div>

      {/* Perfis de acesso */}
      <ul className="relative grid grid-cols-2 sm:grid-cols-4 gap-px border-t border-white/10 bg-white/5 text-xs" aria-label="Perfis de acesso">
        {ROLES.map(({ icon: Icon, name, hint, color }) => (
          <li key={name} className="bg-[#070c0e]/90 px-4 py-3">
            <div className="flex items-center gap-1.5 font-semibold">
              <Icon className={`w-3.5 h-3.5 shrink-0 ${color}`} aria-hidden="true" />
              {name}
            </div>
            <p className="mt-0.5 text-slate-400">{hint}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
