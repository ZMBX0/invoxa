"use client";

import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { ArrowDownLeft, ChevronRight, FileText, LayoutGrid, Menu, Settings, Wallet, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { shortWallet, type ChainId, type EvmChainId } from "@/lib/blockchain/networks";
import { Brand } from "@/components/ui/brand";
import { NetworkSelector } from "@/components/ui/network-selector";
import { SignOut } from "@/components/ui/client-controls";

const links = [
  { href: "/overview", label: "Overview", icon: LayoutGrid },
  { href: "/invoices", label: "Invoices", icon: FileText },
  { href: "/payments", label: "Payments", icon: ArrowDownLeft },
  { href: "/settings", label: "Settings", icon: Settings },
];

type NavProps = { wallet: string; active: ChainId; baseChain: EvmChainId };

function Sidebar({ wallet, active, baseChain, close }: NavProps & { close?: () => void }) {
  const pathname = usePathname();
  return <div className="sidebar-content">
    <Link className="sidebar-brand" aria-label="INVOXA overview" href="/overview" onClick={close}><Brand /></Link>
    <nav className="sidebar-nav" aria-label="Workspace">
      {links.map(({ href, label, icon: Icon }) => {
        const active = pathname === href || pathname.startsWith(href + "/");
        return <Link key={href} href={href} aria-current={active ? "page" : undefined}
          className={"sidebar-link" + (active ? " active" : "")} onClick={close}>
          <Icon size={17} strokeWidth={1.75} />{label}
        </Link>;
      })}
    </nav>
    <div className="sidebar-footer">
      <div className="sidebar-wallet"><div className="sidebar-avatar"><Wallet size={17} /></div>
        <div><strong>{shortWallet(wallet)}</strong><span>Connected wallet</span></div>
      </div>
      <div className="sidebar-chain"><NetworkSelector active={active} baseChain={baseChain} /></div>
      <SignOut sidebar />
    </div>
  </div>;
}

export function WorkspaceNav(props: NavProps) {
  const [open, setOpen] = useState(false);
  return <>
    <aside className="desktop-sidebar"><Sidebar {...props} /></aside>
    <header className="mobile-header">
      <Link href="/overview" aria-label="INVOXA overview"><Brand width={119} /></Link>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger className="icon-button mobile-menu" aria-label="Open workspace menu"><Menu size={21} /></Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="dialog-overlay" />
          <Dialog.Content className="mobile-drawer" aria-describedby={undefined}>
            <Dialog.Title className="sr-only">Workspace menu</Dialog.Title>
            <Dialog.Close className="icon-button drawer-close" aria-label="Close workspace menu"><X size={20} /></Dialog.Close>
            <Sidebar {...props} close={() => setOpen(false)} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </header>
  </>;
}

export function WorkspaceBar({ active, baseChain }: { active: ChainId; baseChain: EvmChainId }) {
  const pathname = usePathname();
  const section = links.find(({ href }) => pathname === href || pathname.startsWith(href + "/"));
  return <div className="workspace-bar">
    <div className="workspace-crumb"><span>Workspace</span><ChevronRight size={13} /><strong>{section?.label}</strong></div>
    <NetworkSelector active={active} baseChain={baseChain} />
  </div>;
}
