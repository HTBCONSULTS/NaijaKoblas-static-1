import { lazy, Suspense, useEffect } from "react";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import NotFound from "@/pages/NotFound";
import { Route, Switch, useLocation } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";
import { StoreProvider } from "./store";
import { StoreShell } from "./components/store/StoreShell";
import { AboutPage, CartPage, CheckoutPage, ContactPage, HomePage, InfoPage, OrderConfirmationPage, ProductDetailPage, ProductsPage, SellerStorePage, VendorPage, WaitlistPage, MakersPage, ExhibitionPage } from "./pages/StorePages";
import { AccountPage, SuspendedSellerFulfillmentPage } from "./pages/AccountPages";
import { AuthPage } from "./pages/AuthPage";
import { SellerWorkspacePage } from "./pages/SellerWorkspacePage";
import { ArtisanApplicationPage } from "./pages/ArtisanApplicationPage";
import { OrderTrackingPage } from "./pages/OrderTrackingPage";
import { CaseDetailPage, MyCasesPage } from "./pages/CasePages";
import { StaffWorkspacePage } from "./pages/StaffWorkspacePage";

const AdminAccessPage = lazy(() => import("./pages/AdminAccessPage").then(module => ({ default: module.AdminAccessPage })));

function AdminRoute() {
  return <Suspense fallback={<main className="admin-route-loading" role="status">Loading secure administrator portal…</main>}><AdminAccessPage /></Suspense>;
}

function Router() {
  const [location] = useLocation();
  // Start each new page at the top; wouter keeps the previous scroll position otherwise.
  useEffect(() => { if (!window.location.hash) window.scrollTo(0, 0); }, [location]);
  const routes = <Switch>
    <Route path="/" component={HomePage} />
    <Route path="/products" component={ProductsPage} />
    <Route path="/products/:id" component={ProductDetailPage} />
    <Route path="/store/:id" component={SellerStorePage} />
    <Route path="/makers" component={MakersPage} />
    <Route path="/exhibition" component={ExhibitionPage} />
    <Route path="/cart" component={CartPage} />
    <Route path="/checkout" component={CheckoutPage} />
    <Route path="/order-confirmation" component={OrderConfirmationPage} />
    <Route path="/about" component={AboutPage} />
    <Route path="/contact" component={ContactPage} />
    <Route path="/vendor" component={VendorPage} />
    {/* Children, not an inline component: a new component type each render would remount Clerk mid-flow and resend codes. */}
    <Route path="/login"><AuthPage /></Route>
    <Route path="/signup"><AuthPage signup /></Route>
    <Route path="/waitlist" component={WaitlistPage} />
    <Route path="/account/orders/:reference" component={OrderTrackingPage} />
    <Route path="/account/cases/:caseId" component={CaseDetailPage} />
    <Route path="/account/cases" component={MyCasesPage} />
    <Route path="/account" component={AccountPage} />
    <Route path="/seller-fulfillment" component={SuspendedSellerFulfillmentPage} />
    <Route path="/seller/apply" component={ArtisanApplicationPage} />
    <Route path="/seller/:section" component={SellerWorkspacePage} />
    <Route path="/seller" component={SellerWorkspacePage} />
    <Route path="/staff" component={StaffWorkspacePage} />
    <Route path="/admin/:section" component={AdminRoute} />
    <Route path="/admin" component={AdminRoute} />
    <Route path="/info/:topic" component={InfoPage} />
    <Route path="/404" component={NotFound} />
    <Route component={NotFound} />
  </Switch>;
  // Admin and seller workspaces have their own full-screen chrome instead of the storefront header/footer.
  const isWorkspace = /^\/(admin|seller)(\/|$)/.test(location);
  return isWorkspace ? routes : <StoreShell>{routes}</StoreShell>;
}

export default function App() {
  return <ErrorBoundary><ThemeProvider defaultTheme="dark" switchable><TooltipProvider><Toaster /><StoreProvider><Router /></StoreProvider></TooltipProvider></ThemeProvider></ErrorBoundary>;
}
