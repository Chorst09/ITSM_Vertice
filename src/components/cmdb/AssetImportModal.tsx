import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Upload, X } from 'lucide-react';
import type { Asset, ClientCompany } from '../../types/itsm';
import {
  ASSET_CSV_COLUMNS,
  importRowToAssetFields,
  mapCsvToImportRows,
  parseCsv,
  type AssetImportRow,
} from '../../utils/assetLifecycle';

interface AssetImportModalProps {
  existingAssets: Asset[];
  clients: ClientCompany[];
  onClose: () => void;
  onImport: (rows: Array<Partial<Asset>>) => { created: number; updated: number };
}

function normalize(v: string): string {
  return v
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function downloadTemplate() {
  const header = ASSET_CSV_COLUMNS.map((c) => c.header).join(';');
  const example = [
    'NB-0420',
    'Notebook Financeiro 12',
    'Notebook',
    '',
    'Em Produção',
    'Em uso',
    'Tier 3',
    'Matriz · 3º andar',
    'Maria Souza',
    '10.0.20.42',
    'nb-fin-12',
    'Windows 11 Pro',
    'Dell Latitude 5440',
    'BR5440X12',
    'Dell Brasil',
    'NF 004512',
    '15/03/2026',
    '6890,00',
    '36',
    '15/03/2029',
    '0',
  ].join(';');
  const blob = new Blob([`\uFEFF${header}\r\n${example}\r\n`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'modelo-importacao-ativos.csv';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AssetImportModal({ existingAssets, clients, onClose, onImport }: AssetImportModalProps) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [parsed, setParsed] = useState<{ rows: AssetImportRow[]; unknownHeaders: string[] } | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [result, setResult] = useState<{ created: number; updated: number } | null>(null);

  const existingTags = useMemo(() => new Set(existingAssets.map((a) => a.tag.trim().toLowerCase())), [existingAssets]);

  const resolveClientId = (name: string): string | null => {
    const n = normalize(name);
    if (!n) return null;
    const match = clients.find((c) => normalize(c.name) === n || normalize(c.code ?? '') === n);
    return match?.id ?? null;
  };

  const rowsWithClientCheck = useMemo(() => {
    if (!parsed) return [];
    return parsed.rows.map((r) => {
      const errors = [...r.errors];
      if (r.values['client'] && !resolveClientId(r.values['client'])) {
        errors.push(`Cliente "${r.values['client']}" não encontrado`);
      }
      return { ...r, errors };
    });
    // resolveClientId depende só de clients
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parsed, clients]);

  const validRows = rowsWithClientCheck.filter((r) => r.errors.length === 0);
  const invalidRows = rowsWithClientCheck.filter((r) => r.errors.length > 0);
  const toUpdate = validRows.filter((r) => existingTags.has(r.values['tag'].trim().toLowerCase())).length;
  const toCreate = validRows.length - toUpdate;

  const handleFile = async (file: File) => {
    setReadError(null);
    setResult(null);
    setFileName(file.name);
    if (!/\.(csv|txt)$/i.test(file.name)) {
      setParsed(null);
      setReadError('Envie um arquivo .csv. No Excel, use "Salvar como" e escolha CSV (separado por ponto e vírgula).');
      return;
    }
    try {
      const buf = await file.arrayBuffer();
      let text = new TextDecoder('utf-8').decode(buf);
      // Planilhas antigas do Excel salvam em Windows-1252.
      if (text.includes('\uFFFD')) text = new TextDecoder('windows-1252').decode(buf);
      const mapped = mapCsvToImportRows(parseCsv(text));
      if (mapped.rows.length === 0) {
        setParsed(null);
        setReadError('A planilha está vazia ou só tem o cabeçalho.');
        return;
      }
      if (!Object.keys(mapped.rows[0].values).includes('tag')) {
        setParsed(null);
        setReadError('Não encontrei a coluna "Tag". Baixe o modelo para ver os nomes de coluna aceitos.');
        return;
      }
      setParsed(mapped);
    } catch {
      setParsed(null);
      setReadError('Não consegui ler o arquivo.');
    }
  };

  const confirmImport = () => {
    const fields = validRows.map((r) => importRowToAssetFields(r.values, resolveClientId));
    setResult(onImport(fields));
  };

  const previewCols = ['tag', 'name', 'type', 'client', 'lifecycleStage', 'purchaseDate', 'acquisitionCostBrl', 'warrantyUntil'];
  const headerFor = (key: string) => ASSET_CSV_COLUMNS.find((c) => c.key === key)?.header ?? key;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Importar planilha de ativos">
      <button type="button" aria-label="Fechar" onClick={onClose} className="absolute inset-0 bg-slate-900/40 dark:bg-black/60" />
      <div className="relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-[#2B3820] dark:bg-[#141C0E]">
        <header className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-[#2B3820]">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Importar planilha de ativos</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">CSV do Excel ou Google Planilhas. Ativos com a mesma tag são atualizados, os demais são criados.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-white/5">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {result ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center">
              <CheckCircle2 className="h-8 w-8 text-emerald-600" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">Importação concluída</p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {result.created} ativo(s) criado(s) e {result.updated} atualizado(s). Cada um tem o registro no histórico.
              </p>
              <button type="button" onClick={onClose} className="mt-3 inline-flex h-9 items-center rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700">
                Ver inventário
              </button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".csv,text/csv,.txt"
                  className="sr-only"
                  aria-label="Arquivo CSV"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) void handleFile(f);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Escolher arquivo
                </button>
                <button
                  type="button"
                  onClick={downloadTemplate}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-[#2B3820] dark:text-slate-200 dark:hover:bg-white/5"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar modelo
                </button>
                {fileName && (
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    {fileName}
                  </span>
                )}
              </div>

              {!parsed && !readError && (
                <div className="rounded-xl border border-dashed border-slate-300 px-4 py-8 text-center text-xs text-slate-500 dark:border-[#2B3820] dark:text-slate-400">
                  Colunas obrigatórias: <strong>Tag</strong> e <strong>Nome</strong>. As demais são opcionais: {ASSET_CSV_COLUMNS.slice(2).map((c) => c.header).join(', ')}. Datas em DD/MM/AAAA.
                </div>
              )}

              {readError && (
                <p className="flex items-start gap-2 rounded-lg bg-rose-50 px-3 py-2.5 text-xs text-rose-800 dark:bg-rose-500/10 dark:text-rose-200">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {readError}
                </p>
              )}

              {parsed && (
                <>
                  <div className="flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 font-semibold text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200">{toCreate} novo(s)</span>
                    <span className="rounded-full bg-sky-50 px-2.5 py-1 font-semibold text-sky-800 dark:bg-sky-500/10 dark:text-sky-200">{toUpdate} atualização(ões)</span>
                    {invalidRows.length > 0 && (
                      <span className="rounded-full bg-rose-50 px-2.5 py-1 font-semibold text-rose-800 dark:bg-rose-500/10 dark:text-rose-200">{invalidRows.length} com erro (serão ignoradas)</span>
                    )}
                  </div>
                  {parsed.unknownHeaders.length > 0 && (
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">Colunas ignoradas: {parsed.unknownHeaders.join(', ')}</p>
                  )}
                  <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#2B3820]">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-slate-50 text-slate-500 dark:bg-white/[0.02] dark:text-slate-400">
                        <tr>
                          <th className="px-2.5 py-2 font-semibold">Linha</th>
                          <th className="px-2.5 py-2 font-semibold">Ação</th>
                          {previewCols.map((k) => (
                            <th key={k} className="whitespace-nowrap px-2.5 py-2 font-semibold">
                              {headerFor(k)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700 dark:divide-[#2B3820] dark:text-slate-200">
                        {rowsWithClientCheck.slice(0, 100).map((r) => {
                          const isUpdate = r.values['tag'] && existingTags.has(r.values['tag'].trim().toLowerCase());
                          return (
                            <tr key={r.line} className={r.errors.length ? 'bg-rose-50/60 dark:bg-rose-500/5' : ''}>
                              <td className="px-2.5 py-1.5 tabular-nums text-slate-500">{r.line}</td>
                              <td className="whitespace-nowrap px-2.5 py-1.5">
                                {r.errors.length ? (
                                  <span className="font-semibold text-rose-700 dark:text-rose-300" title={r.errors.join('; ')}>
                                    {r.errors[0]}
                                    {r.errors.length > 1 ? ` (+${r.errors.length - 1})` : ''}
                                  </span>
                                ) : isUpdate ? (
                                  <span className="text-sky-700 dark:text-sky-300">Atualizar</span>
                                ) : (
                                  <span className="text-emerald-700 dark:text-emerald-300">Criar</span>
                                )}
                              </td>
                              {previewCols.map((k) => (
                                <td key={k} className="max-w-[180px] truncate px-2.5 py-1.5">
                                  {r.values[k] || <span className="text-slate-400">—</span>}
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  {rowsWithClientCheck.length > 100 && (
                    <p className="text-[11px] text-slate-500">Prévia das 100 primeiras de {rowsWithClientCheck.length} linhas.</p>
                  )}
                </>
              )}
            </>
          )}
        </div>

        {!result && (
          <footer className="flex items-center justify-end gap-2 border-t border-slate-200 px-5 py-3.5 dark:border-[#2B3820]">
            <button type="button" onClick={onClose} className="inline-flex h-9 items-center rounded-lg px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/5">
              Cancelar
            </button>
            <button
              type="button"
              disabled={validRows.length === 0}
              onClick={confirmImport}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Importar {validRows.length > 0 ? `${validRows.length} linha(s)` : ''}
            </button>
          </footer>
        )}
      </div>
    </div>
  );
}
