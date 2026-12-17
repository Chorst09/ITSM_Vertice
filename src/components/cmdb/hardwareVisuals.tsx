import React, { useState } from 'react';
import {
  Cloud,
  Cpu,
  Database,
  HardDrive,
  Laptop,
  Monitor,
  Printer,
  Router,
  Server,
  Shield,
  Tablet,
  Wifi,
} from 'lucide-react';
import type { AssetType } from '../../types/itsm';
import hwServerImg from '../../assets/images/hw_server_node_1797427059513.jpg';
import hwSwitchImg from '../../assets/images/hw_switch_core_1797427059773.jpg';
import hwRackImg from '../../assets/images/hw_datacenter_rack_1797427061689.jpg';
import hwFirewallImg from '../../assets/images/hw_firewall_appliance_1797427059700.jpg';
import hwStorageImg from '../../assets/images/hw_storage_array_1797427060105.jpg';
import hwEndpointWifiImg from '../../assets/images/hw_endpoint_wifi_1797427060656.jpg';

export const HARDWARE_RACK_IMAGE = hwRackImg;

export interface HardwareVisualMeta {
  src: string | null;
  alt: string;
  label: string;
  accentHex: string;
}

export function getHardwareVisualMeta(type: AssetType): HardwareVisualMeta {
  switch (type) {
    case 'server':
      return {
        src: hwServerImg,
        alt: 'Servidor corporativo 2U em rack de datacenter',
        label: 'Servidor 2U',
        accentHex: '#10B981',
      };
    case 'switch':
    case 'network':
      return {
        src: hwSwitchImg,
        alt: 'Switch óptico corporativo de alta densidade SFP28',
        label: 'Switch Core/ToR',
        accentHex: '#14B8A6',
      };
    case 'firewall':
      return {
        src: hwFirewallImg,
        alt: 'Firewall corporativo NGFW de perímetro',
        label: 'Firewall NGFW',
        accentHex: '#F43F5E',
      };
    case 'storage':
      return {
        src: hwStorageImg,
        alt: 'Storage Array SAN NVMe all-flash',
        label: 'Storage NVMe',
        accentHex: '#6366F1',
      };
    case 'access_point':
    case 'desktop':
    case 'notebook':
    case 'workstation':
    case 'monitor':
      return {
        src: hwEndpointWifiImg,
        alt: 'Equipamento de borda Wi-Fi 6E e estação corporativa',
        label:
          type === 'access_point'
            ? 'Access Point Wi-Fi'
            : type === 'monitor'
              ? 'Display Corporativo'
              : 'Estação / Endpoint',
        accentHex: '#22D3EE',
      };
    case 'database':
      return {
        src: null,
        alt: 'Instância de banco de dados corporativo',
        label: 'Banco de Dados',
        accentHex: '#F59E0B',
      };
    case 'cloud':
      return {
        src: null,
        alt: 'Serviço ou cluster em nuvem privada/pública',
        label: 'Nuvem / Cluster',
        accentHex: '#38BDF8',
      };
    case 'software':
      return {
        src: null,
        alt: 'Aplicação ou serviço de negócio',
        label: 'Aplicação',
        accentHex: '#34D399',
      };
    case 'printer':
      return {
        src: null,
        alt: 'Impressora multifuncional corporativa',
        label: 'Impressora',
        accentHex: '#FB923C',
      };
    case 'tablet':
      return {
        src: null,
        alt: 'Tablet operacional corporativo',
        label: 'Tablet',
        accentHex: '#A855F7',
      };
    default:
      return {
        src: hwServerImg,
        alt: 'Ativo de infraestrutura CMDB',
        label: 'Infraestrutura',
        accentHex: '#10B981',
      };
  }
}

function renderFallbackSvgIcon(type: AssetType, className = 'w-5 h-5') {
  switch (type) {
    case 'server':
      return <Server className={className} />;
    case 'switch':
    case 'network':
      return <Router className={className} />;
    case 'firewall':
      return <Shield className={className} />;
    case 'storage':
      return <HardDrive className={className} />;
    case 'access_point':
      return <Wifi className={className} />;
    case 'database':
      return <Database className={className} />;
    case 'cloud':
      return <Cloud className={className} />;
    case 'software':
      return <Cpu className={className} />;
    case 'printer':
      return <Printer className={className} />;
    case 'tablet':
      return <Tablet className={className} />;
    case 'desktop':
    case 'monitor':
      return <Monitor className={className} />;
    case 'notebook':
    case 'workstation':
      return <Laptop className={className} />;
    default:
      return <Server className={className} />;
  }
}

export function HardwareVisualThumbnail({
  type,
  title,
  size = 'md',
  impactState = 'normal',
  className = '',
}: {
  type: AssetType;
  title?: string;
  size?: 'sm' | 'md' | 'lg';
  impactState?: 'normal' | 'selected' | 'impacted' | 'incident';
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const meta = getHardwareVisualMeta(type);

  const dims =
    size === 'sm'
      ? 'w-11 h-9 rounded-lg'
      : size === 'lg'
        ? 'w-20 h-16 rounded-xl'
        : 'w-14 h-11 rounded-lg';

  const borderTone =
    impactState === 'impacted' || impactState === 'incident'
      ? 'border-rose-500/70'
      : impactState === 'selected'
        ? 'border-[#10B981]'
        : 'border-slate-300/80 dark:border-[#22353D]';

  if (!meta.src || imgFailed) {
    return (
      <div
        className={`${dims} relative shrink-0 overflow-hidden border ${borderTone} bg-gradient-to-br from-slate-900 via-[#0B1216] to-[#101A1F] flex flex-col items-center justify-center text-slate-200 ${className}`}
        title={title ?? meta.label}
      >
        <div
          className="absolute inset-0 opacity-20"
          style={{
            background: `radial-gradient(circle at 30% 25%, ${meta.accentHex}, transparent 70%)`,
          }}
        />
        <span className="relative z-10" style={{ color: meta.accentHex }}>
          {renderFallbackSvgIcon(type, size === 'lg' ? 'w-6 h-6' : 'w-4 h-4')}
        </span>
      </div>
    );
  }

  return (
    <div
      className={`${dims} relative shrink-0 overflow-hidden border ${borderTone} bg-[#080E11] ${className}`}
      title={title ?? meta.label}
    >
      <img
        src={meta.src}
        alt={meta.alt}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="w-full h-full object-cover object-center"
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-[#060A0D]/60 via-transparent to-transparent" />
    </div>
  );
}

export function RackCabinetThumbnail({
  rackCode,
  accentHex = '#10B981',
  isHighlighted = false,
  className = '',
}: {
  rackCode: string;
  accentHex?: string;
  isHighlighted?: boolean;
  className?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div
      className={`w-10 h-14 relative shrink-0 overflow-hidden rounded-lg border transition-colors bg-[#080E11] ${
        isHighlighted
          ? 'border-[#10B981] ring-1 ring-[#10B981]/50'
          : 'border-slate-300/80 dark:border-[#22353D]'
      } ${className}`}
      title={`Gabinete ${rackCode}`}
    >
      {!imgFailed ? (
        <img
          src={HARDWARE_RACK_IMAGE}
          alt={`Rack físico de datacenter ${rackCode}`}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover object-center"
        />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-[#0B1216]">
          <Server className="w-4 h-4" style={{ color: accentHex }} />
        </div>
      )}
      <div
        className="pointer-events-none absolute inset-x-0 bottom-0 h-1"
        style={{ backgroundColor: accentHex }}
      />
    </div>
  );
}
