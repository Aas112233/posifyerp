import { CountSheet } from "@/components/screens/count-sheet"

// One count sheet.
//
// The id arrives from the path and is handed to the client component, which reads the sheet from
// /api/v1/inventory/counts/:id. Nothing is fetched during this render: the page is a shell, so the
// operator's own session and permissions are what the endpoint sees, and a slow sheet cannot make the
// route itself render a spinner out of a server component.
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <CountSheet countId={id} />
}
