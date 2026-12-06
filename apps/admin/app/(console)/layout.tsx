import { Shell } from "@/components/shell";
import { UnsavedChangesGuardProvider } from "@/lib/unsaved-changes-guard";
import "./screens.css";

export default function ConsoleLayout({ children }: { children: React.ReactNode }) {
  return (
    <UnsavedChangesGuardProvider>
      <Shell>{children}</Shell>
    </UnsavedChangesGuardProvider>
  );
}
