import Image from "next/image";

export function Brand({ width = 136 }: { width?: number }) {
  return <span className="brand" style={{ width, height: Math.round(width / 4.5) }}>
    <Image src="/brand/logo-white.png" alt="INVOXA" width={2172} height={724} sizes={width + "px"} unoptimized />
  </span>;
}

export function NetworkMark() {
  return <span className="network-mark" aria-hidden="true" />;
}

export function NetworkLabel({ label }: { label: string }) {
  return <span className="network-label"><NetworkMark />{label}</span>;
}
