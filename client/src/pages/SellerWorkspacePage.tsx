import { useEffect, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Link, useLocation } from "wouter";
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CheckCircle2,
  Clock3,
  LayoutDashboard,
  Moon,
  Palette,
  PackageCheck,
  Plus,
  Settings,
  ShoppingBag,
  Store,
  Sun,
  Truck,
  Wallet,
  LifeBuoy,
} from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../server/routers";
import { trpc } from "@/lib/trpc";
import { useAuthRuntime } from "@/_core/auth-runtime";
import { money } from "@/store";
import { NotificationBell } from "@/components/store/NotificationBell";
import { SELLER_CATEGORIES, SellerProductCard, listingStage, stageLabels, type ListingStage, type SellerProduct } from "@/components/store/SellerProductCard";

const DEFAULT_ACCENT = "#22a35a";
export const ACCENT_PRESETS = ["#22a35a", "#c6a461", "#d9663f", "#2f80ed", "#8b5cf6", "#e0457b", "#0f9d8f", "#475569"];

const sections = [
  { label: "Overview", href: "/seller", icon: LayoutDashboard },
  { label: "Products", href: "/seller/products", icon: Boxes },
  { label: "Orders", href: "/seller/orders", icon: Truck },
  { label: "Earnings", href: "/seller/earnings", icon: Wallet },
  { label: "Cases", href: "/seller/cases", icon: LifeBuoy },
  { label: "Store settings", href: "/seller/settings", icon: Settings },
] as const;

type Dashboard = inferRouterOutputs<AppRouter>["seller"]["dashboard"];
type OrderLine = Dashboard["orders"][number];

function initialsOf(value: string) {
  return value.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]!.toUpperCase()).join("") || "NK";
}

function nextFulfillment(status: string) {
  if (status === "unfulfilled") return { next: "processing" as const, label: "Start processing" };
  if (status === "processing") return { next: "shipped" as const, label: "Mark as shipped" };
  if (status === "shipped") return { next: "fulfilled" as const, label: "Mark delivered" };
  return null;
}

function WorkspaceMessage({ title, copy, href = "/account", action = "Go to my account" }: { title: string; copy: string; href?: string; action?: string }) {
  return <main className="seller-gate"><div className="portal-card portal-empty"><span className="eyebrow">Seller workspace</span><h1>{title}</h1><p>{copy}</p><Link href={href} className="button button--dark">{action} <ArrowRight size={16} /></Link></div></main>;
}

export function SellerWorkspacePage() {
  const [location] = useLocation();
  const seller = trpc.seller.dashboard.useQuery(undefined, { retry: false });
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  if (seller.isLoading) return <main className="admin-route-loading" role="status">Loading your seller workspace…</main>;
  if (seller.error) {
    return seller.error.data?.code === "FORBIDDEN"
      ? <WorkspaceMessage title="Seller access required" copy="Activate seller access from your account. Rejected or suspended seller accounts need to contact support." />
      : <WorkspaceMessage title="Workspace unavailable" copy="We couldn't load your seller data. Please try again in a moment." />;
  }
  if (!seller.data) return <WorkspaceMessage title="Seller access required" copy="Activate seller access from your account to open this workspace." />;

  // Older API versions don't return settings; fall back to defaults instead of crashing.
  const data = { ...seller.data, settings: seller.data.settings ?? { dashboardName: null, accentColor: DEFAULT_ACCENT, theme: "dark" } };
  const refresh = (message?: string) => { void seller.refetch(); if (message) setNotice(message); };
  const path = location.split("?")[0];
  const active = sections.find(section => section.href === path) ?? sections[0]!;
  const storeName = data.store?.displayName ?? "My store";
  const dashboardName = data.settings.dashboardName || storeName;
  const accent = data.settings.accentColor || DEFAULT_ACCENT;
  const pendingCount = data.products.filter(product => listingStage(product) === "pending").length;
  const style = { "--seller-accent": accent } as CSSProperties;
  const backgroundImageUrl = (data.settings as { backgroundImageUrl?: string | null }).backgroundImageUrl ?? null;
  const overlay = data.settings.theme === "light" ? "rgba(246,246,241,.88)" : "rgba(11,15,12,.84)";
  const mainStyle: CSSProperties | undefined = backgroundImageUrl
    ? { backgroundImage: `linear-gradient(${overlay}, ${overlay}), url("${backgroundImageUrl}")`, backgroundSize: "cover", backgroundPosition: "center", backgroundAttachment: "fixed" }
    : undefined;

  let content: ReactNode;
  if (path === "/seller/products") content = <ProductsSection data={data} onChanged={refresh} />;
  else if (path === "/seller/orders") content = <OrdersSection orders={data.orders} onChanged={refresh} />;
  else if (path === "/seller/earnings") content = <EarningsSection />;
  else if (path === "/seller/cases") content = <CasesSection />;
  else if (path === "/seller/settings") content = <SettingsSection data={data} onChanged={refresh} />;
  else content = <OverviewSection data={data} />;

  return <div className="admin-workspace seller-workspace" data-theme={data.settings.theme} style={style}>
    <div className="admin-workspace-frame">
      <aside className="admin-sidebar">
        <Link href="/seller" className="admin-sidebar-brand" aria-label={`${dashboardName} overview`}>
          <span className="admin-sidebar-monogram" aria-hidden="true">{initialsOf(dashboardName)}</span>
          <span><strong>{dashboardName}</strong><small>SELLER WORKSPACE</small></span>
        </Link>
        <span className="admin-sidebar-label">MANAGE</span>
        <nav className="admin-workspace-nav" aria-label="Seller workspace sections">
          {sections.map(({ label, href, icon: Icon }) => <Link key={href} href={href} className={active.href === href ? "active" : ""} aria-current={active.href === href ? "page" : undefined}>
            <Icon size={17} aria-hidden="true" /><span>{label}</span>
            {href === "/seller/products" && pendingCount > 0 && <b className="admin-nav-count" aria-label={`${pendingCount} awaiting approval`}>{pendingCount}</b>}
          </Link>)}
        </nav>
        <div className="admin-sidebar-bottom">
          <Link href="/" className="admin-sidebar-storefront">View storefront <span aria-hidden="true">↗</span></Link>
          {data.user.role === "admin" && <Link href="/admin" className="admin-sidebar-storefront admin-sidebar-switch">Switch to Admin Console <span aria-hidden="true">⇄</span></Link>}
          <Link href="/account" className="admin-sidebar-storefront">My customer account <span aria-hidden="true">→</span></Link>
        </div>
      </aside>
      <div className="admin-main" style={mainStyle}>
        <header className="admin-topbar">
          <div className="admin-topbar-title"><span>{storeName.toUpperCase()}</span><h1>{active.label}</h1></div>
          <div className="admin-topbar-tools">
            <NotificationBell />
            <div className="admin-topbar-profile" aria-label="Signed-in seller">
              <span className="admin-avatar" aria-hidden="true">{initialsOf(data.user.name ?? data.user.email ?? "S")}</span>
              <span><strong>{data.user.name ?? "Seller"}</strong><small>{data.user.email ?? "Seller account"}</small></span>
            </div>
          </div>
        </header>
        <div className="admin-page-content">
          {!data.store?.isActive && <p className="portal-error" role="alert">Your store is inactive, so new listings can't be submitted. Contact NaijaKoblas support.</p>}
          {notice && <p className="form-success seller-notice" role="status">{notice}</p>}
          <AgreementBanner />
          {content}
        </div>
      </div>
    </div>
  </div>;
}

function StatCard({ icon, label, value, hint, href }: { icon: ReactNode; label: string; value: ReactNode; hint: string; href?: string }) {
  const body = <><span className="admin-ops-stat-icon">{icon}</span><span>{label}</span><strong>{value}</strong><small>{hint}</small></>;
  return href ? <Link href={href} className="portal-card admin-ops-stat-card seller-stat-link">{body}</Link> : <article className="portal-card admin-ops-stat-card">{body}</article>;
}

function OverviewSection({ data }: { data: Dashboard }) {
  const counts = useMemo(() => {
    const byStage: Record<ListingStage, number> = { live: 0, pending: 0, rejected: 0, draft: 0, archived: 0 };
    for (const product of data.products) byStage[listingStage(product)] += 1;
    return byStage;
  }, [data.products]);
  const openOrders = data.orders.filter(({ item }) => item.fulfillmentStatus !== "fulfilled");
  const revenueKobo = data.orders.reduce((sum, { item }) => sum + item.lineTotalKobo, 0);
  const lowStock = data.products.filter(product => listingStage(product) === "live" && product.inventoryCount <= 2);
  const hasPhotos = data.products.some(product => product.images?.some(image => image.isPrimary));
  const steps = [
    { done: Boolean(data.store?.description), label: "Describe your store", href: "/seller/settings" },
    { done: data.products.length > 0, label: "Create your first listing", href: "/seller/products" },
    { done: hasPhotos, label: "Add a primary product photo", href: "/seller/products" },
    { done: counts.pending + counts.live > 0, label: "Submit a listing for approval", href: "/seller/products" },
    { done: counts.live > 0, label: "Get your first listing approved", href: "/seller/products" },
  ];
  const remaining = steps.filter(step => !step.done);

  return <section className="admin-ops-page">
    <div className="seller-welcome">
      <div><span className="eyebrow">Welcome back</span><h2>{data.settings.dashboardName || data.store?.displayName || "Your store"}</h2><p>{data.store?.city ? `${data.store.city}, Nigeria · ` : ""}Here's what needs your attention today.</p></div>
      <Link href="/seller/products#new" className="button button--dark"><Plus size={16} /> New listing</Link>
    </div>
    <div className="portal-grid admin-ops-stat-grid">
      <StatCard icon={<CheckCircle2 size={16} />} label="Live listings" value={counts.live} hint="Approved and visible to shoppers" href="/seller/products?stage=live" />
      <StatCard icon={<Clock3 size={16} />} label="Awaiting approval" value={counts.pending} hint="Being reviewed by NaijaKoblas" href="/seller/products?stage=pending" />
      <StatCard icon={<Truck size={16} />} label="Orders to fulfil" value={openOrders.length} hint="Paid order lines not yet delivered" href="/seller/orders" />
      <StatCard icon={<Wallet size={16} />} label="Paid sales" value={money(revenueKobo / 100)} hint="Total of your paid order lines" />
    </div>
    <div className="admin-ops-two-column">
      <section className="admin-ops-section">
        <div className="section-heading"><div><span className="eyebrow">Getting started</span><h2>{remaining.length ? `${steps.length - remaining.length} of ${steps.length} done` : "You're all set"}</h2></div></div>
        <ol className="seller-checklist">
          {steps.map(step => <li key={step.label} className={step.done ? "is-done" : ""}>
            <CheckCircle2 size={17} aria-hidden="true" />
            {step.done ? <span>{step.label}</span> : <Link href={step.href}>{step.label} <ArrowRight size={14} /></Link>}
          </li>)}
        </ol>
      </section>
      <section className="admin-ops-section">
        <div className="section-heading"><div><span className="eyebrow">Needs attention</span><h2>Action items</h2></div></div>
        <ul className="seller-attention">
          {counts.rejected > 0 && <li><AlertTriangle size={16} /><Link href="/seller/products?stage=rejected">{counts.rejected} listing{counts.rejected === 1 ? "" : "s"} need{counts.rejected === 1 ? "s" : ""} changes from admin feedback</Link></li>}
          {openOrders.filter(({ item }) => item.fulfillmentStatus === "unfulfilled").length > 0 && <li><ShoppingBag size={16} /><Link href="/seller/orders">{openOrders.filter(({ item }) => item.fulfillmentStatus === "unfulfilled").length} new paid order line(s) to start processing</Link></li>}
          {lowStock.map(product => <li key={product.id}><PackageCheck size={16} /><Link href="/seller/products?stage=live">{product.name}: only {product.inventoryCount} left</Link></li>)}
          {counts.draft > 0 && <li><Boxes size={16} /><Link href="/seller/products?stage=draft">{counts.draft} draft{counts.draft === 1 ? "" : "s"} not yet submitted</Link></li>}
          {!counts.rejected && !openOrders.length && !lowStock.length && !counts.draft && <li className="is-clear"><CheckCircle2 size={16} /> Nothing urgent. Nice work.</li>}
        </ul>
      </section>
    </div>
    <section className="admin-ops-section">
      <div className="section-heading"><div><span className="eyebrow">Latest activity</span><h2>Recent orders</h2></div><Link href="/seller/orders" className="button button--outline">All orders</Link></div>
      {data.orders.length ? <div className="portal-list">{data.orders.slice(0, 5).map(({ order, item }) => <article className="portal-row" key={item.id}>
        <div><span className={`status-label status-label--${item.fulfillmentStatus}`}>{item.fulfillmentStatus.replaceAll("_", " ")}</span><h3>{item.nameSnapshot} × {item.quantity}</h3><p>Order {order.reference} · {order.city}</p></div>
        <strong>{money(item.lineTotalKobo / 100)}</strong>
      </article>)}</div> : <p className="admin-products-empty-copy">No paid orders yet. They'll appear here as soon as a customer's payment is verified.</p>}
    </section>
  </section>;
}

const stageFilters: Array<ListingStage | "all"> = ["all", "live", "pending", "rejected", "draft", "archived"];

function ProductsSection({ data, onChanged }: { data: Dashboard; onChanged: (message?: string) => void }) {
  const [, navigate] = useLocation();
  const initialStage = new URLSearchParams(window.location.search).get("stage");
  const [stage, setStage] = useState<ListingStage | "all">(stageFilters.includes(initialStage as ListingStage) ? initialStage as ListingStage : "all");
  const [showCreate, setShowCreate] = useState(window.location.hash === "#new" || data.products.length === 0);
  const createProduct = trpc.seller.createProduct.useMutation();
  const products = data.products as SellerProduct[];
  const visible = stage === "all" ? products : products.filter(product => listingStage(product) === stage);
  const countFor = (value: ListingStage | "all") => value === "all" ? products.length : products.filter(product => listingStage(product) === value).length;

  const submitProduct = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    createProduct.mutate({
      name: String(values.get("name") ?? "").trim(),
      description: String(values.get("description") ?? "").trim(),
      category: String(values.get("category") ?? "").trim(),
      priceNaira: Number(values.get("priceNaira")),
      sizes: String(values.get("sizes") ?? "").split(",").map(size => size.trim()).filter(Boolean),
      inventoryCount: Number(values.get("inventoryCount")),
    }, {
      onSuccess: () => {
        form.reset();
        setShowCreate(false);
        setStage("draft");
        onChanged("Draft created. Add a photo below, then submit it for approval.");
      },
    });
  };

  return <section className="admin-ops-page">
    <div className="seller-welcome">
      <div><span className="eyebrow">Your catalog</span><h2>Products</h2><p>Every listing is checked by NaijaKoblas before it appears in the shop. Edits to the name, description, price or photos of a live listing send it back for a quick re-check.</p></div>
      <button type="button" className="button button--dark" onClick={() => setShowCreate(value => !value)} aria-expanded={showCreate}><Plus size={16} /> {showCreate ? "Hide form" : "New listing"}</button>
    </div>

    {showCreate && <form className="admin-ops-section seller-create-form" onSubmit={submitProduct} id="new">
      <div className="section-heading"><div><span className="eyebrow">Step 1 of 3</span><h2>Create a draft listing</h2><p>After saving you'll add photos, then submit it for approval.</p></div></div>
      <div className="form-grid">
        <label className="form-field"><span>PRODUCT NAME</span><input name="name" minLength={2} maxLength={180} required placeholder="e.g. Hand-stitched leather tote" /></label>
        <label className="form-field"><span>CATEGORY</span><input name="category" list="seller-category-options" defaultValue="Bags" minLength={2} maxLength={80} required /></label>
        <label className="form-field"><span>PRICE (₦)</span><input name="priceNaira" type="number" min="1" max="21000000" step="1" required placeholder="45000" /></label>
        <label className="form-field"><span>AVAILABLE STOCK</span><input name="inventoryCount" type="number" min="0" max="1000000" step="1" required placeholder="5" /></label>
        <label className="form-field form-field--wide"><span>DESCRIPTION</span><textarea name="description" minLength={20} maxLength={5000} rows={4} required placeholder="Materials, finish, dimensions, care…" /></label>
        <label className="form-field form-field--wide"><span>SIZES / STYLES (comma-separated)</span><input name="sizes" placeholder="One Size, M, L" required /></label>
      </div>
      <div className="seller-form-actions">
        <button className="button button--dark" type="submit" disabled={createProduct.isPending}>{createProduct.isPending ? "Saving…" : "Save draft"} <ArrowRight size={16} /></button>
        {products.length > 0 && <button className="button button--outline" type="button" onClick={() => setShowCreate(false)}>Cancel</button>}
      </div>
      {createProduct.error && <p className="portal-error" role="alert">{createProduct.error.message}</p>}
    </form>}
    <datalist id="seller-category-options">{SELLER_CATEGORIES.map(category => <option key={category} value={category} />)}</datalist>

    <div className="seller-stage-tabs" role="tablist" aria-label="Filter listings by stage">
      {stageFilters.map(value => <button key={value} type="button" role="tab" aria-selected={stage === value} className={stage === value ? "active" : ""} onClick={() => { setStage(value); navigate(value === "all" ? "/seller/products" : `/seller/products?stage=${value}`, { replace: true }); }}>
        {value === "all" ? "All" : stageLabels[value]} <b>{countFor(value)}</b>
      </button>)}
    </div>

    {visible.length ? <div className="seller-product-list">{visible.map(product => <SellerProductCard key={product.id} product={product} storeActive={Boolean(data.store?.isActive)} onChanged={onChanged} />)}</div>
      : <div className="admin-products-state"><PackageCheck size={22} /><h3>{products.length ? "Nothing in this view" : "No listings yet"}</h3><p>{products.length ? "Try another filter above." : "Create your first draft to start selling."}</p></div>}
  </section>;
}

const settlementLabels: Record<string, string> = {
  pending_eligibility: "Awaiting eligibility", eligible: "Ready to pay out", on_hold: "On hold", processing: "Payout in progress",
  settled: "Paid out", failed: "Payout failed", reversed: "Reversed",
};

/** Seller earnings (PAY-09, US-PAY-03): gross sales, marketplace commission and net, per paid order line. */
function EarningsSection() {
  const earnings = trpc.seller.earnings.useQuery(undefined, { retry: false });
  if (earnings.isLoading) return <p className="portal-loading-copy">Loading earnings…</p>;
  if (earnings.error || !earnings.data) return <p className="portal-error">Earnings are temporarily unavailable.</p>;
  const { totals, entries } = earnings.data;
  return <section className="admin-ops-page">
    <div className="seller-welcome"><div><span className="eyebrow">Paid orders only</span><h2>Earnings</h2>
      <p>Each paid order line records the sale amount, NaijaKoblas commission at the rate in force when the customer ordered, and what you earn. Payouts to your bank account are arranged by NaijaKoblas; the status of each line shows where it is.</p></div></div>
    <div className="admin-ops-stat-grid">
      <StatCard icon={<ShoppingBag size={18} />} label="Gross sales" value={money(totals.grossKobo / 100)} hint="Product value of paid orders (shipping excluded)" />
      <StatCard icon={<Wallet size={18} />} label="Commission" value={money(totals.commissionKobo / 100)} hint="NaijaKoblas marketplace commission" />
      <StatCard icon={<PackageCheck size={18} />} label="Your earnings" value={money(totals.netKobo / 100)} hint="Gross sales minus commission" />
      <StatCard icon={<Clock3 size={18} />} label="Paid out" value={money((totals.byStatus.settled ?? 0) / 100)} hint="Already sent to your account" />
    </div>
    <p className="portal-note">Payment processing fees are not deducted from these figures.</p>
    <BankAccountCard />
    {entries.length ? <div className="portal-list">{entries.map(entry => <article className="portal-row" key={entry.id}><div>
      <span className={`status-label status-label--${entry.settlementStatus === "settled" ? "approved" : "pending"}`}>{settlementLabels[entry.settlementStatus] ?? entry.settlementStatus}</span>
      <h3>{entry.itemName} × {entry.quantity}</h3>
      <p>Order {entry.orderReference} · {new Intl.DateTimeFormat("en-NG", { dateStyle: "medium" }).format(new Date(entry.createdAt))}</p>
      <small>Sale {money(entry.grossKobo / 100)} · commission {money(entry.commissionKobo / 100)} · you earn <strong>{money(entry.amountKobo / 100)}</strong></small>
    </div></article>)}</div>
      : <div className="portal-card portal-empty"><Wallet size={24} /><h3>No earnings yet</h3><p>Earnings appear here when a customer's payment for one of your products is confirmed.</p></div>}
  </section>;
}

/** Settlement account (PAY-06): verified with the bank through Paystack; only the last four digits are shown back. */
function BankAccountCard() {
  const account = trpc.seller.bankAccount.useQuery(undefined, { retry: false });
  const banks = trpc.seller.banks.useQuery(undefined, { retry: false, enabled: Boolean(account.data?.available) });
  const [editing, setEditing] = useState(false);
  const save = trpc.seller.saveBankAccount.useMutation({ onSuccess: () => { setEditing(false); void account.refetch(); } });
  if (account.isLoading) return null;
  const current = account.data?.account;
  return <section className="portal-card" style={{ minHeight: 0, marginTop: 18 }}>
    <span>Payout account</span>
    {current && !editing ? <>
      <strong>{current.accountName}</strong>
      <p>{current.bankName} · account ending {current.last4} · verified {new Intl.DateTimeFormat("en-NG", { dateStyle: "medium" }).format(new Date(current.verifiedAt))}</p>
      {account.data?.available && <button type="button" className="button button--outline" onClick={() => setEditing(true)} style={{ marginTop: 12 }}>Change account</button>}
    </> : !account.data?.available ? <p>Bank account verification isn't switched on yet. You'll be able to add your payout account here soon.</p>
      : <form className="form-grid artisan-apply" style={{ width: "100%", marginTop: 10 }} onSubmit={event => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        save.mutate({ bankCode: String(form.get("bankCode") ?? ""), accountNumber: String(form.get("accountNumber") ?? "").replace(/s/g, "") });
      }}>
        <label className="form-field"><span>Bank</span><select name="bankCode" required defaultValue=""><option value="" disabled>{banks.isLoading ? "Loading banks…" : "Choose your bank"}</option>{banks.data?.map(bank => <option key={bank.code} value={bank.code}>{bank.name}</option>)}</select></label>
        <label className="form-field"><span>Account number (NUBAN)</span><input name="accountNumber" required inputMode="numeric" pattern="[0-9]{10}" maxLength={10} placeholder="0123456789" /></label>
        <div className="form-field--wide"><button className="button button--dark" type="submit" disabled={save.isPending}>{save.isPending ? "Checking with your bank…" : "Verify and save"}</button>
          {current && <button className="button button--outline" type="button" onClick={() => setEditing(false)} style={{ marginLeft: 8 }}>Cancel</button>}
          <p className="portal-note">We confirm the account name with your bank. Payouts go only to an account in your or your business's name.</p>
          {save.error && <p className="portal-error" role="alert">{save.error.message}</p>}</div>
      </form>}
  </section>;
}

/** Returns, refunds and delivery problems about this artisan's items (artisan response, US-POL-04). */
function CasesSection() {
  const cases = trpc.seller.cases.useQuery(undefined, { retry: false });
  return <section className="admin-ops-page">
    <div className="seller-welcome"><div><span className="eyebrow">Customer cases</span><h2>Cases</h2><p>When a customer reports a problem with one of your items, NaijaKoblas opens a case. Reply with your side and any photos; our team decides the outcome.</p></div></div>
    {cases.isLoading ? <p className="portal-loading-copy">Loading…</p> : cases.error ? <p className="portal-error">Cases are unavailable.</p>
      : cases.data?.length ? <div className="portal-list">{cases.data.map(row => <article className="portal-row" key={row.id}><div>
        <span className={`status-label status-label--${row.status === "awaiting_artisan" ? "rejected" : row.status === "resolved" || row.status === "closed" ? "approved" : "pending"}`}>{row.status === "awaiting_artisan" ? "Your reply needed" : row.status.replaceAll("_", " ")}</span>
        <h3>{row.subject}</h3><p>{row.reference} · {row.typeLabel}</p></div>
        <div className="portal-row-actions"><Link className="button button--outline" href={`/account/cases/${row.id}`}>Open</Link></div></article>)}</div>
      : <div className="portal-card portal-empty"><LifeBuoy size={24} /><h3>No cases</h3><p>Nothing needs your attention.</p></div>}
  </section>;
}

/** A newer seller agreement must be accepted before listings can change (POL-06, US-POL-02). */
function AgreementBanner() {
  const status = trpc.seller.agreementStatus.useQuery(undefined, { retry: false });
  const accept = trpc.seller.acceptAgreement.useMutation({ onSuccess: () => void status.refetch() });
  if (!status.data?.current || status.data.accepted) return null;
  const current = status.data.current;
  return <div className="portal-callout artisan-apply__request" role="alert" style={{ display: "block", marginBottom: 18 }}>
    <strong>Please review the updated {current.title} (version {current.version}).</strong>
    <details className="artisan-agreement" style={{ margin: "10px 0" }}><summary>Read the agreement</summary><div>{current.body}</div></details>
    <button className="button button--dark" type="button" disabled={accept.isPending} onClick={() => accept.mutate({ versionId: current.id })}>I accept version {current.version}</button>
    <p className="portal-note">You can't add or change listings until you accept it.</p>
    {accept.error && <p className="portal-error">{accept.error.message}</p>}
  </div>;
}

function OrdersSection({ orders, onChanged }: { orders: OrderLine[]; onChanged: (message?: string) => void }) {
  const [filter, setFilter] = useState<"open" | "all">("open");
  const update = trpc.seller.updateOrderItemFulfillment.useMutation({ onSuccess: () => onChanged("Order updated.") });
  const visible = filter === "open" ? orders.filter(({ item }) => item.fulfillmentStatus !== "fulfilled") : orders;
  return <section className="admin-ops-page">
    <div className="seller-welcome">
      <div><span className="eyebrow">Paid orders only</span><h2>Orders</h2><p>Order lines appear here after the customer's payment is verified. Move each one through processing, shipped and delivered.</p></div>
      <div className="seller-stage-tabs seller-stage-tabs--compact">
        <button type="button" className={filter === "open" ? "active" : ""} onClick={() => setFilter("open")}>To fulfil <b>{orders.filter(({ item }) => item.fulfillmentStatus !== "fulfilled").length}</b></button>
        <button type="button" className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>All <b>{orders.length}</b></button>
      </div>
    </div>
    {visible.length ? <div className="portal-list">{visible.map(({ order, item }) => {
      const step = nextFulfillment(item.fulfillmentStatus);
      return <article className="portal-row seller-order-row" key={item.id}>
        <div>
          <span className={`status-label status-label--${item.fulfillmentStatus}`}>{item.fulfillmentStatus.replaceAll("_", " ")}</span>
          <h3>{item.nameSnapshot} × {item.quantity}</h3>
          <p>Order {order.reference} · Size {item.size} · {order.deliveryMethod} delivery · {money(item.lineTotalKobo / 100)}</p>
          <p>Ship to {order.firstName} {order.lastName}, {order.address}, {order.city} · <a href={`tel:${order.phone}`}>{order.phone}</a></p>
          {item.trackingNumber && <small>{item.carrier ?? "Carrier"}: {item.trackingNumber}</small>}
        </div>
        {step && <form className="portal-row-actions seller-fulfil-form" onSubmit={event => {
          event.preventDefault();
          const values = new FormData(event.currentTarget);
          update.mutate({ orderItemId: item.id, status: step.next, carrier: String(values.get("carrier") ?? "").trim() || undefined, trackingNumber: String(values.get("trackingNumber") ?? "").trim() || undefined, proofOfDelivery: step.next === "fulfilled" ? String(values.get("proof") ?? "").trim() || undefined : undefined });
        }}>
          {step.next !== "processing" && <>
            <input name="carrier" aria-label="Carrier" placeholder="Carrier (optional)" defaultValue={item.carrier ?? ""} />
            <input name="trackingNumber" aria-label="Tracking number" placeholder="Tracking number" defaultValue={item.trackingNumber ?? ""} />
          </>}
          {step.next === "fulfilled" && <input name="proof" required minLength={3} maxLength={300} aria-label="Proof of delivery" placeholder="Proof of delivery: courier POD ref or who received it" />}
          <button className="button button--dark" type="submit" disabled={update.isPending}>{step.label}</button>
        </form>}
      </article>;
    })}</div> : <div className="admin-products-state"><Truck size={22} /><h3>{filter === "open" ? "All caught up" : "No paid orders yet"}</h3><p>{filter === "open" ? "Every paid order line has been delivered." : "Paid order lines for your products will show up here."}</p></div>}
    {update.error && <p className="portal-error" role="alert">{update.error.message}</p>}
  </section>;
}

function SettingsSection({ data, onChanged }: { data: Dashboard; onChanged: (message?: string) => void }) {
  const [profile, setProfile] = useState({ displayName: data.store?.displayName ?? "", city: data.store?.city ?? "", description: data.store?.description ?? "" });
  const [look, setLook] = useState({ dashboardName: data.settings.dashboardName ?? "", accentColor: data.settings.accentColor || DEFAULT_ACCENT, theme: data.settings.theme === "light" ? "light" as const : "dark" as const });
  const saveProfile = trpc.seller.updateStoreProfile.useMutation({ onSuccess: () => onChanged("Store profile saved.") });
  const saveLook = trpc.seller.updateDashboardSettings.useMutation({ onSuccess: () => onChanged("Dashboard appearance saved.") });

  return <section className="admin-ops-page">
    <div className="admin-ops-two-column">
      <form className="admin-ops-section" onSubmit={event => { event.preventDefault(); saveProfile.mutate(profile); }}>
        <div className="section-heading"><div><span className="eyebrow"><Store size={13} /> Public</span><h2>Store profile</h2><p>Shoppers see this on your public store page and on every product.</p></div>{data.store && <Link href={`/store/${data.store.id}`} className="button button--outline">View public store</Link>}</div>
        <div className="form-grid">
          <label className="form-field"><span>STORE NAME</span><input value={profile.displayName} minLength={2} maxLength={160} required onChange={event => setProfile(current => ({ ...current, displayName: event.target.value }))} /></label>
          <label className="form-field"><span>CITY</span><input value={profile.city} minLength={2} maxLength={100} required onChange={event => setProfile(current => ({ ...current, city: event.target.value }))} /></label>
          <label className="form-field form-field--wide"><span>ABOUT YOUR STORE</span><textarea value={profile.description} maxLength={1000} rows={4} placeholder="Your craft, materials and story" onChange={event => setProfile(current => ({ ...current, description: event.target.value }))} /></label>
        </div>
        <div className="seller-form-actions"><button className="button button--dark" type="submit" disabled={saveProfile.isPending}>{saveProfile.isPending ? "Saving…" : "Save profile"}</button></div>
        {saveProfile.error && <p className="portal-error" role="alert">{saveProfile.error.message}</p>}
      </form>

      <form className="admin-ops-section" onSubmit={event => { event.preventDefault(); saveLook.mutate({ ...look, dashboardName: look.dashboardName.trim() || null }); }}>
        <div className="section-heading"><div><span className="eyebrow"><Palette size={13} /> Your branding</span><h2>Dashboard appearance</h2><p>The name and mode are just for your workspace. Your accent colour also styles your public store page.</p></div></div>
        <label className="form-field"><span>DASHBOARD NAME</span><input value={look.dashboardName} maxLength={60} placeholder={data.store?.displayName ?? "My store"} onChange={event => setLook(current => ({ ...current, dashboardName: event.target.value }))} /></label>
        <fieldset className="seller-swatches">
          <legend>ACCENT COLOUR</legend>
          {ACCENT_PRESETS.map(color => <button key={color} type="button" className={look.accentColor === color ? "selected" : ""} style={{ background: color }} aria-label={`Accent ${color}`} aria-pressed={look.accentColor === color} onClick={() => setLook(current => ({ ...current, accentColor: color }))} />)}
          <label className="seller-swatch-custom" title="Custom colour"><input type="color" value={look.accentColor} aria-label="Custom accent colour" onChange={event => setLook(current => ({ ...current, accentColor: event.target.value.toLowerCase() }))} /></label>
        </fieldset>
        <fieldset className="seller-theme-toggle">
          <legend>MODE</legend>
          <button type="button" className={look.theme === "dark" ? "selected" : ""} aria-pressed={look.theme === "dark"} onClick={() => setLook(current => ({ ...current, theme: "dark" }))}><Moon size={15} /> Dark</button>
          <button type="button" className={look.theme === "light" ? "selected" : ""} aria-pressed={look.theme === "light"} onClick={() => setLook(current => ({ ...current, theme: "light" }))}><Sun size={15} /> Light</button>
        </fieldset>
        <DashboardBackground current={(data.settings as { backgroundImageUrl?: string | null }).backgroundImageUrl ?? null} onChanged={onChanged} />
        <div className="seller-look-preview" data-theme={look.theme} style={{ "--seller-accent": look.accentColor } as CSSProperties} aria-hidden="true">
          <span className="admin-sidebar-monogram">{initialsOf(look.dashboardName || data.store?.displayName || "My store")}</span>
          <div><strong>{look.dashboardName || data.store?.displayName || "My store"}</strong><small>Preview</small></div>
          <i />
        </div>
        <div className="seller-form-actions"><button className="button button--dark" type="submit" disabled={saveLook.isPending}>{saveLook.isPending ? "Saving…" : "Save appearance"}</button></div>
        {saveLook.error && <p className="portal-error" role="alert">{saveLook.error.message}</p>}
      </form>
    </div>
  </section>;
}

/** Upload, change or remove the image shown behind the seller workspace. */
function DashboardBackground({ current, onChanged }: { current: string | null; onChanged: (message?: string) => void }) {
  const runtime = useAuthRuntime();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (method: "POST" | "DELETE", file?: File) => {
    setBusy(true);
    setError(null);
    try {
      const token = await runtime.getToken?.();
      if (!token) throw new Error("Your secure session is not ready. Sign in again and retry.");
      const apiBase = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/$/, "") ?? "";
      let body: FormData | undefined;
      if (file) { body = new FormData(); body.append("image", file); }
      const response = await fetch(`${apiBase}/api/uploads/seller/dashboard-background`, {
        method,
        credentials: "include",
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
        body,
      });
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(payload?.error ?? "The background could not be updated. Please try again.");
      onChanged(method === "POST" ? "Dashboard background updated." : "Dashboard background removed.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The background could not be updated.");
    } finally {
      setBusy(false);
    }
  };

  return <fieldset className="seller-background">
    <legend>BACKGROUND IMAGE</legend>
    <div className="seller-background-row">
      <div className="seller-background-thumb" style={current ? { backgroundImage: `url("${current}")` } : undefined} aria-hidden="true">{!current && <span>None</span>}</div>
      <div className="seller-background-actions">
        <label className={`button button--outline${busy || runtime.status !== "ready" ? " is-disabled" : ""}`}>
          {busy ? "Saving…" : current ? "Change image" : "Upload image"}
          <input type="file" accept="image/jpeg,image/png,image/webp" hidden disabled={busy || runtime.status !== "ready"}
            onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void send("POST", file); }} />
        </label>
        {current && <button type="button" className="button button--outline" disabled={busy} onClick={() => void send("DELETE")}>Remove</button>}
      </div>
    </div>
    <small>JPEG, PNG or WebP, up to 8 MB. It sits behind your workspace with a soft overlay so text stays readable. Saved straight away.</small>
    {error && <p className="portal-error" role="alert">{error}</p>}
  </fieldset>;
}
