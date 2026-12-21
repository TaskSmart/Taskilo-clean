import { Trans, useLingui } from "@lingui/react/macro";
import { useNewBotLook } from "@rakazo/chat-ui/hooks";
import type { BotAvatarSet } from "@rakazo/contracts";
import { BOT_NAME_MAX_LENGTH } from "@rakazo/contracts";
import type { NewBotLook } from "@rakazo/core";
import {
  BotAvatar,
  Button,
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
} from "@rakazo/ui-web";
import { useRef, useState } from "react";
import { useSave } from "../../../lib/query/query";
import type { RpcClient } from "../../../lib/query/rpc";
import { errorText } from "../../../lib/query/user-error";
import { BotLookPicker } from "./avatar-studio-popover";

export interface CreateBotDialogInput extends NewBotLook {
  name: string;
  chosenAvatarSet?: BotAvatarSet;
}

/** Mounted only while open; the parent unmounts it from `onCancel` or after `onCreate`. */
export function CreateBotDialog({
  avatarSet: accountSet,
  onCancel,
  onCreate,
}: {
  /** The initial family until a look is chosen for this bot. */
  avatarSet: BotAvatarSet;
  onCancel: () => void;
  onCreate: (input: CreateBotDialogInput, client: RpcClient) => Promise<void>;
}) {
  const { t } = useLingui();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const { input: look, avatarSet, beat, chooseSet, chooseColor } = useNewBotLook(accountSet);
  // Creating the bot closes this dialog, so a success keeps it held.
  const save = useSave({ save: onCreate, closesScreen: true });
  const submitting = save.pending;
  const error = save.error ? errorText(save.error, t`Could not create bot`) : null;
  const trimmed = name.trim();

  function create() {
    if (!trimmed || submitting) return;
    save.run({ name: trimmed, ...look });
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) onCancel();
      }}
    >
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        initialFocus={nameRef}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md"
        data-testid="create-bot-dialog"
      >
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            create();
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-center">
              <Trans>New bot</Trans>
            </DialogTitle>
          </DialogHeader>
          <div className="flex justify-center py-2">
            <BotAvatar
              color={look.color}
              identity={look.id}
              size={96}
              avatarSet={avatarSet}
              previewReplyBeat={beat}
            />
          </div>
          <Input
            ref={nameRef}
            aria-label={t`Name`}
            placeholder={t`Name your Bot`}
            value={name}
            maxLength={BOT_NAME_MAX_LENGTH}
            onChange={(event) => setName(event.target.value)}
            className="text-center"
          />
          {error ? (
            <p
              role="alert"
              data-testid="create-bot-error"
              className="text-body-sm text-destructive"
            >
              {error}
            </p>
          ) : null}
          <fieldset disabled={submitting}>
            <BotLookPicker
              value={look.color}
              avatarSet={avatarSet}
              onAvatarSetChange={chooseSet}
              onChange={chooseColor}
            />
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={onCancel}>
              <Trans>Cancel</Trans>
            </Button>
            <Button type="submit" disabled={!trimmed || submitting}>
              <Trans>Create</Trans>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
