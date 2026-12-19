import {
  AlertCircle,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  CopyX,
  FileMinus2,
  FilePlus2,
  FolderOutput,
  GitCompareArrows,
} from 'lucide-react';
import type {
  ChangeCategory,
  DealStatus,
  DocumentStatus,
  FindingType,
  RecordKind,
  Severity,
  SpecStatus,
  TdpRowStatus,
} from '../types/audit';
import {
  getCategoryLabel,
  getFindingTypeLabel,
  getSeverityLabel,
  getStatusLabel,
} from '../utils/auditMetrics';

export function DealStatusIndicator({ status }: { status: DealStatus }) {
  if (status === 'nao_conforme') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B91C1C] whitespace-nowrap">
        <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        {getStatusLabel(status)}
      </span>
    );
  }
  if (status === 'atencao') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B45309] whitespace-nowrap">
        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        {getStatusLabel(status)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D] whitespace-nowrap">
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      {getStatusLabel(status)}
    </span>
  );
}

export function FindingTypeLabel({ type }: { type: FindingType }) {
  if (type === 'divergente') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B45309] whitespace-nowrap">
        <GitCompareArrows className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        {getFindingTypeLabel(type)}
      </span>
    );
  }
  if (type === 'novo') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0369A1] whitespace-nowrap">
        <FilePlus2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        {getFindingTypeLabel(type)}
      </span>
    );
  }
  if (type === 'faltante') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B91C1C] whitespace-nowrap">
        <FileMinus2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        {getFindingTypeLabel(type)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D] whitespace-nowrap">
      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      {getFindingTypeLabel(type)}
    </span>
  );
}

export function RecordKindText({ kind, code }: { kind: RecordKind; code: string }) {
  const color =
    kind === 'Adicional'
      ? 'text-[#B91C1C]'
      : kind === 'RNC'
        ? 'text-[#B45309]'
        : kind === 'TQ'
          ? 'text-[#1D4ED8]'
          : 'text-[#64748B]';
  return (
    <span className={`font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${color}`}>
      {code} · {kind}
    </span>
  );
}

export function CategoryText({ category }: { category: ChangeCategory }) {
  return <span className="text-xs text-[#475569] whitespace-nowrap">{getCategoryLabel(category)}</span>;
}

export function SeverityText({ severity }: { severity: Severity }) {
  const colorClass =
    severity === 'critica'
      ? 'text-[#B91C1C] font-semibold'
      : severity === 'alta'
        ? 'text-[#B45309] font-medium'
        : severity === 'media'
          ? 'text-[#334155] font-medium'
          : 'text-[#64748B] font-normal';
  return <span className={`text-xs whitespace-nowrap ${colorClass}`}>{getSeverityLabel(severity)}</span>;
}

export function DocStatusText({ status }: { status: DocumentStatus }) {
  switch (status) {
    case 'faltante':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B91C1C] whitespace-nowrap">
          <FileMinus2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Faltante
        </span>
      );
    case 'alterado':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B45309] whitespace-nowrap">
          <GitCompareArrows className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Revisado
        </span>
      );
    case 'novo':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#0369A1] whitespace-nowrap">
          <FilePlus2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Novo
        </span>
      );
    case 'obsoleto':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#64748B] whitespace-nowrap">
          <Archive className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Obsoleto
        </span>
      );
    case 'duplicado':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B45309] whitespace-nowrap">
          <CopyX className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Duplicado
        </span>
      );
    case 'fora_escopo':
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#475569] whitespace-nowrap">
          <FolderOutput className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Fora de escopo
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D] whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Vigente
        </span>
      );
  }
}

export function TdpStatusText({ status }: { status: TdpRowStatus }) {
  const cls =
    status === 'Liberado'
      ? 'text-[#15803D]'
      : status === 'Adicional de escopo'
        ? 'text-[#B91C1C]'
        : status === 'Aguardando TQ'
          ? 'text-[#1D4ED8]'
          : status === 'Em análise'
            ? 'text-[#B45309]'
            : 'text-[#64748B]';
  return <span className={`text-xs font-medium whitespace-nowrap ${cls}`}>{status}</span>;
}

export function SpecStatusText({ status }: { status: SpecStatus }) {
  switch (status) {
    case 'atendido':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#15803D] whitespace-nowrap">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Atendido
        </span>
      );
    case 'nao_atendido':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B91C1C] whitespace-nowrap">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Não atendido
        </span>
      );
    case 'parcial':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B45309] whitespace-nowrap">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Parcial
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#64748B] whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Pendente
        </span>
      );
  }
}
