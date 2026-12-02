import { useState } from "react";
import { Camera } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { useAuthRuntime } from "@/_core/auth-runtime";
import { money } from "@/store";

const statusLabels: Record<string, string> = {
  open: "Open", awaiting_artisan: "Waiting for the artisan", awaiting_customer: "Waiting for the customer",
  under_review: "Under review", resolved: "Resolved", closed: "Closed",
};
const roleLabels: Record<string, string> = { customer: "Customer", seller: "Artisan", staff: "NaijaKoblas", system: "System" };
const formatDate = (value: string | Date) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

export const caseStatusLabel = (status: string) => statusLabels[status] ?? status;

/** One case's history, photos and reply box. Staff can add internal notes that customers and artisans never see. */
export function CaseThread({ caseId, staff = false }: { caseId: number; staff?: boolean }) {
  const detail = trpc.cases.detail.useQuery({ caseId }, { retry: false });
  const [body, setBody] = useState("");
  const [internal, setInternal] = useState(false);
  const reply = trpc.cases.reply.useMutation({ onSuccess: () => { setBody(""); void detail.refetch(); } });
  const runtime = useAuthRuntime();
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    setUploadError(null);
    try {
      const token = await runtime.getToken?.();
      if (!token) throw new Error("Your secure session is not ready. Sign in again and retry.");
      const apiBase = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/$/, "") ?? "";
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.append("image", file);
        const response = await fetch(`${apiBase}/api/uploads/cases/${caseId}/evidence`, { method: "POST", credentials: "include", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, body: form });
        const payload = await response.json().catch(() => null) as { error?: string } | null;
        if (!response.ok) throw new Error(payload?.error ?? "The photo could not be uploaded.");
      }
    } catch (caught) {
      setUploadError(caught instanceof Error ? caught.message : "The photo could not be uploaded.");
    } finally {
      setUploading(false);
      void detail.refetch();
    }
  };

  if (detail.isLoading) return <p className="portal-loading-copy">Loading case…</p>;
  if (detail.error || !detail.data) return <p className="portal-error">{detail.error?.message ?? "Case not found."}</p>;
  const { case: row, reference, typeLabel, order, item, messages, attachments } = detail.data;
  const open = row.status !== "resolved" && row.status !== "closed";

  return <div className="review-detail">
    <dl>
      <dt>Case</dt><dd>{reference} · {typeLabel} · {caseStatusLabel(row.status)}</dd>
      {order && <><dt>Order</dt><dd>{order.reference} · {money(order.totalKobo / 100)}{"email" in order && order.email ? ` · ${order.email}` : ""}</dd></>}
      {item && <><dt>Item</dt><dd>{item.name} × {item.quantity} · {money(item.lineTotalKobo / 100)} · {item.status}</dd></>}
      {row.outcome && <><dt>Outcome</dt><dd>{row.outcome.replaceAll("_", " ")}{row.resolutionNote ? ` · ${row.resolutionNote}` : ""}</dd></>}
    </dl>
    <div><h4>History</h4><ol>{messages.map(message => <li key={message.id} style={{ marginBottom: 8 }}>
      <strong>{roleLabels[message.role] ?? message.role}{message.author ? ` (${message.author})` : ""}</strong>{message.internal ? " · internal note" : ""} · {formatDate(message.createdAt)}
      <div style={{ whiteSpace: "pre-wrap", color: "var(--ref-text)" }}>{message.body}</div></li>)}</ol></div>
    {(attachments.length > 0 || open) && <div><h4>Photos ({attachments.length})</h4>
      <div className="review-evidence">{attachments.map(file => <a key={file.id} href={file.url} target="_blank" rel="noopener noreferrer"><img src={file.url} alt="Case evidence" loading="lazy" /></a>)}
        {open && <label className="artisan-evidence__add"><Camera size={18} /><span>{uploading ? "Uploading…" : "Add photos"}</span>
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={uploading} onChange={event => { void upload(event.target.files); event.target.value = ""; }} /></label>}</div>
      {uploadError && <p className="portal-error" role="alert">{uploadError}</p>}</div>}
    {open && <form onSubmit={event => { event.preventDefault(); reply.mutate({ caseId, body: body.trim(), internal: staff && internal }); }}>
      <textarea value={body} onChange={event => setBody(event.target.value)} required minLength={2} maxLength={4000} placeholder="Write a reply" aria-label="Reply" />
      <div className="portal-row-actions" style={{ marginTop: 8 }}>
        {staff && <label className="artisan-agree" style={{ marginTop: 0 }}><input type="checkbox" checked={internal} onChange={event => setInternal(event.target.checked)} /> Internal note (staff only)</label>}
        <button className="button button--dark" type="submit" disabled={reply.isPending || body.trim().length < 2}>{reply.isPending ? "Sending…" : "Send"}</button>
      </div>
      {reply.error && <p className="portal-error" role="alert">{reply.error.message}</p>}
    </form>}
  </div>;
}
