import { PageMotion } from "@/components/ui/page-motion";

export default function WorkspaceTemplate({ children }: { children: React.ReactNode }) {
  return <PageMotion>{children}</PageMotion>;
}
