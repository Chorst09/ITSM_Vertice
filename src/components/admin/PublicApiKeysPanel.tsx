import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Copy,
  KeyRound,
  Loader2,
  Plus,
  ShieldOff,
  X,
} from 'lucide-react';
import { useItsm } from '../../context/ItsmContext';
import { authFetch } from '../../utils/authToken';
import { getAccessibleClients, isMasterRole } from '../../utils/rbac';

interface ApiKeyView {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  clientId: string | null;
  createdAt: string;
  createdByName: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

interface ScopeOption {
  id: string;
  label: string;
}

const DEFAULT_SCOPES = ['tickets:read', 'tickets:write'];

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

const inputClass =
  'w-full rounded-lg border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#101A1F] px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-emerald-500/40';

export function PublicApiKeysPanel({
  onFeedback,
  onError,
}: {
  onFeedback: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const { state, activeUser } = useItsm();
  const isMaster = isMasterRole(activeUser.role);
  const accessibleClients = useMemo(
    () => getAccessibleClients(activeUser, state.clients),
    [activeUser, state.clients]
  );
  const clientName = (id: string | null) =>
    id ? state.clients.find((c) => c.id === id)?.name ?? id : 'Todas as empresas';

  const [keys, setKeys] = useState<ApiKeyView[]>([]);
  const [scopeOptions, setScopeOptions] = useState<ScopeOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(DEFAULT_SCOPES);
  const [clientId, setClientId] = useState<string>('');
  const [expiresAt, setExpiresAt] = useState('');
  const [saving, setSaving] = useState(false);
  const [newToken, setNewToken] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [showRevoked, setShowRevoked] = useState(false);

  const apiBase =
    typeof window !== 'undefined' ? `${window.location.origin}/api/v1` : '/api/v1';

  // O pai recria os callbacks a cada render; a ref evita recarregar em loop.
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/api-keys');
      const data = (await res.json()) as {
        keys?: ApiKeyView[];
        scopes?: ScopeOption[];
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Falha ao carregar chaves.');
      setKeys(data.keys ?? []);
      setScopeOptions(data.scopes ?? []);
    } catch (err) {
      onErrorRef.current(err instanceof Error ? err.message : 'Falha ao carregar chaves.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openForm = () => {
    setName('');
    setScopes(DEFAULT_SCOPES);
    setClientId(isMaster ? '' : accessibleClients[0]?.id ?? activeUser.clientId ?? '');
    setExpiresAt('');
    setFormOpen(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await authFetch('/api/api-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          scopes,
          clientId: clientId || null,
          expiresAt: expiresAt ? new Date(`${expiresAt}T23:59:59`).toISOString() : null,
        }),
      });
      const data = (await res.json()) as { token?: string; key?: ApiKeyView; error?: string };
      if (!res.ok || !data.token || !data.key) {
        throw new Error(data.error || 'Não foi possível criar a chave.');
      }
      setNewToken({ name: data.key.name, token: data.token });
      setCopied(false);
      setFormOpen(false);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Não foi possível criar a chave.');
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = async (key: ApiKeyView) => {
    try {
      const res = await authFetch(`/api/api-keys/${encodeURIComponent(key.id)}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Falha ao revogar.');
      onFeedback(`Chave "${key.name}" revogada. Sistemas que a usavam deixam de ter acesso.`);
      setConfirmRevokeId(null);
      await load();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Falha ao revogar.');
    }
  };

  const copyToken = async () => {
    if (!newToken) return;
    try {
      await navigator.clipboard.writeText(newToken.token);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  const visibleKeys = keys.filter((k) => showRevoked || !k.revokedAt);
  const revokedCount = keys.filter((k) => k.revokedAt).length;

  return (
    <section className="rounded-xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-emerald-50 dark:bg-emerald-500/10 p-2">
            <KeyRound className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              API pública
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-2xl">
              Outros sistemas (ERP, CRM, monitoramento, portais) podem abrir e acompanhar
              chamados e consultar ativos pela API REST em{' '}
              <code className="rounded bg-slate-100 dark:bg-[#101A1F] px-1">{apiBase}</code>.
              Crie uma chave para cada sistema e revogue quando ele deixar de usar.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href="/api/v1/docs"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-[#18262C] bg-slate-50 dark:bg-[#101A1F] px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#152229]"
          >
            <BookOpen className="w-3.5 h-3.5" />
            Documentação
          </a>
          <button
            type="button"
            onClick={openForm}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            Nova chave
          </button>
        </div>
      </div>

      {newToken && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 p-4 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-300">
              Chave "{newToken.name}" criada. Copie agora: ela não será mostrada de novo.
            </p>
            <button
              type="button"
              aria-label="Fechar"
              onClick={() => setNewToken(null)}
              className="text-emerald-700 dark:text-emerald-300 hover:opacity-70"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code className="flex-1 min-w-0 break-all rounded-md bg-white dark:bg-[#0B1216] border border-emerald-200 dark:border-emerald-500/30 px-3 py-2 text-xs text-slate-800 dark:text-slate-100">
              {newToken.token}
            </code>
            <button
              type="button"
              onClick={copyToken}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-2 text-xs font-semibold text-white"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copiada' : 'Copiar'}
            </button>
          </div>
          <p className="text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
            Use no cabeçalho <code>Authorization: Bearer &lt;chave&gt;</code>.
          </p>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin" /> Carregando chaves…
        </div>
      ) : visibleKeys.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">
          Nenhuma chave ativa. Crie uma para o primeiro sistema que vai se integrar.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 dark:text-slate-400 border-b border-slate-100 dark:border-[#18262C]">
                <th className="py-2 pr-3 font-medium">Nome</th>
                <th className="py-2 pr-3 font-medium">Chave</th>
                <th className="py-2 pr-3 font-medium">Empresa</th>
                <th className="py-2 pr-3 font-medium">Permissões</th>
                <th className="py-2 pr-3 font-medium">Último uso</th>
                <th className="py-2 pr-3 font-medium">Validade</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {visibleKeys.map((k) => (
                <tr
                  key={k.id}
                  className={`border-b border-slate-100 dark:border-[#18262C] ${k.revokedAt ? 'opacity-50' : ''}`}
                >
                  <td className="py-2 pr-3">
                    <div className="font-medium text-slate-900 dark:text-slate-100">{k.name}</div>
                    <div className="text-[11px] text-slate-400">
                      por {k.createdByName} em {formatDate(k.createdAt)}
                    </div>
                  </td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {k.prefix}
                  </td>
                  <td className="py-2 pr-3 text-slate-700 dark:text-slate-200">
                    {clientName(k.clientId)}
                  </td>
                  <td className="py-2 pr-3">
                    <div className="flex flex-wrap gap-1">
                      {k.scopes.map((s) => (
                        <span
                          key={s}
                          className="rounded bg-slate-100 dark:bg-[#101A1F] px-1.5 py-0.5 text-[10px] text-slate-600 dark:text-slate-300"
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">
                    {formatDate(k.lastUsedAt)}
                  </td>
                  <td className="py-2 pr-3 text-slate-600 dark:text-slate-300">
                    {k.revokedAt ? `Revogada ${formatDate(k.revokedAt)}` : k.expiresAt ? formatDate(k.expiresAt) : 'Sem validade'}
                  </td>
                  <td className="py-2 text-right whitespace-nowrap">
                    {!k.revokedAt &&
                      (confirmRevokeId === k.id ? (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleRevoke(k)}
                            className="rounded-md bg-rose-600 hover:bg-rose-500 px-2 py-1 text-[11px] font-semibold text-white"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeId(null)}
                            className="rounded-md px-2 py-1 text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-white"
                          >
                            Cancelar
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeId(k.id)}
                          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10"
                        >
                          <ShieldOff className="w-3.5 h-3.5" />
                          Revogar
                        </button>
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {revokedCount > 0 && (
        <button
          type="button"
          onClick={() => setShowRevoked((v) => !v)}
          className="text-[11px] text-slate-500 hover:text-slate-800 dark:hover:text-white"
        >
          {showRevoked ? 'Ocultar revogadas' : `Mostrar ${revokedCount} revogada(s)`}
        </button>
      )}

      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form
            onSubmit={handleCreate}
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-[#18262C] bg-white dark:bg-[#0B1216] shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                Nova chave de API
              </h3>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setFormOpen(false)}
                className="text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Nome (qual sistema vai usar)
              </span>
              <input
                className={inputClass}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex.: ERP Protheus, Zabbix, Portal do cliente"
                required
                minLength={3}
                maxLength={80}
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Empresa
              </span>
              <select
                className={inputClass}
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
              >
                {isMaster && <option value="">Todas as empresas</option>}
                {accessibleClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <span className="block text-[11px] text-slate-400">
                Limitada a uma empresa, a chave só vê essa empresa e as filiais, sem notas internas.
              </span>
            </label>

            <fieldset className="space-y-1">
              <legend className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Permissões
              </legend>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {scopeOptions.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={scopes.includes(s.id)}
                      onChange={(e) =>
                        setScopes((prev) =>
                          e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id)
                        )
                      }
                    />
                    {s.label} <code className="text-[10px] text-slate-400">{s.id}</code>
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                Validade (opcional)
              </span>
              <input
                type="date"
                className={inputClass}
                value={expiresAt}
                min={new Date().toISOString().slice(0, 10)}
                onChange={(e) => setExpiresAt(e.target.value)}
              />
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg px-3 py-2 text-xs text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#152229]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving || scopes.length === 0 || name.trim().length < 3}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Criar chave
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
