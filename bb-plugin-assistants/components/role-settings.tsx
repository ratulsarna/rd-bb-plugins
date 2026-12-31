import { useEffect, useState, type ComponentProps } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { experimental_ProviderModelPicker as ProviderModelPicker, useRpc } from "@get-bb/plugin-sdk/app";
import { usePortalScopeProps } from "inbox-core/lib/portal-scope";
import { choice, choicesFor, roleLabels, roles, type Choice, type ModelSettings, type Role } from "@/lib/role-models";
import type { assistantRpcContract } from "@/server";

type PickerValue = ComponentProps<typeof ProviderModelPicker>["value"];
type Home = { name: string; host?: string };
const field = "mt-1 w-full rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground";
const button = "rounded-md px-3 py-1.5 text-sm font-medium hover:bg-accent disabled:opacity-50";

export function RoleSettings({ homes, onClose }: { homes: Map<string, Home>; onClose: () => void }) {
  const rpc = useRpc<typeof assistantRpcContract>();
  const scope = usePortalScopeProps();
  const [draft, setDraft] = useState<ModelSettings>();
  const [machines, setMachines] = useState<{ id: string; name: string }[]>([]);
  const [identity, setIdentity] = useState("");
  const [catalog, setCatalog] = useState("");
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    rpc.call("assistantModels", null).then(result => {
      if (!live) return;
      setDraft(result.settings);
      setMachines(result.machines);
      setDirty(false);
    }).catch(cause => { if (live) setError(String(cause)); });
    return () => { live = false; };
  }, [rpc, reload]);

  const options = new Map(homes);
  for (const id of Object.keys(draft?.overrides ?? {})) {
    if (!options.has(id)) options.set(id, { name: id.split(":").slice(1).join(":") });
  }
  const preferred = catalog || homes.get(identity)?.host;
  const host = machines.find(machine => machine.id === preferred) ?? machines[0];
  const effective = draft && choicesFor(draft, identity);

  function edit(role: Role, value: Choice | null) {
    if (!draft) return;
    if (identity) {
      const pins = { ...draft.overrides[identity] };
      if (value) pins[role] = value;
      else delete pins[role];
      setDraft({ ...draft, overrides: { ...draft.overrides, [identity]: pins } });
    } else if (value) {
      setDraft({ ...draft, defaults: { ...draft.defaults, [role]: value } });
    }
    setDirty(true);
  }

  async function save() {
    if (!draft) return;
    setSaving(true);
    try {
      await rpc.call("saveAssistantModels", draft);
      onClose();
    } catch (cause) {
      setError(String(cause));
      setSaving(false);
    }
  }

  return <Dialog.Root open onOpenChange={open => { if (!open && !saving) onClose(); }}>
    <Dialog.Portal>
      <div {...scope} style={{ position: "fixed", inset: 0, zIndex: 50, pointerEvents: "none" }}>
        <Dialog.Overlay className="pointer-events-auto fixed inset-0 bg-black/40 backdrop-blur-[1px]" />
        <Dialog.Content className="pointer-events-auto fixed left-1/2 top-1/2 flex max-h-[calc(100dvh-2rem)] w-[min(44rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl border border-border bg-background text-foreground shadow-xl focus:outline-none"
          onInteractOutside={event => { if (dirty) event.preventDefault(); }}>
          <div className="border-b border-border p-5">
            <Dialog.Title className="text-lg font-semibold">Assistant models</Dialog.Title>
            <Dialog.Description className="mt-1 text-sm text-muted-foreground">
              Choose helpers and reviewers for direct assistant work. Pipeline cards and chat models keep their own settings.
            </Dialog.Description>
            <div className="mt-4 grid grid-cols-2 gap-3 text-xs text-muted-foreground">
              <label>Apply to
                <select className={field} value={identity} disabled={saving}
                  onChange={event => { setIdentity(event.target.value); setCatalog(""); }}>
                  <option value="">Shared defaults</option>
                  {[...options].map(([id, home]) => <option key={id} value={id}>
                    {home.name}{Object.keys(draft?.overrides[id] ?? {}).length ? " · custom" : ""}
                  </option>)}
                </select>
              </label>
              <label>Model catalog
                <select className={field} value={host?.id ?? ""} disabled={!host || saving} onChange={event => setCatalog(event.target.value)}>
                  {!host && <option value="">No connected machines</option>}
                  {machines.map(machine => <option key={machine.id} value={machine.id}>{machine.name}</option>)}
                </select>
              </label>
            </div>
          </div>
          <div className="min-h-0 overflow-y-auto px-5 pb-3" key={identity}>
            {!draft && !error && <p className="py-4 text-sm">Loading models…</p>}
            {draft && effective && roles.map(role => {
              const value = effective[role];
              const inherited = identity && !draft.overrides[identity]?.[role];
              return <div key={role}>
                {(role === "oracle" || role === "first") && <h3 className="pt-4 pb-1 text-xs font-semibold text-muted-foreground">
                  {role === "oracle" ? "Subagents" : "Reviews"}
                </h3>}
                <div role="group" aria-label={roleLabels[role]} className="flex flex-wrap items-center gap-2 border-b border-border/50 py-2 text-sm">
                  <span className="w-36 font-medium">{roleLabels[role]}</span>
                  <div className="min-w-0 flex-1 basis-48">
                    {inherited || !host ? <span className="break-words text-xs text-muted-foreground">
                      {[value.providerId, value.model, value.reasoningLevel, value.serviceTier].filter(Boolean).join(" · ")}
                    </span> : <ProviderModelPicker key={host.id} value={value as PickerValue}
                      routing={{ kind: "host", hostId: host.id }} disabled={saving}
                      onChange={selection => {
                        const result = choice.safeParse(selection);
                        if (result.success) edit(role, result.data);
                        else setError("The selected model or reasoning level is unsupported.");
                      }} />}
                  </div>
                  {identity && <button type="button" className="rounded px-2 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                    disabled={saving || (!!inherited && !host)} onClick={() => edit(role, inherited ? value : null)}>
                    {inherited ? "Override" : "Use default"}
                  </button>}
                </div>
              </div>;
            })}
          </div>
          {error && <div role="alert" className="px-5 py-2 text-sm text-destructive">{error} <button className="underline" disabled={saving}
            onClick={() => { setDraft(undefined); setError(""); setReload(n => n + 1); }}>Reload saved settings</button></div>}
          <div className="flex items-center gap-2 border-t border-border p-4">
            <p className="mr-auto text-xs text-muted-foreground">Changes apply when a provider session starts.</p>
            <button type="button" className={button} disabled={saving} onClick={onClose}>Cancel</button>
            <button type="button" className="shrink-0 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground disabled:opacity-50"
              disabled={!draft || !dirty || saving} onClick={save}>{saving ? "Saving…" : "Save changes"}</button>
          </div>
        </Dialog.Content>
      </div>
    </Dialog.Portal>
  </Dialog.Root>;
}
