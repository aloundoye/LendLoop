"use client";

import { useMutation } from "convex/react";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { api } from "@/convex/_generated/api";
import type { Id } from "@/convex/_generated/dataModel";
import {
  CATEGORY_LABELS,
  CONDITION_LABELS,
  TOOL_CATEGORIES,
  TOOL_CONDITIONS,
  type ToolCategory,
  type ToolCondition,
} from "@/convex/domain/tools";
import { toolInputSchema } from "@/convex/domain/validation";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { errorMessage } from "@/lib/format";

type Draft = { name: string; category: ToolCategory | ""; condition: ToolCondition | ""; description: string };
type FieldErrors = Partial<Record<keyof Draft, string>>;

const EMPTY: Draft = { name: "", category: "", condition: "", description: "" };
const DESCRIPTION_MAX = 500;

export type EditableTool = {
  id: Id<"tools">;
  name: string;
  category: ToolCategory;
  condition: ToolCondition;
  description: string;
};

/**
 * Create or edit a listing. Validates with the same Zod schema the backend
 * uses, keeps the draft on failure and puts each message next to its field.
 */
export function ListingFormDialog({ tool, trigger }: { tool?: EditableTool; trigger: ReactNode }) {
  const createTool = useMutation(api.tools.createTool);
  const updateTool = useMutation(api.tools.updateTool);
  const initial: Draft = tool
    ? { name: tool.name, category: tool.category, condition: tool.condition, description: tool.description }
    : EMPTY;
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(initial);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const id = useId();

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((d) => ({ ...d, [key]: value }));
    setFieldErrors((e) => ({ ...e, [key]: undefined }));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    const parsed = toolInputSchema.safeParse(draft);
    if (!parsed.success) {
      const errors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as keyof Draft | undefined;
        if (key && !errors[key]) errors[key] = issue.message;
      }
      setFieldErrors(errors);
      const first = Object.keys(errors)[0];
      if (first) document.getElementById(`${id}-${first}`)?.focus();
      return;
    }
    setPending(true);
    setFormError(null);
    try {
      if (tool) {
        await updateTool({ toolId: tool.id, ...parsed.data });
        toast.success("Listing updated");
      } else {
        await createTool(parsed.data);
        toast.success(`${parsed.data.name} is listed`, { description: "Neighbors can request it from Explore." });
      }
      setOpen(false);
      if (!tool) setDraft(EMPTY);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setPending(false);
    }
  }

  const errorProps = (key: keyof Draft) =>
    fieldErrors[key]
      ? { "aria-invalid": true as const, "aria-describedby": `${id}-${key}-error` }
      : {};

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        if (next) {
          setDraft(initial);
          setFieldErrors({});
          setFormError(null);
        }
      }}
    >
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} noValidate>
          <DialogHeader>
            <DialogTitle>{tool ? `Edit ${tool.name}` : "List a tool"}</DialogTitle>
            <DialogDescription>
              {tool
                ? "Changes show up for borrowers right away."
                : "Neighbors see the name and category publicly; the rest only once they sign in."}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-5">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-name`}>Name</Label>
              <Input
                id={`${id}-name`}
                value={draft.name}
                maxLength={80}
                placeholder="e.g. Cordless drill with two batteries"
                autoComplete="off"
                onChange={(e) => set("name", e.target.value)}
                {...errorProps("name")}
              />
              <FieldMessage id={`${id}-name-error`} message={fieldErrors.name} />
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-category`}>Category</Label>
                <Select value={draft.category} onValueChange={(value) => set("category", value as ToolCategory)}>
                  <SelectTrigger id={`${id}-category`} className="w-full" {...errorProps("category")}>
                    <SelectValue placeholder="Choose…" />
                  </SelectTrigger>
                  <SelectContent>
                    {TOOL_CATEGORIES.map((value) => (
                      <SelectItem key={value} value={value}>
                        {CATEGORY_LABELS[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldMessage id={`${id}-category-error`} message={fieldErrors.category} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-condition`}>Condition</Label>
                <Select value={draft.condition} onValueChange={(value) => set("condition", value as ToolCondition)}>
                  <SelectTrigger id={`${id}-condition`} className="w-full" {...errorProps("condition")}>
                    <SelectValue placeholder="Choose…" />
                  </SelectTrigger>
                  <SelectContent>
                    {TOOL_CONDITIONS.map((value) => (
                      <SelectItem key={value} value={value}>
                        {CONDITION_LABELS[value]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FieldMessage id={`${id}-condition-error`} message={fieldErrors.condition} />
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-baseline justify-between">
                <Label htmlFor={`${id}-description`}>Description</Label>
                <span className="tabular text-xs text-muted-foreground" aria-hidden="true">
                  {draft.description.trim().length}/{DESCRIPTION_MAX}
                </span>
              </div>
              <Textarea
                id={`${id}-description`}
                value={draft.description}
                rows={4}
                maxLength={DESCRIPTION_MAX}
                placeholder="What's included, any quirks, and anything a borrower should know."
                onChange={(e) => set("description", e.target.value)}
                {...errorProps("description")}
              />
              {fieldErrors.description ? (
                <FieldMessage id={`${id}-description-error`} message={fieldErrors.description} />
              ) : (
                <p className="text-xs text-muted-foreground">10 to 500 characters. Skip contact details; requests go through LendLoop.</p>
              )}
            </div>
          </div>

          {formError ? (
            <p role="alert" className="mb-4 rounded-lg bg-status-overdue-soft px-3 py-2 text-sm text-status-overdue">
              {formError}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={pending} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending} aria-busy={pending}>
              {pending ? "Saving…" : tool ? "Save changes" : "List tool"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FieldMessage({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null;
  return (
    <p id={id} className="text-sm text-status-overdue">
      {message}
    </p>
  );
}
