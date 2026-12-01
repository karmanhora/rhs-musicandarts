import { useState } from "react";
import { Check, Plus, RefreshCw } from "lucide-react";
import { Button, EmptyState, Field, Input, List, Row, Sheet, useToast } from "./ui";
import { addMyProgramSection, setMemberSection } from "../lib/rpc";
import { usePrograms } from "../hooks/usePrograms";

/**
 * Where a person sits in the current program — the one place it changes.
 *
 * It is a sheet rather than a screen because the question is small and always
 * the same: pick a section, or name an instrument the program has not listed
 * yet. Profile opens it deliberately, the dashboard offers it while somebody
 * has no section, and joining a program opens it straight away.
 *
 * A new section is a row the whole program sees, so the server allows creating
 * one only on a first placement (no section yet). Once placed, the list still
 * moves them between existing sections, and the copy says where a new
 * instrument has to come from instead of offering a write that cannot succeed.
 */
export function SectionChooserSheet({
  open,
  onClose,
  title = "Your instrument or section",
  description = "Pick the section you sit in, or add your instrument if it isn't listed.",
  allowNoSection = false,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  description?: string;
  /** Show the "No section" row (Profile offers it; a first placement does not). */
  allowNoSection?: boolean;
}) {
  const app = usePrograms();
  const { toast } = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");

  const programId = app.program?.id ?? null;
  const profileId = app.profile?.id ?? null;
  const placedId = app.membership?.section_id ?? null;
  /** Creation is a first placement; afterwards only existing sections move. */
  const canAdd = placedId === null;

  async function move(sectionId: string | null) {
    if (!programId || !profileId) return;
    setBusy(sectionId ?? "none");
    const { result, error: rpcError } = await setMemberSection(programId, profileId, sectionId);
    setBusy(null);
    if (rpcError || !result?.ok) {
      toast.error(rpcError?.message || result?.message || "Could not change your section.");
      return;
    }
    toast.success("Section updated.");
    await app.refresh();
    onClose();
  }

  async function add() {
    if (!programId) return;
    const trimmed = name.trim();
    if (!trimmed) return;
    setAdding(true);
    const { result, error: rpcError } = await addMyProgramSection(programId, trimmed);
    setAdding(false);
    if (rpcError || !result?.ok) {
      toast.error(rpcError?.message || result?.message || "Could not add that instrument.");
      return;
    }
    setName("");
    toast.success(result.message || "Section added.");
    await app.refresh();
    onClose();
  }

  return (
    <Sheet open={open} onClose={onClose} title={title} description={description} size="tall">
      <div className="space-y-4">
        {app.sections.length === 0 ? (
          <EmptyState
            title="No sections yet"
            body={
              canAdd
                ? "Add your instrument below and you'll be placed in it."
                : "Your director has not added any sections for this program yet."
            }
          />
        ) : (
          <List>
            {app.sections.map((s) => (
              <Row
                key={s.id}
                title={s.name}
                trailing={
                  placedId === s.id ? (
                    <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--cue-green)]" />
                  ) : busy === s.id ? (
                    <RefreshCw
                      aria-hidden="true"
                      className="h-4 w-4 animate-spin text-[var(--cue-subtle)]"
                    />
                  ) : null
                }
                onClick={
                  busy !== null || placedId === s.id ? undefined : () => void move(s.id)
                }
              />
            ))}
            {allowNoSection ? (
              <Row
                title="No section"
                subtitle="You'll show up under everyone else"
                trailing={
                  placedId === null ? (
                    <Check aria-hidden="true" className="h-4 w-4 shrink-0 text-[var(--cue-green)]" />
                  ) : busy === "none" ? (
                    <RefreshCw
                      aria-hidden="true"
                      className="h-4 w-4 animate-spin text-[var(--cue-subtle)]"
                    />
                  ) : null
                }
                onClick={
                  busy !== null || placedId === null ? undefined : () => void move(null)
                }
              />
            ) : null}
          </List>
        )}

        <div className="space-y-2 border-t border-[var(--cue-line)] pt-4">
          {canAdd ? (
            <>
              <Field
                label="Your instrument or section"
                hint="Not on the list? Add it here — you'll be placed in it."
              >
                <Input
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Viola"
                  maxLength={40}
                  autoComplete="off"
                  disabled={adding}
                />
              </Field>
              <Button
                block
                variant="secondary"
                icon={<Plus className="h-4 w-4" />}
                loading={adding}
                disabled={!name.trim() || busy !== null}
                onClick={() => void add()}
              >
                Add and put me in it
              </Button>
            </>
          ) : (
            <p className="type-meta">
              You can move between the sections listed above. A new instrument needs a director.
            </p>
          )}
        </div>
      </div>
    </Sheet>
  );
}
