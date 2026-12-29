import { useNavigate } from "react-router-dom";
import { useTenantSlug } from "@/hooks/useTenantSlug";
import { useCart, useRemoveCartItem, useEditCartItem } from "@/hooks/useCart";
import { useSaveCartAsQuote } from "@/hooks/useQuotes";
import { useAuth } from "@/hooks/useAuth";
import { useRegionalPricing } from "@/hooks/useRegionalPricing";
import { formatPrice } from "@/lib/formatCurrency";
import { usePriceDisplay } from "@/lib/tax/usePriceDisplay";
import PriceTotals from "@/components/order/PriceTotals";
import CartProductCover from "@/components/customer/CartProductCover";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Trash2, ShoppingBag, ArrowRight, Plus, Loader2, Pencil, FileText } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import CheckoutAuth from "@/components/checkout/CheckoutAuth";
import { useTenantContext } from "@/hooks/useTenantContext";
import { useStorefrontPages } from "@/hooks/useStorefrontPages";

export default function Cart() {
  const { tenantPath } = useTenantSlug();
  const navigate = useNavigate();
  const { data: cart, isLoading } = useCart();
  const { region } = useRegionalPricing();
  const { toGross, showVatBreakdown, inclSuffix } = usePriceDisplay();
  // Prefer the currency stamped on the cart order itself (set at first add),
  // falling back to the active region for empty carts.
  const currency = (cart?.currency as string | undefined) ?? region?.currency_code ?? "ZAR";
  const removeItem = useRemoveCartItem();
  const editItem = useEditCartItem();
  const saveAsQuote = useSaveCartAsQuote();
  const { user } = useAuth();
  const { tenantId } = useTenantContext();
  const { softLaunch, config: sfConfig } = useStorefrontPages(tenantId);
  const [removingIds, setRemovingIds] = useState<Set<string>>(new Set());
  const [editingIds, setEditingIds] = useState<Set<string>>(new Set());
  const [authOpen, setAuthOpen] = useState(false);
  const pendingSaveRef = useRef(false);

  const runSaveAsQuote = async () => {
    if (!cart) return;
    const name = window.prompt("Name this quote (optional, e.g. PO #1234):", "") ?? undefined;
    try {
      const q = await saveAsQuote.mutateAsync({ cartOrderId: cart.id, name: name || undefined });
      toast.success(`Quote ${q.quote_number} saved`);
      navigate(tenantPath(`quotes/${q.id}`));
    } catch (e: any) {
      toast.error("Couldn't save quote", { description: e.message });
    }
  };

  const handleSaveAsQuote = async () => {
    if (!cart) return;
    if (!user || (user as any).is_anonymous) {
      pendingSaveRef.current = true;
      setAuthOpen(true);
      return;
    }
    await runSaveAsQuote();
  };

  // When the inline auth dialog converts the anonymous user to a real account,
  // close the dialog and resume the save.
  useEffect(() => {
    if (!authOpen) return;
    if (user && !(user as any).is_anonymous && pendingSaveRef.current) {
      pendingSaveRef.current = false;
      setAuthOpen(false);
      void runSaveAsQuote();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, authOpen]);

  const items = (cart?.order_items as any[]) ?? [];

  // Build a Pack: this cart is one programme. Quantities, packing and delivery
  // locations are changed in the programme, not here.
  const programmeId = items.some((i) => !!i.spec?.programme_document_id) ? ((cart as any)?.metadata?.programme_id as string | undefined) : undefined;
  const programmeName = ((cart as any)?.metadata?.programme_name as string | undefined) || "your programme";

  const cartTotal = items.reduce(
    (sum, item) => sum + Number(item.unit_price) * item.quantity,
    0
  );

  const handleRemove = async (itemId: string) => {
    if (!cart) return;
    setRemovingIds((prev) => new Set(prev).add(itemId));
    try {
      await removeItem.mutateAsync({ orderItemId: itemId, cartOrderId: cart.id });
      toast.success("Item removed from cart");
    } catch (err: any) {
      toast.error("Failed to remove item", { description: err.message });
    } finally {
      setRemovingIds((prev) => {
        const next = new Set(prev);
        next.delete(itemId);
        return next;
      });
    }
  };

  const handleEdit = async (itemId: string) => {
    if (!cart) return;
    setEditingIds((prev) => new Set(prev).add(itemId));
    try {
      const draftOrderId = await editItem.mutateAsync({ orderItemId: itemId, cartOrderId: cart.id });
      navigate(tenantPath(`orders/${draftOrderId}/build`));
    } catch (err: any) {
      toast.error("Failed to edit item", { description: err.message });
      setEditingIds((prev) => {
        const next = new Set(prev);
        next.delete(itemId);
        return next;
      });
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (!cart || items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 space-y-4">
        <ShoppingBag className="h-16 w-16 text-muted-foreground/40" />
        <h2 className="text-xl font-semibold text-foreground">Your cart is empty</h2>
        <p className="text-muted-foreground text-sm">Add items to your cart to get started.</p>
        <Button onClick={() => navigate(tenantPath("orders/new"))}>
          <Plus className="h-4 w-4 mr-1" />
          Start New Order
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-foreground">Shopping Cart</h1>
        <p className="text-muted-foreground">
          {items.length} {items.length === 1 ? "item" : "items"} in your cart
        </p>
      </div>

      {programmeId && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm">
          <p className="font-medium text-foreground">These items are the documents for {programmeName}.</p>
          <p className="mt-1 text-muted-foreground">
            Each document is printed once at its combined copy count. Packing and delivery to each location are added at checkout.
            To change quantities, packs or addresses, edit the programme and choose Order now again.
          </p>
          <Button variant="link" className="mt-1 h-auto p-0" onClick={() => navigate(tenantPath(`programmes/${programmeId}?step=review`))}>
            Open the programme
          </Button>
        </div>
      )}

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Item</TableHead>
            <TableHead className="text-center">Qty</TableHead>
            <TableHead className="text-right">Unit Price {showVatBreakdown && <span className="text-[10px] font-normal text-muted-foreground">({inclSuffix})</span>}</TableHead>
            <TableHead className="text-right">Total</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item: any) => {
            const isRemoving = removingIds.has(item.id);
            const isEditing = editingIds.has(item.id);
            const productName = item.product_families?.name ?? "Document";
            return (
              <TableRow key={item.id}>
                <TableCell>
                  <div className="flex items-center gap-3">
                    <CartProductCover name={item.title || "Untitled"} productName={productName}
                      productFamilyId={item.product_family_id} spec={item.spec}
                      documents={[...(item.documents ?? [])].sort((a, b) => a.sort_order - b.sort_order)}
                      sections={[...(item.document_sections ?? [])].sort((a, b) => a.sort_order - b.sort_order)} />
                    <div>
                    <div className="font-medium text-foreground">{item.title || "Untitled"}</div>
                    <div className="text-xs text-muted-foreground">{productName}</div>
                    </div>
                  </div>
                </TableCell>
                <TableCell className="text-center text-foreground">{item.quantity}</TableCell>
                <TableCell className="text-right font-mono text-foreground">
                  {formatPrice(toGross(Number(item.unit_price)), currency)}
                </TableCell>
                <TableCell className="text-right font-mono font-medium text-foreground">
                  {formatPrice(toGross(Number(item.unit_price) * item.quantity), currency)}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-1">
                    {!programmeId && <button
                      onClick={() => handleEdit(item.id)}
                      disabled={isEditing || isRemoving}
                      className="h-7 w-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors disabled:opacity-50"
                      title="Edit item"
                    >
                      {isEditing ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Pencil className="h-4 w-4" />
                      )}
                    </button>}
                    <button
                      onClick={() => handleRemove(item.id)}
                      disabled={isRemoving || isEditing}
                      className="h-7 w-7 flex items-center justify-center rounded-lg text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-colors disabled:opacity-50"
                      title="Remove item"
                    >
                      {isRemoving ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Trash2 className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>

      {/* Cart footer */}
      <div className="flex flex-col items-end gap-4 border-t border-border pt-4">
        <div className="w-full sm:w-80">
          <PriceTotals currency={currency} subtotalNet={cartTotal} />
        </div>
        <div className="flex gap-2 flex-wrap justify-end">
          {!programmeId && <Button variant="outline" onClick={() => navigate(tenantPath("orders/new"))}>
            <Plus className="h-4 w-4 mr-1" />
            Add More Items
          </Button>}
          {!programmeId && <Button
            variant="outline"
            onClick={handleSaveAsQuote}
            disabled={saveAsQuote.isPending}
          >
            {saveAsQuote.isPending
              ? <Loader2 className="h-4 w-4 mr-1 animate-spin" />
              : <FileText className="h-4 w-4 mr-1" />}
            Save as Quote
          </Button>}
          {softLaunch ? (
            <div className="flex flex-col items-end gap-1">
              <Button size="lg" onClick={() => navigate("/contact")}>
                Online ordering opens soon — Enquire
                <ArrowRight className="h-4 w-4 ml-1" />
              </Button>
              <p className="max-w-sm text-right text-xs text-muted-foreground">{sfConfig.soft_launch.message}</p>
            </div>
          ) : (
            <Button size="lg" onClick={() => navigate(tenantPath("checkout"))}>
              Proceed to Checkout
              <ArrowRight className="h-4 w-4 ml-1" />
            </Button>
          )}
        </div>
      </div>

      <Dialog open={authOpen} onOpenChange={(open) => {
        setAuthOpen(open);
        if (!open) pendingSaveRef.current = false;
      }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Sign in to save your quote</DialogTitle>
            <DialogDescription>
              Quotes are tied to your account so you can reopen them later.
            </DialogDescription>
          </DialogHeader>
          <CheckoutAuth />
        </DialogContent>
      </Dialog>
    </div>
  );
}
