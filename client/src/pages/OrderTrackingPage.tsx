import { Link, useRoute } from "wouter";
import { ArrowLeft } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { money } from "@/store";
import { OpenCaseForm } from "./CasePages";

const statusLabels: Record<string, string> = { unfulfilled: "Order received", processing: "Being prepared", shipped: "Shipped", fulfilled: "Delivered" };
const formatDate = (value: string | Date) => new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

/** Customer order tracking (LOG-08, US-LOG-04): latest status and courier details per item. */
export function OrderTrackingPage() {
  const [, params] = useRoute("/account/orders/:reference");
  const reference = params?.reference ?? "";
  const tracking = trpc.orders.track.useQuery({ reference }, { enabled: Boolean(reference), retry: false });
  return <main><section className="portal-shell container-wide artisan-apply">
    <Link href="/account" className="text-link"><ArrowLeft size={15} /> Back to my account</Link>
    {tracking.isLoading ? <p>Loading your order…</p> : tracking.error || !tracking.data ? <p className="portal-error">We couldn't find that order on your account.</p> : <>
      <div className="portal-header"><div><span className="eyebrow">Order {tracking.data.reference}</span><h1>Track your order.</h1>
        <p>Placed {formatDate(tracking.data.createdAt)} · {money(tracking.data.totalKobo / 100)} · {tracking.data.deliveryMethod} delivery to {tracking.data.address}{tracking.data.estimate ? ` · estimated ${tracking.data.estimate}` : ""}</p></div>
        <span className={`status-label status-label--${tracking.data.status}`}>{tracking.data.status.replaceAll("_", " ")}</span></div>
      {tracking.data.paymentStatus !== "succeeded" && <p className="portal-note">Tracking starts once your payment is confirmed.</p>}
      <div className="portal-list">{tracking.data.items.map(item => <article className="portal-row" key={item.id} style={{ display: "block" }}>
        <span className={`status-label status-label--${item.status}`}>{statusLabels[item.status] ?? item.status}</span>
        <h3>{item.name} × {item.quantity} <small>· size {item.size}{item.store ? ` · made by ${item.store}` : ""}</small></h3>
        {item.trackingNumber && <p>Courier: {item.carrier ?? "—"} · tracking number <strong>{item.trackingNumber}</strong></p>}
        <ol className="tracking-timeline">
          {tracking.data.paidAt && <li><strong>Payment confirmed</strong> · {formatDate(tracking.data.paidAt)}</li>}
          {item.events.map((event, index) => <li key={index}><strong>{statusLabels[event.status] ?? event.status}</strong> · {formatDate(event.createdAt)}{event.trackingNumber ? ` · ${event.carrier ?? "courier"} ${event.trackingNumber}` : ""}</li>)}
        </ol>
      </article>)}</div>
      {tracking.data.paymentStatus === "succeeded" && <div style={{ marginTop: 22 }}><OpenCaseForm orderReference={tracking.data.reference} items={tracking.data.items.map(item => ({ id: item.id, name: item.name, quantity: item.quantity }))} /></div>}
      <p className="portal-note" style={{ marginTop: 12 }}>See all your cases in <Link href="/account/cases" className="text-link">My cases</Link>.</p>
    </>}
  </section></main>;
}
