import { ModulePending } from "@/components/shared/module-pending";

export default function Page() {
  return (
    <ModulePending
      title="Print"
      description="The paper copy of a document."
      tables={["print_documents", "sales"]}
      stage="rebuilding"
      needs="POST /api/v1/sales/[id]/print is live and returns the stored receipt — rebuild this view on that payload instead of the deleted document store."
    />
  );
}
