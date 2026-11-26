"use client";

import { TriangleAlert } from "lucide-react";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return <main id="main-content" className="error-page">
    <div className="empty-icon"><TriangleAlert size={23} /></div>
    <h1>Something went wrong</h1><p>INVOXA could not load this page.</p>
    <button className="button button-primary" onClick={reset}>Try again</button>
  </main>;
}
