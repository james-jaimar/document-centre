import {useMyCompany} from "@/hooks/useMyCompany";
import { useTenantSlug } from "@/hooks/useTenantSlug";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/hooks/useAuth";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCart, usePlaceOrder } from "@/hooks/useCart";
import { useTenantContext } from "@/hooks/useTenantContext";
import { useBranch, branchUrlSlug } from "@/contexts/BranchContext";
import { supabase } from "@/integrations/supabase/client";
import { useCustomerPricingTier } from "@/hooks/useCustomerPricingTier";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { ArrowLeft, Loader2, MapPin, ShoppingBag, Truck, TicketPercent, X } from "lucide-react";
import { toast } from "sonner";
import { useRegionalPricing } from "@/hooks/useRegionalPricing";
import { useCurrencyConverter } from "@/hooks/useCurrencyProfiles";
import { formatPrice } from "@/lib/formatCurrency";
import { usePriceDisplay } from "@/lib/tax/usePriceDisplay";
import { useSamplePackConfig } from "@/hooks/useSamplePack";
import PriceTotals from "@/components/order/PriceTotals";
import CartProductCover from "@/components/customer/CartProductCover";
import { PortalHeader } from "@/components/customer/portal/PortalUI";
import CheckoutAuth from "@/components/checkout/CheckoutAuth";
import { quoteShipping, listShippingQuotes, type ShippingQuoteResult, type ShippingMethodOption } from "@/lib/delivery/quoteShipping";
import AddressPicker from "@/components/customer/AddressPicker";
import SplitDeliveryMatrix, { useDeliveryAddressOptions, type SplitDeliveryState } from "@/components/checkout/SplitDeliveryMatrix";
import ProgrammeCheckoutDelivery from "@/components/programmes/ProgrammeCheckoutDelivery";
import { usePackingPrices, useProgramme } from "@/hooks/useProgrammes";
import { orderPacking } from "@/lib/programmes/rules";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { useCustomerAddresses } from "@/hooks/useCustomerAddresses";
import { useRequireBillingAddress } from "@/hooks/useRequireBillingAddress";
import { useFulfilmentMethods } from "@/hooks/useFulfilmentMethods";
import { useBranchStorefrontGate } from "@/hooks/useBranchSubscriptions";
import { AlertCircle } from "lucide-react";
import { CheckoutLegalConsent, type CheckoutLegalAcceptance } from "@/components/checkout/CheckoutLegalConsent";
import {
  validateAddress,
  normalizeAddress,
  firstInvalidField,
  type AddressErrors,
  type AddressLike,
} from "@/lib/validation/addressSchema";

/** Small inline error line under a checkout field. */
function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="text-xs text-destructive">{message}</p>;
}

export default function Checkout() {
  const { slug, tenantPath } = useTenantSlug();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { data: cart, isLoading } = useCart();
  const { tenantId } = useTenantContext();
  const { activeBranch, branches: liveBranches } = useBranch();
  const { isSubdomain } = useTenantSlug();
  const placeOrder = usePlaceOrder();
  const companyQuery=useMyCompany();
  const company=companyQuery.data;
  const companyMode=company?.requiresApproval===true;
  const approvalRequired=companyMode&&!company?.isAdmin;
  const queryClient = useQueryClient();
  const invalidateCart = () => queryClient.invalidateQueries({ queryKey: ["cart"] });
  const { region, baseCurrency } = useRegionalPricing();
  // Currency is locked at the cart level (set when items are added). Fall back
  // to the active region for empty-cart edge cases.
  const currency = ((cart as { currency?: string } | null)?.currency) ?? region?.currency_code ?? "ZAR";
  // Delivery rates may only be authored in the base currency; convert the
  // fallback rate so shipping is quoted in the currency being charged.
  const { convert: convertFromBase } = useCurrencyConverter(currency, baseCurrency);
  const { toGross, showVatBreakdown, inclSuffix } = usePriceDisplay();
  const { config: samplePackConfig } = useSamplePackConfig();

  const [deliveryMethod, setDeliveryMethod] = useState<"collection" | "delivery">("collection");
  // Which fulfilment options this tenant/branch actually offers.
  const fulfilment = useFulfilmentMethods();
  // Keep the selected method inside what's allowed (and default to the first
  // allowed one rather than always starting on collection).
  useEffect(() => {
    if (fulfilment.isLoading) return;
    setDeliveryMethod((cur) => {
      if (cur === "collection" && !fulfilment.allowCollection && fulfilment.allowDelivery) return "delivery";
      if (cur === "delivery" && !fulfilment.allowDelivery && fulfilment.allowCollection) return "collection";
      return cur;
    });
  }, [fulfilment.isLoading, fulfilment.allowCollection, fulfilment.allowDelivery]);
  const [notes, setNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<string>("offline");
  const { credit, isTrade, requiresPrepayment, availableCredit } = useCustomerPricingTier();
  const { data: allowPrepaidInvoice = false, isLoading: invoiceOptionLoading } = useQuery({
    queryKey: ["tenant-payment-setting", tenantId, "allow_prepaid_invoice"],
    enabled: !!tenantId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("resolve_tenant_setting", {
        p_tenant_id: tenantId!,
        p_category: "payments",
        p_key: "allow_prepaid_invoice",
      });
      if (error) throw error;
      return data === true;
    },
  });
  const [showBranchSwitch, setShowBranchSwitch] = useState(false);
  const [poNumber, setPoNumber] = useState("");
  const [costCentre, setCostCentre] = useState("");
  const [saveAddress, setSaveAddress] = useState(false);
  const [legalAccept, setLegalAccept] = useState<CheckoutLegalAcceptance | null>(null);
  const { create: createSavedAddress } = useCustomerAddresses(user?.id);

  // Fetch online payment providers enabled for this tenant. A provider is
  // available at checkout when the tenant has enabled it AND credentials exist
  // at either the tenant level or for the active branch (branch creds override
  // tenant creds in the backend — see _shared/payments.ts).
  const { data: onlineProviders, isLoading: providersLoading } = useQuery({
    queryKey: ["tenant-online-payment-providers", tenantId, activeBranch?.id],
    // Wait for the branch to resolve too — otherwise the branch-creds lookup
    // runs against an empty array and providers that only have branch-level
    // credentials get filtered out, hiding PayFast/Stripe at checkout.
    enabled: !!tenantId && (liveBranches.length === 0 || !!activeBranch?.id),
    queryFn: async () => {
      const [tenantRes, branchRes] = await Promise.all([
        supabase
          .from("tenant_payment_gateways")
          .select("provider, display_label, mode, is_enabled, credentials_secret_id")
          .eq("tenant_id", tenantId!)
          .eq("is_enabled", true),
        activeBranch?.id
          ? supabase
              .from("branch_payment_gateways")
              .select("provider, credentials_secret_id, mode, is_enabled")
              .eq("branch_id", activeBranch.id)
          : Promise.resolve({ data: [], error: null } as any),
      ]);
      if (tenantRes.error) throw tenantRes.error;
      if (branchRes.error) throw branchRes.error;
      const branchByProvider = new Map(
        ((branchRes.data ?? []) as Array<{ provider: string; credentials_secret_id: string | null; mode: string; is_enabled: boolean | null }>)
          .map((b) => [b.provider, b]),
      );
      return (tenantRes.data ?? [])
        .filter((g) => {
          const b = branchByProvider.get(g.provider);
          // Branch hard opt-out wins even if tenant is enabled and credentials exist.
          if (b && b.is_enabled === false) return false;
          const hasCreds = !!g.credentials_secret_id || !!b?.credentials_secret_id;
          if (!hasCreds) return false;
          if (g.provider === "payfast" && currency !== "ZAR") return false;
          return true;
        })
        .map((g) => {
          const b = branchByProvider.get(g.provider);
          // Branch creds + branch mode override tenant when present.
          const effectiveMode = b?.credentials_secret_id ? (b.mode ?? g.mode) : g.mode;
          return { ...g, mode: effectiveMode };
        });
    },
  });

  // Auto-select the first online provider when one is available, so customers
  // aren't silently defaulted to EFT when PayFast/Stripe is configured.
  const [paymentTouched, setPaymentTouched] = useState(false);
  useEffect(() => {
    if (!onlineProviders || onlineProviders.length === 0) return;
    // Prepaid (C.O.D.) accounts normally pay online. Tenants that explicitly
    // allow pro formas must be able to keep the customer's invoice selection.
    if (requiresPrepayment && !allowPrepaidInvoice) {
      setPaymentMethod((cur) =>
        onlineProviders.some((p: any) => p.provider === cur) ? cur : onlineProviders[0].provider,
      );
      return;
    }
    if (paymentTouched) return;
    setPaymentMethod(onlineProviders[0].provider);
  }, [onlineProviders, paymentTouched, requiresPrepayment, allowPrepaidInvoice]);



  // The collection branch is locked to the active storefront branch. Pricing,
  // stock and customer accounts are all scoped per-branch, so switching
  // branches means re-entering the other branch's storefront.
  const collectionBranch = activeBranch;

  // Delivery address fields
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);

  // Billing address (only shown when the tenant requires one)
  const { required: billingRequired } = useRequireBillingAddress();
  const [selectedBillingId, setSelectedBillingId] = useState<string | null>(null);
  const [sameAsDelivery, setSameAsDelivery] = useState(false);
  const [billing, setBilling] = useState({
    contact_name: "",
    company_name: "",
    line1: "",
    line2: "",
    city: "",
    province: "",
    postal_code: "",
    country: "South Africa",
    phone: "",
    email: "",
  });
  const [address, setAddress] = useState({
    contact_name: "",
    company_name: "",
    line1: "",
    line2: "",
    city: "",
    province: "",
    postal_code: "",
    phone: "",
    email: "",
  });

  // --- Address validation state -------------------------------------------
  // Errors only surface once a field has been left (blurred) or the customer
  // has attempted to place the order — Shopify-style, no shouting while typing.
  const [addressTouched, setAddressTouched] = useState<Record<string, boolean>>({});
  const [billingTouched, setBillingTouched] = useState<Record<string, boolean>>({});
  const [showAllErrors, setShowAllErrors] = useState(false);
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  const setFieldRef = (key: string) => (el: HTMLElement | null) => { fieldRefs.current[key] = el; };

  const addressErrors: AddressErrors = useMemo(
    () => (deliveryMethod === "delivery" ? validateAddress({ ...address, country: "South Africa" }) : {}),
    [address, deliveryMethod],
  );
  const billingErrors: AddressErrors = useMemo(
    () => (billingRequired ? validateAddress(billing, { requireProvince: false }) : {}),
    [billing, billingRequired],
  );
  const addrErr = (f: keyof AddressLike) =>
    showAllErrors || addressTouched[f as string] ? addressErrors[f] : undefined;
  const billErr = (f: keyof AddressLike) =>
    showAllErrors || billingTouched[f as string] ? billingErrors[f] : undefined;
  const errClass = (msg?: string) => (msg ? "border-destructive focus-visible:ring-destructive" : "");

  const focusField = (prefix: string, field: string) => {
    const el = fieldRefs.current[`${prefix}.${field}`];
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => (el as HTMLInputElement).focus?.(), 250);
  };

  // Pre-fill the delivery email with the signed-in customer's address.
  useEffect(() => {
    if (!user?.email) return;
    setAddress((p) => (p.email ? p : { ...p, email: user.email as string }));
  }, [user?.email]);


  const items = (cart?.order_items as any[]) ?? [];
  // A sample pack basket is charged as one flat fee with delivery included,
  // so the individual items carry no price of their own.
  const samplePackCart =
    samplePackConfig.enabled &&
    items.length > 0 &&
    items.every((item) => (item.spec as any)?.sample_pack === true);
  const subtotal = samplePackCart
    ? samplePackConfig.price
    : items.reduce((sum, item) => sum + Number(item.unit_price) * item.quantity, 0);

  // Split delivery: one print run, copies shared across several saved addresses.
  const splitAddressOptions = useDeliveryAddressOptions();
  const [splitDeliveryOn, setSplitDelivery] = useState(false);
  const [splitState, setSplitState] = useState<SplitDeliveryState | null>(null);

  // Build a Pack: this cart is one programme. Its locations, shares and packing
  // come from the programme; delivery always goes to those locations.
  // (A programme id left behind on a cart that no longer holds any of its documents is ignored.)
  const programmeId = items.some((i) => !!(i.spec as any)?.programme_document_id)
    ? (((cart as any)?.metadata?.programme_id as string | undefined) || undefined)
    : undefined;
  const programmeMode = !!programmeId;
  const programmeQuery = useProgramme(programmeId);
  const programme = programmeQuery.data ?? null;
  const packingPrices = usePackingPrices();
  const programmePacking = useMemo(
    () => (programme && packingPrices.data ? orderPacking(programme.plan, programme.status === "draft" ? null : programme.snapshot?.packing, packingPrices.data) : null),
    [programme, packingPrices.data],
  );
  const packingAmount = programmePacking && "total" in programmePacking ? programmePacking.total : 0;
  const programmeBlocker = !programmeMode ? null
    : programmeQuery.isLoading || packingPrices.isLoading ? "Still loading your programme — one moment."
    : !programme || !programmePacking ? "We could not load the programme for this cart. Open it from Build a Pack and choose Order now again."
    : "error" in programmePacking ? programmePacking.error
    : null;
  useEffect(() => { if (programmeMode) setDeliveryMethod("delivery"); }, [programmeMode, deliveryMethod]);
  // The programme's own reference is the natural purchase-order number; the customer can change it.
  const poPrefilled = useRef(false);
  useEffect(() => {
    if (!programme?.reference || poPrefilled.current) return;
    poPrefilled.current = true;
    setPoNumber((cur) => cur || (programme.reference as string));
  }, [programme?.reference]);

  const splitDelivery = programmeMode ? deliveryMethod === "delivery" : splitDeliveryOn && deliveryMethod === "delivery" && !samplePackCart;

  // Shipping quote (only relevant when delivery is selected)
  const [shippingQuote, setShippingQuote] = useState<ShippingQuoteResult | null>(null);
  const [quotingShipping, setQuotingShipping] = useState(false);
  const [shippingOptions, setShippingOptions] = useState<ShippingMethodOption[]>([]);
  const [selectedMethodId, setSelectedMethodId] = useState<string | null>(null);

  const quoteKey = useMemo(() => JSON.stringify({
    m: deliveryMethod,
    c: address.city.trim().toLowerCase(),
    p: address.postal_code.trim(),
    pv: address.province.trim().toLowerCase(),
    items: items.map((i) => ({ id: i.id, q: i.quantity })),
  }), [deliveryMethod, address.city, address.postal_code, address.province, items]);

  // 1. Resolve zone + list available shipping methods when address changes.
  useEffect(() => {
    if (deliveryMethod !== "delivery") {
      setShippingOptions([]);
      setSelectedMethodId(null);
      setShippingQuote(null);
      return;
    }
    if (!items.length) { setShippingOptions([]); return; }
    if (!address.city.trim() && !address.postal_code.trim() && !address.province.trim()) {
      setShippingOptions([]);
      return;
    }
    const handle = setTimeout(async () => {
      try {
        const res = await listShippingQuotes({
          tenantId: tenantId ?? null,
          branchId: collectionBranch?.id ?? null,
          address: {
            city: address.city,
            postal_code: address.postal_code,
            province: address.province,
            country: "ZA",
          },
          items,
          currency,
          convertFromBase,
        });
        setShippingOptions(res.options);
        // Auto-select cheapest if nothing selected or current selection no longer available.
        setSelectedMethodId((curr) => {
          if (curr && res.options.some((o) => o.methodId === curr)) return curr;
          const cheapest = [...res.options]
            .filter((o) => o.price != null)
            .sort((a, b) => (a.price ?? 0) - (b.price ?? 0))[0];
          return cheapest?.methodId ?? null;
        });
      } catch (err) {
        console.warn("[checkout] shipping options failed", err);
        setShippingOptions([]);
      }
    }, 350);
    return () => clearTimeout(handle);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quoteKey, tenantId, collectionBranch?.id, currency]);

  // 2. Quote the selected method (for label, zone, persisted method id, etc).
  useEffect(() => {
    if (deliveryMethod !== "delivery" || !selectedMethodId || !items.length) {
      setShippingQuote(null);
      return;
    }
    setQuotingShipping(true);
    (async () => {
      try {
        const q = await quoteShipping({
          tenantId: tenantId ?? null,
          branchId: collectionBranch?.id ?? null,
          address: {
            city: address.city,
            postal_code: address.postal_code,
            province: address.province,
            country: "ZA",
          },
          items,
          methodId: selectedMethodId,
          currency,
          convertFromBase,
        });
        setShippingQuote(q);
      } catch (err) {
        console.warn("[checkout] shipping quote failed", err);
        setShippingQuote(null);
      } finally {
        setQuotingShipping(false);
      }
    })();
  }, [selectedMethodId, quoteKey, tenantId, collectionBranch?.id, currency]);


  // Sample packs are sold delivered, so there is never a separate charge.
  const deliveryFee = samplePackCart
    ? 0
    : splitDelivery
    ? (splitState?.totalFee ?? 0)
    : deliveryMethod === "delivery"
    ? (shippingQuote?.price ?? 0)
    : 0;

  // Promo code / discount handling
  const [promoInput, setPromoInput] = useState("");
  const [promoBusy, setPromoBusy] = useState(false);
  const appliedDiscount = (cart as any)?.discount_snapshot as
    | { name: string; code?: string | null; kind: string; amount_applied: number } | null;
  const discountAmount = Number((cart as any)?.discount_amount ?? 0);

  const applyPromo = async () => {
    if (!cart?.id || !promoInput.trim()) return;
    setPromoBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke("branch-discount-apply", {
        body: {
          action: "apply", order_id: cart.id, code: promoInput.trim(),
          delivery_amount: deliveryFee, customer_email: user?.email ?? null,
        },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);
      toast.success("Discount applied");
      setPromoInput("");
      invalidateCart();
    } catch (e: any) {
      toast.error(e?.message ?? "Failed to apply code");
    } finally { setPromoBusy(false); }
  };

  const removePromo = async () => {
    if (!cart?.id) return;
    setPromoBusy(true);
    try {
      await supabase.functions.invoke("branch-discount-apply", {
        body: { action: "remove", order_id: cart.id },
      });
      toast.success("Discount removed");
      invalidateCart();
    } catch (e: any) {
      toast.error(e?.message ?? "Failed to remove discount");
    } finally { setPromoBusy(false); }
  };

  // Auto-evaluate best applicable automatic special whenever subtotal / delivery changes.
  // A manually-applied coupon/voucher takes precedence; the edge function only
  // touches an existing 'automatic' snapshot.
  useEffect(() => {
    if (!cart?.id) return;
    if (appliedDiscount && appliedDiscount.kind !== "automatic") return;
    const t = setTimeout(() => {
      supabase.functions.invoke("branch-discount-apply", {
        body: { action: "evaluate_auto", order_id: cart.id, delivery_amount: deliveryFee },
      }).then(() => invalidateCart()).catch(() => {});
    }, 500);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cart?.id, subtotal, deliveryFee]);

  // Demo mode: no VAT/tax line. Tenants will configure their own tax rules later.
  const total = Math.max(0, subtotal + packingAmount - discountAmount + deliveryFee);

  // Pay on account: an active credit facility, with room left on the account
  // once everything already owing is taken off the limit.
  const withinCreditLimit = availableCredit == null || total <= availableCredit;
  const canPayOnAccount = !!credit?.is_active && withinCreditLimit;
  // A customer with a live credit facility that covers this order is a 30-day
  // account customer: they pay on account only — no card, no EFT.
  const accountOnly = !companyMode && canPayOnAccount && !requiresPrepayment;

  // Account customers can only pay on account; anyone who drops out of that
  // state (order over the limit) falls back to the normal options.
  useEffect(() => {
    if (accountOnly) {
      setPaymentMethod("account");
    } else {
      setPaymentMethod((cur) => (cur === "account" ? (onlineProviders?.[0]?.provider ?? "offline") : cur));
    }
  }, [accountOnly, onlineProviders]);


  const storefrontGate = useBranchStorefrontGate(collectionBranch?.id);

  const handlePlaceOrder = async () => {
    if (!cart) return;
    if (storefrontGate.checkoutBlocked) {
      toast.error(storefrontGate.reason || "Checkout is temporarily unavailable for this branch.");
      return;
    }
    if (fulfilment.none) {
      toast.error("This store isn't accepting online orders at the moment.");
      return;
    }
    if (deliveryMethod === "collection" && !fulfilment.allowCollection) {
      toast.error("Collection isn't available from this store.");
      return;
    }
    if (deliveryMethod === "delivery" && !fulfilment.allowDelivery) {
      toast.error("Delivery isn't available from this store.");
      return;
    }
    if (deliveryMethod === "collection" && !collectionBranch) {
      toast.error("No collection branch selected");
      return;
    }
    if (programmeBlocker) {
      toast.error(programmeBlocker);
      return;
    }
    if (programmeMode && !splitState?.complete) {
      toast.error(splitState?.quoting
        ? "Still calculating delivery — one moment."
        : "Delivery to every location in your programme needs a price before you can order.");
      return;
    }
    if (splitDelivery && !splitState?.complete) {
      toast.error(splitState?.quoting
        ? "Still calculating delivery — one moment."
        : "Please allocate every copy to an address, with a delivery price for each, before continuing.");
      return;
    }
    if (!splitDelivery && deliveryMethod === "delivery" && Object.keys(addressErrors).length > 0) {
      setShowAllErrors(true);
      const f = firstInvalidField(addressErrors);
      if (f) focusField("delivery", f as string);
      toast.error("Please complete the delivery address before continuing.");
      return;
    }
    if (!splitDelivery && deliveryMethod === "delivery" && quotingShipping) {
      toast.error("Still calculating delivery — one moment.");
      return;
    }
    if (
      !samplePackCart &&
      !splitDelivery &&
      deliveryMethod === "delivery" &&
      (!shippingQuote || shippingQuote.price == null)
    ) {
      toast.error("Please choose a delivery address and option so we can add the delivery fee.");
      return;
    }

    if (billingRequired && Object.keys(billingErrors).length > 0) {
      setShowAllErrors(true);
      const f = firstInvalidField(billingErrors);
      if (f) focusField("billing", f as string);
      toast.error("Please complete your billing address before continuing.");
      return;
    }

    if (!legalAccept) {
      toast.error("Please accept the Terms & Conditions and Privacy Policy to continue.");
      return;
    }


    if (!approvalRequired && paymentMethod === "account" && !canPayOnAccount) {
      toast.error("This order can't be placed on account. Please choose another payment method.");
      return;
    }

    if (!companyMode && requiresPrepayment && !allowPrepaidInvoice && paymentMethod !== "stripe" && paymentMethod !== "payfast") {
      toast.error(
        "Your account must pay online at checkout (C.O.D.). Please select an online payment method.",
      );
      return;
    }


    if(companyQuery.isError){toast.error("Could not verify your company. Please retry.");return;}
    setIsSubmitting(true);
    try {
      const payingOnline = !approvalRequired && (paymentMethod === "stripe" || paymentMethod === "payfast");
      if (payingOnline) setRedirecting(true);

      const cleanAddress = normalizeAddress(address);
      const cleanBilling = normalizeAddress(billing);

      const newOrderId = await placeOrder.mutateAsync({
        cartOrderId: cart.id,
        holdForPayment: payingOnline,
        paymentMethod: approvalRequired ? "company_approval" : paymentMethod,
        deliveryMethod,
        poNumber: poNumber.trim() || undefined,
        costCentre: costCentre.trim() || undefined,
        notes: notes.trim() || undefined,
        deliveryAddress: deliveryMethod === "delivery"
          ? (splitDelivery && splitState?.consignments[0] ? splitState.consignments[0].address : cleanAddress)
          : undefined,
        consignments: splitDelivery ? splitState?.consignments : undefined,
        billingAddress: billingRequired ? cleanBilling : undefined,
        branchId: deliveryMethod === "collection" ? collectionBranch?.id : undefined,
        deliveryAmount: deliveryFee,
        deliveryMethodCode: splitDelivery ? "Split delivery" : shippingQuote?.methodLabel ?? undefined,
        deliveryZoneCode: splitDelivery ? undefined : shippingQuote?.zoneCode ?? undefined,
        deliveryBillableKg: splitDelivery
          ? splitState?.consignments.reduce((s, c) => s + (c.billableKg ?? 0), 0)
          : shippingQuote?.billableKg ?? undefined,
        samplePack: samplePackCart,
        programme: programmeMode && programmeId ? { id: programmeId, packingAmount } : undefined,
      });

      // Record immutable Terms / Privacy acceptance against the new order.
      if (tenantId && legalAccept) {
        try {
          await supabase.from("order_legal_acceptances").insert({
            order_id: newOrderId,
            tenant_id: tenantId,
            branch_id: collectionBranch?.id ?? activeBranch?.id ?? null,
            user_id: user?.id ?? null,
            terms_updated_at: legalAccept.terms_updated_at,
            privacy_updated_at: legalAccept.privacy_updated_at,
            user_agent: navigator.userAgent.slice(0, 500),
          });
        } catch (e) {
          console.warn("Failed to record legal acceptance:", e);
        }
      }


      if(approvalRequired){ navigate(tenantPath(`account/approvals/${newOrderId}`)); return; }

      // Persist PO / cost centre on the new order (best-effort).
      if (paymentMethod === "account") {
        try {
          const { data: existing } = await supabase
            .from("orders")
            .select("metadata")
            .eq("id", newOrderId)
            .maybeSingle();
          await supabase
            .from("orders")
            .update({
              metadata: {
                ...((existing?.metadata as any) ?? {}),
                payment_method: "account",
                credit_account_id: credit?.id ?? null,
                payment_terms_days: credit?.payment_terms_days ?? null,
                mis_account_number: credit?.account_ref ?? null,
              },
            } as any)
            .eq("id", newOrderId);
        } catch (e) {
          console.warn("Failed to flag on-account payment:", e);
        }
      }

      if (poNumber.trim() || costCentre.trim()) {
        try {
          await supabase
            .from("orders")
            .update({
              po_number: poNumber.trim() || null,
              cost_centre: costCentre.trim() || null,
            })
            .eq("id", newOrderId);
        } catch (e) {
          console.warn("Failed to persist PO/cost centre:", e);
        }
      }

      // Save the billing address to the customer's address book so it is
      // pre-selected next time (only when they typed a new one).
      if (billingRequired && user && !selectedBillingId && cleanBilling.line1.trim()) {
        try {
          await createSavedAddress.mutateAsync({
            address_type: "billing",
            is_default: true,
            contact_name: cleanBilling.contact_name || null,
            company_name: cleanBilling.company_name || null,
            phone: cleanBilling.phone || null,
            email: cleanBilling.email || null,
            line1: cleanBilling.line1 || null,
            line2: cleanBilling.line2 || null,
            city: cleanBilling.city || null,
            province: cleanBilling.province || null,
            postal_code: cleanBilling.postal_code || null,
            country: cleanBilling.country || "South Africa",
          });
        } catch (e) {
          console.warn("Failed to save billing address to address book:", e);
        }
      }

      // Save delivery address to the customer's address book if requested.
      if (saveAddress && !splitDelivery && deliveryMethod === "delivery" && user && cleanAddress.line1.trim()) {
        try {
          await createSavedAddress.mutateAsync({
            address_type: "delivery",
            contact_name: cleanAddress.contact_name || null,
            company_name: cleanAddress.company_name || null,
            phone: cleanAddress.phone || null,
            email: cleanAddress.email || null,
            line1: cleanAddress.line1 || null,
            line2: cleanAddress.line2 || null,
            city: cleanAddress.city || null,
            province: cleanAddress.province || null,
            postal_code: cleanAddress.postal_code || null,
            country: "South Africa",
          });
        } catch (e) {
          console.warn("Failed to save address to address book:", e);
        }
      }

      // Online payment selected — create payment session and redirect
      if (payingOnline) {
        const origin = window.location.origin;
        const returnUrl = `${origin}${tenantPath(`orders/${newOrderId}/confirmation`)}`;
        const cancelUrl = `${origin}${tenantPath("checkout")}?payment=cancelled`;
        const { startHostedPayment } = await import("@/lib/payments/redirectToHostedPayment");
        await startHostedPayment({
          orderId: newOrderId,
          provider: paymentMethod,
          returnUrl,
          cancelUrl,
        });
        // We're navigating away — bail out without falling through to confirmation.
        return;
      }

      navigate(tenantPath(`orders/${newOrderId}/confirmation`));
    } catch (err: any) {
      setRedirecting(false);
      toast.error("Failed to place order", { description: err.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  // While handing off to the gateway we deliberately keep the cart — but the
  // page is navigating away, so show a redirect notice rather than any
  // transient empty state.
  if (redirecting) {
    return (
      <div className="flex flex-col items-center justify-center py-20 space-y-4">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        <h2 className="text-xl font-semibold text-foreground">Redirecting to secure payment…</h2>
        <p className="text-muted-foreground text-sm">
          Your basket is kept until the payment is confirmed.
        </p>
      </div>
    );
  }

  if (!cart || items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 space-y-4">
        <ShoppingBag className="h-16 w-16 text-muted-foreground/40" />
        <h2 className="text-xl font-semibold text-foreground">Nothing to checkout</h2>
        <p className="text-muted-foreground text-sm">Your cart is empty.</p>
        <Button onClick={() => navigate(tenantPath("orders/new"))}>Start Shopping</Button>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-4">
      <PortalHeader title="Checkout" description="Review your details and place your order" actions={
        <Button variant="outline" size="sm" onClick={() => navigate(tenantPath("cart"))}>
          <ArrowLeft className="h-4 w-4 mr-1.5" />
          Back to Cart
        </Button>
      } />

      <div className="grid grid-cols-1 items-start min-[900px]:grid-cols-[minmax(0,1fr)_320px] gap-4">
        {/* Left: Form */}
        <div className="min-w-0 space-y-4 [&>div:first-child]:rounded-xl [&>div:first-child]:bg-card [&>div:first-child]:p-3">
          {/* Account — inline auth */}
          <CheckoutAuth />

          {/* Delivery Method */}
          <div className="min-w-0 border border-border bg-card rounded-xl p-4 space-y-3">
            <h3 className="-mx-4 -mt-4 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">Delivery Method</h3>
            {fulfilment.none ? (
              <p className="text-sm text-destructive">
                This store isn't accepting online orders at the moment — no delivery or
                collection option has been set up. Please contact us to place your order.
              </p>
            ) : programmeMode ? (
              <p className="text-sm text-muted-foreground">
                Delivery — to each location in your programme
              </p>
            ) : fulfilment.allowCollection && fulfilment.allowDelivery ? (
              <RadioGroup
                value={deliveryMethod}
                onValueChange={(v) => setDeliveryMethod(v as "collection" | "delivery")}
                className="space-y-2"
              >
                <div className="flex items-center gap-3 rounded-lg border border-border px-3 has-[[data-state=checked]]:border-primary/50 has-[[data-state=checked]]:bg-primary/5">
                  <RadioGroupItem value="collection" id="collection" />
                  <Label htmlFor="collection" className="min-w-0 flex-1 cursor-pointer py-3 text-sm leading-5">
                    Collection — Pick up from our branch
                  </Label>
                </div>
                <div className="flex items-center gap-3 rounded-lg border border-border px-3 has-[[data-state=checked]]:border-primary/50 has-[[data-state=checked]]:bg-primary/5">
                  <RadioGroupItem value="delivery" id="delivery" />
                  <Label htmlFor="delivery" className="min-w-0 flex-1 cursor-pointer py-3 text-sm leading-5">
                    Delivery — Ship to your address
                  </Label>
                </div>
              </RadioGroup>
            ) : (
              <p className="text-sm text-muted-foreground">
                {fulfilment.allowDelivery
                  ? "Delivery — Ship to your address"
                  : "Collection — Pick up from our branch"}
              </p>
            )}


            {/* Branch is locked to the active storefront branch */}
            {deliveryMethod === "collection" && collectionBranch && (
              <div className="mt-3 rounded-md border border-border bg-muted/30 p-3">
                <div className="flex items-start gap-3">
                  <MapPin className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
                  <div className="flex-1 min-w-0">
                    <div className="text-xs text-muted-foreground">Collection Branch</div>
                    <div className="text-sm font-medium text-foreground">
                      {collectionBranch.name}
                      {collectionBranch.city ? ` — ${collectionBranch.city}` : ""}
                    </div>
                    {liveBranches.length > 1 && (
                      <button
                        type="button"
                        onClick={() => setShowBranchSwitch(true)}
                        className="mt-1 text-xs text-primary hover:underline"
                      >
                        Change branch
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Change-branch confirmation */}
          <AlertDialog open={showBranchSwitch} onOpenChange={setShowBranchSwitch}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Switch to a different branch?</AlertDialogTitle>
                <AlertDialogDescription asChild>
                  <div className="space-y-2 text-sm">
                    <p>
                      You're currently checking out at <strong>{collectionBranch?.name}</strong>.
                      Each branch has its own pricing, stock and lead times, and your
                      customer account is registered against this branch.
                    </p>
                    <p>
                      If you switch branches we'll send you to that branch's storefront
                      — your cart items may need to be re-added so they can be re-priced
                      against the new branch's rate card.
                    </p>
                  </div>
                </AlertDialogDescription>
              </AlertDialogHeader>
              <div className="grid gap-2 max-h-72 overflow-y-auto py-2">
                {liveBranches
                  .filter((b) => b.id !== collectionBranch?.id)
                  .map((b) => (
                    <button
                      key={b.id}
                      onClick={() => {
                        const seg = branchUrlSlug(b);
                        const target = isSubdomain ? `/${seg}/checkout` : `/t/${slug}/${seg}/checkout`;
                        window.location.href = target;
                      }}
                      className="flex items-start gap-2 rounded-md border border-border bg-background p-3 text-left hover:border-primary/40 hover:bg-primary/5"
                    >
                      <MapPin className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
                      <div>
                        <div className="text-sm font-medium text-foreground">{b.name}</div>
                        {b.city && <div className="text-xs text-muted-foreground">{b.city}</div>}
                      </div>
                    </button>
                  ))}
              </div>
              <AlertDialogFooter>
                <AlertDialogCancel>Stay here</AlertDialogCancel>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>

          {/* Delivery Address */}
          {deliveryMethod === "delivery" && (
            <div className="min-w-0 border border-border bg-card rounded-xl p-4 space-y-3">
              <h3 className="-mx-4 -mt-4 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">{programmeMode ? "Delivery locations" : "Delivery Address"}</h3>
              {!programmeMode && user && splitAddressOptions.length >= 2 && !samplePackCart && (
                <label className="flex items-center justify-between gap-3 rounded-md border border-border p-3 cursor-pointer">
                  <span>
                    <span className="block text-sm font-medium text-foreground">Send to several addresses</span>
                    <span className="block text-xs text-muted-foreground">Split copies between your saved branches or offices.</span>
                  </span>
                  <Switch checked={splitDelivery} onCheckedChange={setSplitDelivery} aria-label="Send to several addresses" />
                </label>
              )}
              {programmeMode ? (
                programme ? (
                  <ProgrammeCheckoutDelivery
                    plan={programme.plan}
                    items={items}
                    tenantId={tenantId ?? null}
                    branchId={collectionBranch?.id ?? null}
                    currency={currency}
                    email={user?.email ?? ""}
                    editPath={tenantPath(`programmes/${programme.id}?step=review`)}
                    convertFromBase={convertFromBase}
                    formatPrice={formatPrice}
                    onChange={setSplitState}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">{programmeBlocker}</p>
                )
              ) : splitDelivery ? (
                <SplitDeliveryMatrix
                  items={items}
                  tenantId={tenantId ?? null}
                  branchId={collectionBranch?.id ?? null}
                  currency={currency}
                  convertFromBase={convertFromBase}
                  formatPrice={formatPrice}
                  onChange={setSplitState}
                />
              ) : (
              <>
              {user && (
                <AddressPicker
                  companyId={companyMode ? company?.companyId : undefined}
              readOnly={companyMode}
              selectedId={selectedAddressId}
                  onSelect={(addr) => {
                    setSelectedAddressId(addr.id);
                    setAddress({
                      contact_name: addr.contact_name ?? "",
                      company_name: addr.company_name ?? "",
                      line1: addr.line1 ?? "",
                      line2: addr.line2 ?? "",
                      city: addr.city ?? "",
                      province: addr.province ?? "",
                      postal_code: addr.postal_code ?? "",
                      phone: addr.phone ?? "",
                      email: addr.email ?? "",
                    });
                    setSaveAddress(false);
                  }}
                />
              )}

              <p className="text-xs text-muted-foreground">
                Fields marked * are required so we know exactly where this is going.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Contact Name *</Label>
                  <Input
                    ref={setFieldRef("delivery.contact_name") as any}
                    value={address.contact_name}
                    onChange={(e) => setAddress((p) => ({ ...p, contact_name: e.target.value }))}
                    onBlur={() => setAddressTouched((t) => ({ ...t, contact_name: true }))}
                    className={errClass(addrErr("contact_name"))}
                    placeholder="John Smith"
                  />
                  <FieldError message={addrErr("contact_name")} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Company</Label>
                  <Input
                    ref={setFieldRef("delivery.company_name") as any}
                    value={address.company_name}
                    onChange={(e) => setAddress((p) => ({ ...p, company_name: e.target.value }))}
                    onBlur={() => setAddressTouched((t) => ({ ...t, company_name: true }))}
                    className={errClass(addrErr("company_name"))}
                    placeholder="Acme Corp"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Address Line 1 *</Label>
                <Input
                  ref={setFieldRef("delivery.line1") as any}
                  value={address.line1}
                  onChange={(e) => setAddress((p) => ({ ...p, line1: e.target.value }))}
                  onBlur={() => setAddressTouched((t) => ({ ...t, line1: true }))}
                  className={errClass(addrErr("line1"))}
                  placeholder="123 Main Street"
                />
                <FieldError message={addrErr("line1")} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Address Line 2</Label>
                <Input
                  value={address.line2}
                  onChange={(e) => setAddress((p) => ({ ...p, line2: e.target.value }))}
                  placeholder="Suite 4B"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">City *</Label>
                  <Input
                    ref={setFieldRef("delivery.city") as any}
                    value={address.city}
                    onChange={(e) => setAddress((p) => ({ ...p, city: e.target.value }))}
                    onBlur={() => setAddressTouched((t) => ({ ...t, city: true }))}
                    className={errClass(addrErr("city"))}
                  />
                  <FieldError message={addrErr("city")} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Province *</Label>
                  <Select
                    value={address.province}
                    onValueChange={(v) => {
                      setAddress((p) => ({ ...p, province: v }));
                      setAddressTouched((t) => ({ ...t, province: true }));
                    }}
                  >
                    <SelectTrigger
                      ref={setFieldRef("delivery.province") as any}
                      className={errClass(addrErr("province"))}
                    >
                      <SelectValue placeholder="Select…" />
                    </SelectTrigger>
                    <SelectContent>
                      {[
                        "Eastern Cape","Free State","Gauteng","KwaZulu-Natal",
                        "Limpopo","Mpumalanga","Northern Cape","North West","Western Cape",
                      ].map((p) => (
                        <SelectItem key={p} value={p}>{p}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldError message={addrErr("province")} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Postal Code *</Label>
                  <Input
                    ref={setFieldRef("delivery.postal_code") as any}
                    inputMode="numeric"
                    maxLength={10}
                    value={address.postal_code}
                    onChange={(e) => setAddress((p) => ({ ...p, postal_code: e.target.value }))}
                    onBlur={() => setAddressTouched((t) => ({ ...t, postal_code: true }))}
                    className={errClass(addrErr("postal_code"))}
                  />
                  <FieldError message={addrErr("postal_code")} />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Phone *</Label>
                  <Input
                    ref={setFieldRef("delivery.phone") as any}
                    inputMode="tel"
                    value={address.phone}
                    onChange={(e) => setAddress((p) => ({ ...p, phone: e.target.value }))}
                    onBlur={() => setAddressTouched((t) => ({ ...t, phone: true }))}
                    className={errClass(addrErr("phone"))}
                    placeholder="082 123 4567"
                  />
                  <FieldError message={addrErr("phone")} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Email *</Label>
                  <Input
                    ref={setFieldRef("delivery.email") as any}
                    type="email"
                    value={address.email}
                    onChange={(e) => setAddress((p) => ({ ...p, email: e.target.value }))}
                    onBlur={() => setAddressTouched((t) => ({ ...t, email: true }))}
                    className={errClass(addrErr("email"))}
                  />
                  <FieldError message={addrErr("email")} />
                </div>
              </div>
              {user && (
                <label className="flex items-center gap-2 pt-1 text-xs text-muted-foreground cursor-pointer">
                  <Checkbox
                    checked={saveAddress}
                    onCheckedChange={(v) => setSaveAddress(!!v)}
                  />
                  Save this address for next time
                </label>
              )}
              </>
              )}
            </div>
          )}

          {/* Billing Address */}
          {billingRequired && (
            <div className="min-w-0 border border-border bg-card rounded-xl p-4 space-y-3">
              <h3 className="-mx-4 -mt-4 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">Billing Address</h3>
              <p className="text-xs text-muted-foreground">
                We need these details for your invoice. You only have to enter them once.
              </p>

              {user && (
                <AddressPicker
                  addressType="billing"
                  selectedId={selectedBillingId}
                  onSelect={(addr) => {
                    setSelectedBillingId(addr.id);
                    setSameAsDelivery(false);
                    setBilling({
                      contact_name: addr.contact_name ?? "",
                      company_name: addr.company_name ?? "",
                      line1: addr.line1 ?? "",
                      line2: addr.line2 ?? "",
                      city: addr.city ?? "",
                      province: addr.province ?? "",
                      postal_code: addr.postal_code ?? "",
                      country: addr.country ?? "South Africa",
                      phone: addr.phone ?? "",
                      email: addr.email ?? "",
                    });
                  }}
                />
              )}

              {deliveryMethod === "delivery" && (
                <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
                  <Checkbox
                    checked={sameAsDelivery}
                    onCheckedChange={(v) => {
                      const on = !!v;
                      setSameAsDelivery(on);
                      if (on) {
                        setSelectedBillingId(null);
                        setBilling((p) => ({
                          ...p,
                          contact_name: address.contact_name,
                          company_name: address.company_name,
                          line1: address.line1,
                          line2: address.line2,
                          city: address.city,
                          province: address.province,
                          postal_code: address.postal_code,
                          phone: address.phone,
                          email: address.email,
                        }));
                      }
                    }}
                  />
                  Same as delivery address
                </label>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Contact Name *</Label>
                  <Input
                    ref={setFieldRef("billing.contact_name") as any}
                    value={billing.contact_name}
                    onChange={(e) => setBilling((p) => ({ ...p, contact_name: e.target.value }))}
                    onBlur={() => setBillingTouched((t) => ({ ...t, contact_name: true }))}
                    className={errClass(billErr("contact_name"))}
                    placeholder="John Smith"
                  />
                  <FieldError message={billErr("contact_name")} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Company</Label>
                  <Input
                    ref={setFieldRef("billing.company_name") as any}
                    value={billing.company_name}
                    onChange={(e) => setBilling((p) => ({ ...p, company_name: e.target.value }))}
                    onBlur={() => setBillingTouched((t) => ({ ...t, company_name: true }))}
                    className={errClass(billErr("company_name"))}
                    placeholder="Acme Corp"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Address Line 1 *</Label>
                <Input
                  ref={setFieldRef("billing.line1") as any}
                  value={billing.line1}
                  onChange={(e) => setBilling((p) => ({ ...p, line1: e.target.value }))}
                  onBlur={() => setBillingTouched((t) => ({ ...t, line1: true }))}
                  className={errClass(billErr("line1"))}
                  placeholder="123 Main Street"
                />
                <FieldError message={billErr("line1")} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Address Line 2</Label>
                <Input
                  value={billing.line2}
                  onChange={(e) => setBilling((p) => ({ ...p, line2: e.target.value }))}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">City *</Label>
                  <Input
                    ref={setFieldRef("billing.city") as any}
                    value={billing.city}
                    onChange={(e) => setBilling((p) => ({ ...p, city: e.target.value }))}
                    onBlur={() => setBillingTouched((t) => ({ ...t, city: true }))}
                    className={errClass(billErr("city"))}
                  />
                  <FieldError message={billErr("city")} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Province</Label>
                  <Input
                    value={billing.province}
                    onChange={(e) => setBilling((p) => ({ ...p, province: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Postal Code *</Label>
                  <Input
                    ref={setFieldRef("billing.postal_code") as any}
                    value={billing.postal_code}
                    onChange={(e) => setBilling((p) => ({ ...p, postal_code: e.target.value }))}
                    onBlur={() => setBillingTouched((t) => ({ ...t, postal_code: true }))}
                    className={errClass(billErr("postal_code"))}
                  />
                  <FieldError message={billErr("postal_code")} />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Country *</Label>
                  <Input
                    value={billing.country}
                    onChange={(e) => setBilling((p) => ({ ...p, country: e.target.value }))}
                  />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Phone *</Label>
                  <Input
                    ref={setFieldRef("billing.phone") as any}
                    value={billing.phone}
                    onChange={(e) => setBilling((p) => ({ ...p, phone: e.target.value }))}
                    onBlur={() => setBillingTouched((t) => ({ ...t, phone: true }))}
                    className={errClass(billErr("phone"))}
                  />
                  <FieldError message={billErr("phone")} />
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Email *</Label>
                  <Input
                    ref={setFieldRef("billing.email") as any}
                    type="email"
                    value={billing.email}
                    onChange={(e) => setBilling((p) => ({ ...p, email: e.target.value }))}
                    onBlur={() => setBillingTouched((t) => ({ ...t, email: true }))}
                    className={errClass(billErr("email"))}
                  />
                  <FieldError message={billErr("email")} />
                </div>
              </div>
            </div>
          )}

          {/* Delivery Options */}
          {deliveryMethod === "delivery" && !splitDelivery && shippingOptions.length > 0 && (
            <div className="min-w-0 border border-border bg-card rounded-xl p-4 space-y-3">
              <h3 className="-mx-4 -mt-4 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">Delivery Option</h3>
              <RadioGroup
                value={selectedMethodId ?? ""}
                onValueChange={setSelectedMethodId}
                className="space-y-2"
              >
                {shippingOptions.map((o) => (
                  <div key={o.methodId} className="flex items-center justify-between gap-3 rounded-md border border-border p-3 hover:border-primary/40">
                    <div className="flex items-start gap-2">
                      <RadioGroupItem value={o.methodId} id={`sm-${o.methodId}`} className="mt-1" />
                      <Label htmlFor={`sm-${o.methodId}`} className="min-w-0 flex-1 cursor-pointer py-3 text-sm leading-5">
                        <div className="text-sm font-medium text-foreground">{o.label}</div>
                        {o.description && (
                          <div className="text-xs text-muted-foreground">{o.description}</div>
                        )}
                      </Label>
                    </div>
                    <div className="font-mono text-sm text-foreground shrink-0">
                      {o.price != null ? formatPrice(o.price, o.currency) : "—"}
                    </div>
                  </div>
                ))}
              </RadioGroup>
            </div>
          )}

          {/* Payment Method */}
          <div className="min-w-0 border border-border bg-card rounded-xl p-4 space-y-3">
            <h3 className="-mx-4 -mt-4 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">Payment Method</h3>
            {approvalRequired ? <p className="text-sm text-muted-foreground">This request goes to {company?.companyName} for company approval. Your administrator arranges upfront payment afterwards; nothing goes to production yet.</p> : providersLoading ? (
              <div className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Loading payment options…
              </div>
            ) : (
              <RadioGroup
                value={paymentMethod}
                onValueChange={(v) => { setPaymentTouched(true); setPaymentMethod(v); }}
                className="space-y-2"
              >
                {!accountOnly && (onlineProviders ?? []).map((p) => (
                  <div key={p.provider} className="flex items-center gap-3 rounded-lg border border-border px-3 has-[[data-state=checked]]:border-primary/50 has-[[data-state=checked]]:bg-primary/5">
                    <RadioGroupItem value={p.provider} id={`pm-${p.provider}`} />
                    <Label htmlFor={`pm-${p.provider}`} className="min-w-0 flex-1 cursor-pointer py-3 text-sm leading-5">
                      {p.display_label || (p.provider === "stripe" ? "Pay by Card" : "PayFast")}
                      {p.mode === "test" && (
                        <span className="ml-2 text-xs text-muted-foreground">(sandbox)</span>
                      )}
                    </Label>
                  </div>
                ))}
                {!companyMode && credit?.is_active && !requiresPrepayment && canPayOnAccount && (
                  <div className="flex items-start gap-3 rounded-lg border border-border px-3 has-[[data-state=checked]]:border-primary/50 has-[[data-state=checked]]:bg-primary/5">
                    <RadioGroupItem value="account" id="pm-account" className="mt-3.5" />
                    <Label htmlFor="pm-account" className="min-w-0 flex-1 cursor-pointer py-3 text-sm leading-5">
                      Pay on account
                      {credit.payment_terms_days != null && (
                        <span className="ml-1 text-muted-foreground">
                          ({credit.payment_terms_days} day terms)
                        </span>
                      )}
                    </Label>
                  </div>
                )}
                {credit?.is_active && !requiresPrepayment && !canPayOnAccount && (
                  <p className="text-xs text-muted-foreground">
                    This order takes you over your available credit, so please choose one of the
                    payment options above.
                  </p>
                )}
                {(companyMode || !requiresPrepayment || allowPrepaidInvoice) && !accountOnly && (
                  <div className="flex items-center gap-3 rounded-lg border border-border px-3 has-[[data-state=checked]]:border-primary/50 has-[[data-state=checked]]:bg-primary/5">
                    <RadioGroupItem value="offline" id="pm-offline" />
                    <Label htmlFor="pm-offline" className="min-w-0 flex-1 cursor-pointer py-3 text-sm leading-5">
                      Pay by invoice — we'll email a Pro Forma with banking details
                    </Label>
                  </div>
                )}
                {accountOnly && (
                  <p className="text-xs text-muted-foreground">
                    Your account is on {credit?.payment_terms_days ?? 30} day terms, so this order is
                    invoiced to your account — no payment is needed now.
                  </p>
                )}
                {requiresPrepayment && (
                  <p className="text-xs text-muted-foreground">
                    {(onlineProviders ?? []).length > 0
                      ? "Your account is set to pay on order (C.O.D.), so payment is made online at checkout."
                      : "Your account is set to pay on order (C.O.D.), but no online payment method is available right now. Please contact us to complete this order."}
                  </p>
                )}
              </RadioGroup>
            )}

          </div>

          {/* PO / Cost Centre (optional) */}
          <div className="min-w-0 border border-border bg-card rounded-xl p-4 space-y-3">
            <h3 className="-mx-4 -mt-4 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">Reference (optional)</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">PO Number</Label>
                <Input
                  value={poNumber}
                  onChange={(e) => setPoNumber(e.target.value)}
                  placeholder="e.g. PO-2025-0142"
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Cost Centre</Label>
                <Input
                  value={costCentre}
                  onChange={(e) => setCostCentre(e.target.value)}
                  placeholder="e.g. Marketing"
                />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Shown on your invoice and order details for reconciliation.
            </p>
          </div>

          {/* Notes */}
          <div className="min-w-0 border border-border bg-card rounded-xl p-4 space-y-3">
            <h3 className="-mx-4 -mt-4 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">Special Instructions</h3>
            <Textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Any special requirements or notes for this order..."
              rows={3}
            />
          </div>
        </div>

        {/* Right: Order Summary */}
        <div className="min-w-0 border border-border bg-card rounded-xl p-4 space-y-4 h-fit min-[900px]:sticky min-[900px]:top-6">
          <h3 className="-mx-4 -mt-4 border-b border-border px-4 py-3 text-sm font-semibold text-foreground">Order Summary</h3>
          <div className="space-y-2">
            {items.map((item: any) => (
              <div key={item.id} className="flex items-center gap-3 border-b border-border/60 pb-3 last:border-0 last:pb-0 text-sm">
                <CartProductCover name={item.title || "Untitled"} productName={item.product_families?.name ?? "Document"}
                  productFamilyId={item.product_family_id} spec={item.spec}
                  documents={[...(item.documents ?? [])].sort((a, b) => a.sort_order - b.sort_order)}
                  sections={[...(item.document_sections ?? [])].sort((a, b) => a.sort_order - b.sort_order)} />
                <div className="min-w-0 flex-1">
                  <p className="break-words font-medium text-foreground">{item.title || "Untitled"}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">{item.product_families?.name ?? "Document"} · Qty {item.quantity}</p>
                </div>
                <span className="text-sm tabular-nums font-medium text-foreground shrink-0">
                  {formatPrice(toGross(Number(item.unit_price) * item.quantity), currency)}
                </span>
              </div>
            ))}
          </div>
          {programmeMode && programmePacking && "lines" in programmePacking && programmePacking.lines.map((line, i) => (
            <div key={i} className="flex items-center justify-between gap-2 text-sm">
              <span className="min-w-0 flex-1 break-words text-muted-foreground pr-2">
                Packing — {line.description}: {line.pack_name || "pack"} × {line.quantity}
              </span>
              <span className="font-mono text-foreground shrink-0">{formatPrice(toGross(line.total ?? 0), currency)}</span>
            </div>
          ))}
          {programmeBlocker && (
            <p className="text-xs text-destructive" role="alert">{programmeBlocker}</p>
          )}
          {showVatBreakdown && (
            <p className="text-[10px] text-muted-foreground -mt-1">Line prices shown {inclSuffix}.</p>
          )}
          <div className="border-t border-border pt-3">
            <PriceTotals
              currency={currency}
              subtotalNet={subtotal + packingAmount}
              deliveryNet={deliveryMethod === "delivery" && (splitDelivery || shippingQuote?.price != null) ? deliveryFee : 0}
              discountNet={discountAmount}
              compact
              extras={
                deliveryMethod === "delivery" && splitDelivery ? (
                  <div className="text-[11px] text-muted-foreground">
                    Delivery to {splitState?.consignments.length ?? 0} {splitState?.consignments.length === 1 ? "address" : "addresses"}
                  </div>
                ) : deliveryMethod === "delivery" && shippingQuote && (
                  <div className="text-[11px] text-muted-foreground">
                    Billable weight: {shippingQuote.billableKg.toFixed(2)}kg
                    {shippingQuote.methodLabel && ` • ${shippingQuote.methodLabel}`}
                  </div>
                )
              }
            />
            {appliedDiscount && (
              <div className="mt-2 flex items-center gap-1.5 text-[11px] text-primary">
                <TicketPercent className="h-3 w-3" />
                {appliedDiscount.name}
                {appliedDiscount.code && (
                  <code className="text-[10px] bg-primary/5 px-1 rounded">
                    {appliedDiscount.code}
                  </code>
                )}
              </div>
            )}
            {deliveryMethod === "delivery" && !splitDelivery && shippingQuote?.price == null && (
              <div className="mt-1 text-xs text-muted-foreground">Enter address for delivery pricing.</div>
            )}
          </div>

          {/* Promo code */}
          <div className="border-t border-border pt-3 space-y-2">
            {appliedDiscount && appliedDiscount.kind !== "automatic" ? (
              <div className="flex items-center justify-between text-sm bg-primary/5 border border-primary/20 rounded-md px-3 py-2">
                <span className="flex items-center gap-2 text-primary">
                  <TicketPercent className="h-4 w-4" />
                  <span className="font-medium">{appliedDiscount.code ?? appliedDiscount.name}</span>
                  <span className="text-xs text-muted-foreground">applied</span>
                </span>
                <Button variant="ghost" size="sm" onClick={removePromo} disabled={promoBusy}>
                  <X className="h-3.5 w-3.5" />
                </Button>
              </div>
            ) : (
              <div className="space-y-1.5">
                <Label htmlFor="promo" className="text-xs text-muted-foreground">Promo code</Label>
                <div className="flex gap-2">
                  <Input
                    id="promo"
                    value={promoInput}
                    onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                    placeholder="Enter code"
                    className="uppercase"
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); applyPromo(); } }}
                  />
                  <Button
                    variant="outline"
                    onClick={applyPromo}
                    disabled={!promoInput.trim() || promoBusy}
                  >
                    {promoBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Apply"}
                  </Button>
                </div>
              </div>
            )}
          </div>
          {storefrontGate.checkoutBlocked && (
            <div className="rounded-md border border-border bg-muted p-3 text-sm text-foreground flex items-start gap-2">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{storefrontGate.reason}</span>
            </div>
          )}
          <CheckoutLegalConsent
            tenantId={tenantId ?? null}
            termsHref={tenantPath("terms")}
            privacyHref={tenantPath("privacy")}
            onChange={setLegalAccept}
          />
          <Button
            className="w-full"
            onClick={handlePlaceOrder}
            disabled={
              isSubmitting || companyQuery.isLoading || companyQuery.isError || !user || storefrontGate.checkoutBlocked || !legalAccept || providersLoading || invoiceOptionLoading ||
              (deliveryMethod === "delivery" && !splitDelivery && (quotingShipping || !shippingQuote || shippingQuote.price == null)) ||
              (splitDelivery && !splitState?.complete)
            }

          >
            {isSubmitting ? (
              <>
                <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                Placing Order…
              </>
            ) : (
              approvalRequired ? "Send for approval" : paymentMethod === "offline" || paymentMethod === "account"
                ? "Place Order"
                : "Place Order & Pay"
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
