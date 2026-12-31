import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { MessageSquare, Clock, Send, Lock, MailCheck } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { sendMessage } from "@/lib/orders/mutations";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/hooks/useAuth";
import { format } from "date-fns";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import MessageAttachmentInput, { type SelectedAttachment } from "@/components/messages/MessageAttachmentInput";
import MessageAttachmentChips from "@/components/messages/MessageAttachmentChips";
import { uploadMessageAttachment } from "@/lib/messages/attachments";
import { usePSPAccess } from "@/hooks/usePSPAccess";
import { isCommercialTimelineEvent } from "../../../../supabase/functions/_shared/psp-access";

interface Props {
  orderId: string;
  timeline: any[];
  messages: any[];
  appId: string;
  tenantId: string;
  branchId?: string | null;
}

export function TimelinePanel({ orderId, timeline, messages, appId, tenantId, branchId }: Props) {
  const [messageText, setMessageText] = useState("");
  const [pendingFiles, setPendingFiles] = useState<SelectedAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const [messageType, setMessageType] = useState<"customer" | "private">("customer");
  const isPrivate = messageType === "private";
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isPSP = usePSPAccess();

  // Merge timeline + messages into a unified feed, sorted by date desc
  const feed = [
    ...timeline.filter((t: any) => !isPSP || !isCommercialTimelineEvent(t.event_type)).map((t: any) => ({ ...t, _type: "timeline" as const })),
    ...messages.map((m: any) => ({ ...m, _type: "message" as const })),
  ].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const handleSend = async () => {
    if (!messageText.trim() && pendingFiles.length === 0) return;
    setSending(true);
    try {
      const attachments: Awaited<ReturnType<typeof uploadMessageAttachment>>[] = [];
      for (const pf of pendingFiles) {
        attachments.push(
          await uploadMessageAttachment(pf.file, { tenantId, branchId, orderId }),
        );
      }
      const body =
        messageText.trim() ||
        `Sent ${attachments.length} attachment${attachments.length === 1 ? "" : "s"}`;
      await sendMessage({
        order_id: orderId,
        message_body: body,
        sender_type: "admin",
        is_internal: isPrivate,
        attachments: attachments.length > 0 ? attachments : undefined,
      });
      setMessageText("");
      setPendingFiles([]);
      setMessageType("customer");
      queryClient.invalidateQueries({ queryKey: ["order-detail", orderId] });
      toast.success(isPrivate ? "Private note saved" : "Message sent");
    } catch (err: any) {
      toast.error(err.message || "Failed to send message");
    } finally {
      setSending(false);
    }
  };

  const getTimeAgo = (dateStr: string) => {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 60) return `${mins} min ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours} hour${hours > 1 ? "s" : ""} ago`;
    const days = Math.floor(hours / 24);
    return `${days} day${days > 1 ? "s" : ""} ago`;
  };

  return (
    <div className="space-y-3">
      {/* Header */}
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">Timeline</span>
        <Button size="sm" className="h-8 gap-1.5">
          <MessageSquare className="h-3.5 w-3.5" />
          Message
        </Button>
      </div>

      {/* Message composer */}
      <div
        className={cn(
          "rounded-lg border p-3 space-y-2",
          isPrivate ? "bg-muted border-amber-300" : "bg-card",
        )}
      >
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground shrink-0">Message type</span>
          <Select value={messageType} onValueChange={(v) => setMessageType(v as "customer" | "private")}>
            <SelectTrigger className="h-7 text-xs w-[190px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="customer">Message customer</SelectItem>
              <SelectItem value="private">Private note (internal)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {isPrivate && (
          <p className="flex items-center gap-1 text-[11px] font-medium text-amber-700">
            <Lock className="h-3 w-3" />
            Private note — internal only, the customer will not see this.
          </p>
        )}
        <Textarea
          value={messageText}
          onChange={(e) => setMessageText(e.target.value)}
          placeholder={isPrivate ? "Internal note for the team..." : "Type a message..."}
          className="min-h-[60px] text-sm resize-none bg-background"
        />
        <MessageAttachmentInput
          files={pendingFiles}
          onChange={setPendingFiles}
          uploading={sending}
        />
        <div className="flex justify-end">
          <Button
            size="sm"
            disabled={(!messageText.trim() && pendingFiles.length === 0) || sending}
            onClick={handleSend}
            className="h-7 gap-1 text-xs"
          >
            {isPrivate ? <Lock className="h-3 w-3" /> : <Send className="h-3 w-3" />}
            {sending ? "Saving..." : isPrivate ? "Save note" : "Send"}
          </Button>
        </div>
      </div>

      {/* Feed */}
      <div className="space-y-0">
        {feed.length === 0 ? (
          <p className="text-xs text-muted-foreground text-center py-6">No activity yet</p>
        ) : (
          feed.map((item) => (
            <div key={item.id} className="border-l-2 border-border pl-3 pb-4 relative">
              <div className="absolute -left-[5px] top-1 h-2 w-2 rounded-full bg-border" />
              
              {item._type === "message" ? (
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <span className="flex items-center gap-1 text-xs font-semibold">
                      {item.is_internal && <Lock className="h-3 w-3 text-muted-foreground" />}
                      {item.sender_type === "customer" ? "Customer" : "Admin"}
                      {item.is_internal && (
                        <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                          Internal
                        </span>
                      )}
                    </span>
                    <span className="text-[10px] text-muted-foreground">{getTimeAgo(item.created_at)}</span>
                  </div>
                  <div className={cn(
                    "break-words rounded-md px-3 py-2 text-xs",
                    item.is_internal
                      ? "bg-muted text-muted-foreground border border-dashed border-border"
                      : item.sender_type === "customer"
                      ? "bg-amber-50 text-amber-900 border border-amber-200"
                      : "bg-primary/10 text-foreground border border-primary/20"
                  )}>
                    {item.message_body}
                  </div>
                  <MessageAttachmentChips attachments={item.message_attachments} />
                </div>
              ) : (
                <div>
                  <div className="flex items-center justify-between mb-0.5">
                    <div className="flex items-center gap-1.5">
                      {item.event_type === "invoice_sent"
                        ? <MailCheck className="h-3 w-3 text-success" />
                        : <Clock className="h-3 w-3 text-muted-foreground" />}
                      <span className="text-xs font-medium">
                        {item.actor_type === "system" ? "System Action" : item.actor_name || "Admin"}
                      </span>
                    </div>
                    <span className="text-[10px] text-muted-foreground" title={format(new Date(item.created_at), "dd MMM yyyy HH:mm")}>{getTimeAgo(item.created_at)}</span>
                  </div>
                  <p className="break-words text-xs text-muted-foreground">{item.description}</p>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
