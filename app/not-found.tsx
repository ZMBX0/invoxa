import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { Brand } from "@/components/ui/brand";

export default function NotFound() {
  return <>
    <header className="public-header"><Brand width={135} /></header>
    <main id="main-content" className="error-page">
      <div className="empty-icon"><FileQuestion size={23} /></div>
      <h1>Page not found</h1><p>Check the link or ask the sender for an updated URL.</p>
      <Link className="button button-secondary" href="/">Go to INVOXA</Link>
    </main>
  </>;
}
