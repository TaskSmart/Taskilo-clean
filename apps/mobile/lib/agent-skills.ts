import type { AgentSkill, AgentSkillCatalogEntry } from "@rakazo/contracts";
import { DEFAULT_AGENT_SKILL_TEMPLATE } from "@rakazo/core";
import type { ApiRequestContext } from "./api/api";
import { captureApiRequestContext, rpc } from "./api/api";
import { errorText } from "./api/user-error";
import { mobileRequestOwner } from "./api-request-owner";
import { t } from "./i18n/i18n";

type SkillsSnapshot = {
  skills: AgentSkillCatalogEntry[];
  selected: AgentSkill | null;
  creating: boolean;
  draft: string;
  loading: boolean;
  opening: boolean;
  pending: boolean;
  error: string | null;
  reload: boolean;
};

/** One focused editor keeps private drafts and requests with their original owner. */
export class AgentSkillsController {
  private readonly abort = new AbortController();
  private context: Promise<ApiRequestContext> | undefined;
  private readonly listeners = new Set<() => void>();
  private selection = 0;
  private snapshot: SkillsSnapshot = {
    skills: [],
    selected: null,
    creating: false,
    draft: "",
    loading: true,
    opening: false,
    pending: false,
    error: null,
    reload: false,
  };
  constructor(private readonly owner = mobileRequestOwner()) {}
  current = () => !this.abort.signal.aborted && mobileRequestOwner() === this.owner;
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  dispose() {
    this.abort.abort();
    this.selection++;
    this.listeners.clear();
  }
  private update(patch: Partial<SkillsSnapshot>) {
    if (!this.current()) return;
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }
  private async call<T>(procedure: string, input: unknown = {}): Promise<T> {
    const requireCurrent = () => {
      if (!this.current()) throw new Error(t("Could not load"));
    };
    requireCurrent();
    if (!this.context) this.context = captureApiRequestContext();
    const attempt = this.context;
    let requestContext: ApiRequestContext;
    try {
      requestContext = await attempt;
    } catch (cause) {
      if (this.context === attempt) this.context = undefined;
      throw cause;
    }
    requireCurrent();
    const result = await rpc<T>(procedure, input, {
      requestContext,
      signal: this.abort.signal,
      skipSpaceAuthRecovery: true,
    });
    requireCurrent();
    return result;
  }
  private async refresh() {
    const skills = await this.call<AgentSkillCatalogEntry[]>("agentSkills/list");
    this.update({ skills });
  }
  async load() {
    if (!this.current() || this.snapshot.pending) return;
    this.update({ loading: true, pending: true, error: null });
    try {
      await this.refresh();
      this.update({ reload: false });
    } catch (cause) {
      this.update({ error: errorText(cause, t("Could not load")), reload: true });
    } finally {
      this.update({ loading: false, pending: false });
    }
  }
  get editable() {
    const selected = this.snapshot.selected;
    return (
      this.snapshot.creating ||
      Boolean(selected && selected.source === "user" && !selected.readOnly)
    );
  }
  get dirty() {
    return (
      this.editable &&
      this.snapshot.draft !== (this.snapshot.creating ? "" : this.snapshot.selected?.content)
    );
  }
  create() {
    if (!this.current() || this.snapshot.pending) return;
    this.selection++;
    this.update({
      selected: null,
      creating: true,
      draft: DEFAULT_AGENT_SKILL_TEMPLATE,
      opening: false,
      error: null,
    });
  }
  setDraft(draft: string) {
    if (!this.current() || this.snapshot.pending || !this.editable) return;
    this.update({ draft });
  }
  close() {
    if (!this.current() || this.snapshot.pending) return;
    this.selection++;
    this.update({ selected: null, creating: false, draft: "", opening: false, error: null });
  }
  async open(skillId: string) {
    if (!this.current() || this.snapshot.pending) return;
    const ticket = ++this.selection;
    this.update({ opening: true, error: null });
    try {
      const selected = await this.call<AgentSkill>("agentSkills/get", { skillId });
      if (ticket === this.selection)
        this.update({ selected, creating: false, draft: selected.content });
    } catch (cause) {
      if (ticket === this.selection)
        this.update({ error: errorText(cause, t("Could not load skill")) });
    } finally {
      if (ticket === this.selection) this.update({ opening: false });
    }
  }
  async save() {
    const { draft, selected, creating, pending, reload } = this.snapshot;
    if (
      !this.current() ||
      pending ||
      reload ||
      !this.editable ||
      !draft.trim() ||
      draft.length > 100_000 ||
      !this.dirty
    )
      return;
    this.selection++;
    this.update({ pending: true, error: null, opening: false });
    let committed = false;
    try {
      if (creating) await this.call("agentSkills/create", { content: draft });
      else await this.call("agentSkills/update", { skillId: selected!.id, content: draft });
      committed = true;
      this.update({ selected: null, creating: false, draft: "" });
      await this.refresh();
    } catch (cause) {
      this.update({
        error: errorText(cause, committed ? t("Could not load") : t("Could not save skill")),
        reload: true,
      });
    } finally {
      this.update({ pending: false });
    }
  }
  async remove(skillId: string) {
    const { selected, pending, reload } = this.snapshot;
    if (
      !this.current() ||
      pending ||
      reload ||
      !selected ||
      selected.id !== skillId ||
      selected.source !== "user" ||
      selected.readOnly
    )
      return;
    this.selection++;
    this.update({ pending: true, error: null, opening: false });
    let committed = false;
    try {
      await this.call("agentSkills/remove", { skillId });
      committed = true;
      this.update({ selected: null, creating: false, draft: "" });
      await this.refresh();
    } catch (cause) {
      this.update({
        error: errorText(cause, committed ? t("Could not load") : t("Could not delete skill")),
        reload: true,
      });
    } finally {
      this.update({ pending: false });
    }
  }
}
