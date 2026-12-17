import React, { useState } from 'react';
import {
  Building2,
  Eye,
  EyeOff,
  Headphones,
  KeyRound,
  Lock,
  Mail,
  Moon,
  ShieldCheck,
  Sun,
  UserCheck,
} from 'lucide-react';
import { useItsm } from '../context/ItsmContext';

interface LoginScreenProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
}

export function LoginScreen({
  darkMode,
  onToggleDarkMode,
}: LoginScreenProps) {
  const {
    masterSetupRequired,
    loginWithCredentials,
    bootstrapMasterAccount,
  } = useItsm();

  // Modo Login padrão vs Configuração Inicial do Master
  const [preferLoginForm, setPreferLoginForm] = useState(false);
  const [setupName, setSetupName] = useState('Carlos Horst');
  const [setupEmail, setSetupEmail] = useState(
    'carlos.horst@doubletelecom.com.br'
  );
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirmPassword, setSetupConfirmPassword] = useState('');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const showingMasterSetup = masterSetupRequired && !preferLoginForm;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!email.trim() || !password) {
      setErrorMsg('Informe seu e-mail corporativo e senha.');
      return;
    }
    setSubmitting(true);
    const res = await loginWithCredentials(email.trim(), password);
    setSubmitting(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Não foi possível autenticar.');
    }
  };

  const handleBootstrapMaster = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!setupEmail.trim()) {
      setErrorMsg('Informe o e-mail do proprietário Master.');
      return;
    }
    if (setupPassword.length < 8) {
      setErrorMsg('A senha Master deve ter no mínimo 8 caracteres.');
      return;
    }
    if (setupPassword !== setupConfirmPassword) {
      setErrorMsg('A confirmação de senha não confere.');
      return;
    }
    setSubmitting(true);
    const res = await bootstrapMasterAccount({
      email: setupEmail.trim(),
      name: setupName.trim() || 'Carlos Horst',
      password: setupPassword,
    });
    setSubmitting(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Falha na configuração inicial Master.');
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#EEF4F6] text-slate-900 dark:bg-[#060A0D] dark:text-slate-100">
      {/* Barra superior discreta */}
      <header className="px-6 py-4 flex items-center justify-between border-b border-slate-200/80 dark:border-[#18262C] bg-white/85 dark:bg-[#080E11]/95 backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-[#34D399] to-[#059669] flex items-center justify-center text-white font-display font-bold text-sm shadow-[0_4px_12px_-4px_rgba(16,185,129,0.45)]">
            V
          </div>
          <div>
            <span className="font-display text-base font-bold tracking-tight text-slate-900 dark:text-white">
              Vértice ITSM
            </span>
            <span className="hidden sm:inline ml-2 text-xs text-slate-500 dark:text-slate-400">
              Central de Operações & Governança Multi-Empresa
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onToggleDarkMode}
          aria-label={darkMode ? 'Ativar modo claro' : 'Ativar modo escuro'}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          {darkMode ? (
            <>
              <Sun className="w-3.5 h-3.5 text-amber-400" />
              Claro
            </>
          ) : (
            <>
              <Moon className="w-3.5 h-3.5 text-sky-600" />
              Escuro
            </>
          )}
        </button>
      </header>

      {/* Conteúdo central */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-8">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* Painel de arquitetura RBAC e escopo multi-empresa */}
          <section className="lg:col-span-6 rounded-2xl border border-slate-200/90 dark:border-[#18262C] bg-white dark:bg-[#0B1216] p-6 sm:p-8 flex flex-col justify-between gap-6 shadow-sm">
            <div className="space-y-3">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                <ShieldCheck className="w-4 h-4" />
                Controle de Acesso Corporativo (RBAC)
              </div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white leading-tight">
                Acesso isolado por perfil, empresa Matriz e Filiais
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Cada sessão recebe permissões validadas no servidor de acordo com o vínculo organizacional do usuário autenticado.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-slate-50/80 dark:bg-slate-950/50 p-3.5 space-y-1">
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                  <KeyRound className="w-3.5 h-3.5 text-cyan-600 dark:text-cyan-400" />
                  Dono do Sistema (Master)
                </div>
                <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                  Visão global de todas as empresas, matrizes, filiais, administração geral e credenciais.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-slate-50/80 dark:bg-slate-950/50 p-3.5 space-y-1">
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                  <Building2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Administrador (Matriz & Filiais)
                </div>
                <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                  Gerencia exclusivamente sua empresa Matriz, suas Filiais vinculadas, contratos e usuários.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-slate-50/80 dark:bg-slate-950/50 p-3.5 space-y-1">
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                  <Headphones className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                  Usuário Técnico
                </div>
                <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                  Abertura e atendimento de chamados, monitoramento de ativos, CMDB, mudanças e base técnica.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800/90 bg-slate-50/80 dark:bg-slate-950/50 p-3.5 space-y-1">
                <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-white">
                  <UserCheck className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400" />
                  Cliente / Solicitante
                </div>
                <p className="text-slate-500 dark:text-slate-400 leading-relaxed">
                  Portal exclusivo para abrir chamados no catálogo, acompanhar prazos de SLA e avaliar CSAT.
                </p>
              </div>
            </div>
          </section>

          {/* Card de Login / Configuração Inicial Master */}
          <section className="lg:col-span-6 rounded-2xl border border-slate-200/90 dark:border-[#18262C] bg-white dark:bg-[#0B1216] p-6 sm:p-8 flex flex-col justify-center shadow-lg">
            {masterSetupRequired && (
              <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-950/60 p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setPreferLoginForm(false);
                    setErrorMsg('');
                  }}
                  className={`rounded-lg py-2 px-3 transition-colors ${
                    !preferLoginForm
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Primeiro Acesso Master
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPreferLoginForm(true);
                    setErrorMsg('');
                  }}
                  className={`rounded-lg py-2 px-3 transition-colors ${
                    preferLoginForm
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  Entrar com E-mail e Senha
                </button>
              </div>
            )}

            {showingMasterSetup ? (
              <form onSubmit={handleBootstrapMaster} className="space-y-5">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-cyan-600 dark:text-cyan-400">
                    Primeiro Acesso da Plataforma
                  </div>
                  <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                    Configuração Inicial · Acesso Master
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Defina a senha do proprietário do sistema. Após o primeiro acesso, este assistente será bloqueado e novos usuários receberão senhas pelo painel administrativo.
                  </p>
                </div>

                {errorMsg && (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300"
                  >
                    {errorMsg}
                  </div>
                )}

                <div className="space-y-3.5">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Nome do Proprietário (Master)
                    </span>
                    <input
                      type="text"
                      required
                      value={setupName}
                      onChange={(e) => setSetupName(e.target.value)}
                      placeholder="Nome completo"
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:outline-none"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      E-mail Master
                    </span>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                      <input
                        type="email"
                        required
                        value={setupEmail}
                        onChange={(e) => setSetupEmail(e.target.value)}
                        placeholder="carlos.horst@doubletelecom.com.br"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 pl-10 pr-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Senha Master (mínimo 8 caracteres)
                    </span>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={setupPassword}
                        onChange={(e) => setSetupPassword(e.target.value)}
                        placeholder="Crie uma senha forte"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 pl-10 pr-10 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                        className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Confirmar Senha Master
                    </span>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={8}
                        value={setupConfirmPassword}
                        onChange={(e) => setSetupConfirmPassword(e.target.value)}
                        placeholder="Repita a senha"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 pl-10 pr-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-xl bg-[#10B981] hover:bg-[#059669] px-4 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-50 shadow-[0_4px_14px_-4px_rgba(16,185,129,0.5)]"
                >
                  {submitting
                    ? 'Configurando Acesso Master...'
                    : 'Definir Senha Master e Acessar Sistema'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleLogin} className="space-y-5">
                <div className="space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-sky-600 dark:text-cyan-400">
                    Autenticação Segura
                  </div>
                  <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                    Entrar no Vértice ITSM
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Informe seu e-mail corporativo e senha cadastrados para acessar o workspace.
                  </p>
                </div>

                {errorMsg && (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300"
                  >
                    {errorMsg}
                  </div>
                )}

                <div className="space-y-3.5">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      E-mail corporativo
                    </span>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                      <input
                        type="email"
                        required
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="nome@empresa.com.br"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 pl-10 pr-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:outline-none"
                      />
                    </div>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Senha de acesso
                    </span>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-3 pointer-events-none" />
                      <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Digite sua senha"
                        className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950 pl-10 pr-10 py-2.5 text-sm text-slate-900 dark:text-slate-100 focus:border-sky-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                        className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-xl bg-[#10B981] hover:bg-[#059669] px-4 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-50 shadow-[0_4px_14px_-4px_rgba(16,185,129,0.5)]"
                >
                  {submitting ? 'Autenticando...' : 'Entrar no Sistema'}
                </button>

                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
                  Caso seu usuário ainda não possua senha configurada, solicite ao Dono do Sistema (Master) ou ao Administrador da sua empresa no módulo de Administração.
                </p>
              </form>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
