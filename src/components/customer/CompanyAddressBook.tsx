import { useState } from "react";
import { Building2, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useMyCompany } from "@/hooks/useMyCompany";
import { useCustomerAddresses, type CustomerAddress } from "@/hooks/useCustomerAddresses";
import { CustomerAddressDialog } from "@/components/admin/CustomerAddressDialog";

/**
 * Shared company address book (branches, offices, warehouses). Every member
 * of the company can use these at checkout; main contacts manage them.
 */
export function CompanyAddressBook() {
  const { user } = useAuth();
  const { data: company } = useMyCompany();
  const book = useCustomerAddresses(user?.id, { companyId: company?.companyId });
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<CustomerAddress | null>(null);

  if (!company || !user) return null;
  const rows = book.data ?? [];

  return (
    <Card className="p-6">
      <div className="flex items-center justify-between mb-4 gap-3">
        <div>
          <h3 className="font-semibold flex items-center gap-2">
            <Building2 className="h-4 w-4" /> {company.companyName} addresses
          </h3>
          <p className="text-xs text-muted-foreground">
            Shared with everyone in your company. At checkout you can split copies across these locations.
          </p>
        </div>
        {company.isAdmin && (
          <Button size="sm" onClick={() => { setEditing(null); setOpen(true); }}>
            <Plus className="h-3.5 w-3.5 mr-1.5" /> Add company address
          </Button>
        )}
      </div>
      {rows.length === 0 ? (
        <div className="text-center text-muted-foreground py-8 text-sm">
          <MapPin className="h-8 w-8 mx-auto mb-2 opacity-50" />
          {company.isAdmin
            ? "No company addresses yet. Add your branches and offices."
            : "Your company administrator hasn't added any addresses yet."}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {rows.map((a) => (
            <div key={a.id} className="rounded-lg border p-4 text-sm">
              <div className="flex items-center justify-between mb-1">
                <span className="text-xs uppercase text-muted-foreground">{a.label || "Company address"}</span>
                {company.isAdmin && (
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => { setEditing(a); setOpen(true); }}
                      className="h-7 w-7 flex items-center justify-center rounded text-muted-foreground hover:text-foreground hover:bg-muted"
                      title="Edit"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => { if (window.confirm("Delete this company address?")) book.remove.mutate(a.id); }}
                      className="h-7 w-7 flex items-center justify-center rounded text-muted-foreground hover:text-destructive hover:bg-destructive/10"
                      title="Delete"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
              {a.contact_name && <div className="font-medium">{a.contact_name}</div>}
              {a.company_name && <div>{a.company_name}</div>}
              {a.line1 && <div>{a.line1}</div>}
              {a.line2 && <div>{a.line2}</div>}
              <div>{[a.suburb, a.city, a.postal_code].filter(Boolean).join(", ")}</div>
              {a.phone && <div className="text-muted-foreground">{a.phone}</div>}
            </div>
          ))}
        </div>
      )}
      {company.isAdmin && (
        <CustomerAddressDialog
          open={open}
          onOpenChange={setOpen}
          customerProfileId={user.id}
          companyId={company.companyId}
          initial={editing}
        />
      )}
    </Card>
  );
}
