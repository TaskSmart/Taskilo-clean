import { trimEndChars } from "@rakazo/contracts";
/** One fleet tool call per prompt, so journeys can drive each tool in plain words. */
export function fleetCall(prompt: string):
  | {
      name: string;
      args: Record<string, unknown>;
    }
  | undefined {
  const target = (kind: string, name: string) => ({
    [kind.toLowerCase() === "group" ? "group_name" : "bot_name"]: clean(name),
  });
  const listed = /\blist the bots you manage(?: with bot\s+([A-Za-z0-9_-]+))?/i.exec(prompt);
  if (listed) return { name: "list_fleet", args: listed[1] ? { bot_id: listed[1] } : {} };
  const created = /create a group named\s([^\n<&]{1,256}?)\swith\s+([^\n<&]+)/i.exec(prompt);
  if (created) {
    const names = clean(created[2]!)
      .split(/,|\sand\s/)
      .map((name) => name.trim())
      .filter(Boolean);
    return { name: "create_group", args: { name: clean(created[1]!), bot_names: names } };
  }
  const membership =
    /\b(add|remove) bots?\s([A-Za-z0-9_,\s-]+?)\s(?:to|from) the group named\s+([^\n<&]+)/i.exec(
      prompt,
    );
  if (membership) {
    const ids = membership[2]!.split(/[\s,]+/).filter(Boolean);
    const key = membership[1]!.toLowerCase() === "add" ? "add_bot_ids" : "remove_bot_ids";
    return { name: "update_group", args: { group_name: clean(membership[3]!), [key]: ids } };
  }
  const renamed = /rename the group named\s([^\n<&]{1,256}?)\sto\s+([^\n<&]+)/i.exec(prompt);
  if (renamed) {
    return {
      name: "update_group",
      args: { group_name: clean(renamed[1]!), name: clean(renamed[2]!) },
    };
  }
  const moved = /move the (bot|group) named\s([^\n<&]{1,256}?)\sto section\s+([^\n<&]+)/i.exec(
    prompt,
  );
  if (moved) {
    return {
      name: "organize_bot",
      args: { ...target(moved[1]!, moved[2]!), section: clean(moved[3]!) },
    };
  }
  const cleared = /clear the section of the (bot|group) named\s+([^\n<&]+)/i.exec(prompt);
  if (cleared) {
    return {
      name: "organize_bot",
      args: { ...target(cleared[1]!, cleared[2]!), clear_section: true },
    };
  }
  const model =
    /set the model of bot\s+([A-Za-z0-9_-]+)\s+to\s+([A-Za-z0-9_.-]+)\/([^\s<&]+)/i.exec(prompt);
  if (model) {
    return {
      name: "set_child_bot_model",
      args: { bot_id: model[1], provider: model[2], model: clean(model[3]!) },
    };
  }
  const reset = /reset the model of bot\s+([A-Za-z0-9_-]+)/i.exec(prompt);
  if (reset) return { name: "set_child_bot_model", args: { bot_id: reset[1], clear: true } };
  const routine =
    /schedule bot\s+([A-Za-z0-9_-]+)\s+routine\s([^\n<&]{1,256}?)\severy\s+(\d+)\s+(minutes|hours|days)\s+saying\s+([^\n<&]+)/i.exec(
      prompt,
    );
  if (routine) {
    return {
      name: "create_child_routine",
      args: {
        bot_id: routine[1],
        name: clean(routine[2]!),
        every: Number(routine[3]),
        unit: routine[4]!.toLowerCase(),
        prompt: clean(routine[5]!),
        inChat: false,
      },
    };
  }
  const pinned = /\b(un)?pin the (bot|group) named\s+([^\n<&]+)/i.exec(prompt);
  if (pinned) {
    return {
      name: "organize_bot",
      args: { ...target(pinned[2]!, pinned[3]!), pinned: !pinned[1] },
    };
  }
  return undefined;
}

/** Child edits a journey can chain in one run: instruction rewrites, a rename, a self-rename. */
export function childEditCalls(prompt: string):
  | Array<{
      name: string;
      args: Record<string, unknown>;
    }>
  | undefined {
  const edit =
    /rewrite the instructions of bot\s+([A-Za-z0-9_-]+)(?:\s+at version\s+([A-Za-z0-9_-]+))?\s+to\s+([^\n<&]+)/i.exec(
      prompt,
    );
  if (edit) {
    return edit[3]!.split(/\sand then to\s/i).map((instructions) => ({
      name: "set_child_instructions",
      args: {
        bot_id: edit[1],
        ...(edit[2] ? { expected_version: edit[2] } : {}),
        instructions: clean(instructions),
      },
    }));
  }
  const renamed = /rename bot\s+([A-Za-z0-9_-]+)\s+to\s+([^\n<&]+)/i.exec(prompt);
  if (renamed)
    return [{ name: "update_bot", args: { bot_id: renamed[1], name: clean(renamed[2]!) } }];
  // Some providers send every omitted optional field as an empty string.
  const blank = /rename yourself to\s([^\n<&]{1,256}?)\swith blank bot management fields/i.exec(
    prompt,
  );
  if (blank) return [{ name: "update_bot", args: { name: clean(blank[1]!), bot_id: "" } }];
  return undefined;
}

/** A phrase from a journey prompt without its surrounding space and closing punctuation. */
function clean(value: string): string {
  return trimEndChars(value.trim(), ".!?");
}
