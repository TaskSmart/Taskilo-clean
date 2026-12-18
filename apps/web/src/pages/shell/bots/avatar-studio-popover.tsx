import { t } from "@lingui/core/macro";
import { Trans } from "@lingui/react/macro";
import { useBotAvatarPreview } from "@rakazo/chat-ui/hooks";
import type { BotAvatarSet } from "@rakazo/contracts";
import {
  BOT_COLOR_LIST,
  echoType,
  isBotAvatarValue,
  parseEchoType,
  resolveBotAvatarSet,
} from "@rakazo/contracts";
import {
  botLookState,
  botLookWithColor,
  botLookWithShape,
  botLookWithTaskiloType,
  SUPERBOT_AVATAR_SHAPE_KEYS,
  TASKILO_BOT_COLOR_LIST,
} from "@rakazo/core";
import { avatarChoices } from "@rakazo/i18n/avatar";
import {
  BotAvatar,
  BotShapePreview,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  defaultBotAvatarValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@rakazo/ui-web";
import { Button } from "@rakazo/ui-web/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@rakazo/ui-web/components/ui/toggle-group";
import { Check, Pencil, Upload, X } from "lucide-react";
import type { ClipboardEvent, DragEvent } from "react";
import { useRef, useState } from "react";

export function BotLookPicker({
  value,
  avatarSet = "organic",
  onAvatarSetChange,
  onChange,
}: {
  value: string;
  avatarSet?: BotAvatarSet;
  onAvatarSetChange?: (set: BotAvatarSet, value: string) => void;
  onChange: (value: string) => void;
}) {
  const {
    photo,
    shapeIndex,
    taskiloType,
    color: currentColor,
    defaultLook: isDefaultLook,
  } = botLookState(value, avatarSet);
  const taskilo = avatarSet === "rakazo";
  const options = avatarChoices(taskiloType);
  const { echo, styles, accessories, personalities } = options;
  const choose = (choices: typeof styles | typeof personalities, key?: string) => {
    const next = choices.find((item) => item.key === key);
    if (next) onChange(botLookWithTaskiloType(currentColor, next.type));
  };
  const colors = taskilo ? TASKILO_BOT_COLOR_LIST : BOT_COLOR_LIST;

  return (
    <div className="space-y-3 [@media(max-height:700px)]:space-y-2">
      {onAvatarSetChange ? (
        <Tabs
          value={avatarSet}
          onValueChange={(next) => {
            const set = resolveBotAvatarSet(next);
            const color = defaultBotAvatarValue(value);
            onAvatarSetChange(set, set === "rakazo" ? botLookWithTaskiloType(color) : color);
          }}
        >
          <TabsList className="w-full" aria-label={t`Icon set`}>
            <TabsTrigger value="organic" className="flex-1">
              <Trans>Original</Trans>
            </TabsTrigger>
            <TabsTrigger value="rakazo" className="flex-1">
              <Trans>Taskilo</Trans>
            </TabsTrigger>
          </TabsList>
        </Tabs>
      ) : null}
      {taskilo && (
        <ToggleGroup
          aria-label={t`Style`}
          variant="segmented"
          size="sm"
          spacing={1}
          className="grid w-full grid-cols-2"
          value={echo ? [echo.style] : []}
          onValueChange={(values) => choose(styles, values[0])}
        >
          {styles.map(({ key, label }) => (
            <ToggleGroupItem key={key} value={key}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
      {taskilo && !echo ? (
        <p className="text-center text-body-sm text-muted-foreground">
          <Trans>Choose Flat or 3D to customize this avatar.</Trans>
        </p>
      ) : taskilo ? (
        <>
          <fieldset>
            <legend className="mb-2 text-caption font-medium tracking-wider text-muted-foreground uppercase">
              <Trans>Accessories</Trans>
            </legend>
            <div className="grid grid-cols-6 place-items-center gap-y-2 max-[335px]:grid-cols-4">
              {accessories.map(({ key, label, type }) => (
                <BotShapePreview
                  key={key}
                  taskiloType={type}
                  label={label}
                  color={currentColor}
                  selected={type === taskiloType}
                  onClick={() => onChange(botLookWithTaskiloType(currentColor, type))}
                />
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="mb-2 text-caption font-medium tracking-wider text-muted-foreground uppercase">
              <Trans>Personality</Trans>
            </legend>
            <ToggleGroup
              aria-label={t`Personality`}
              variant="segmented"
              size="sm"
              spacing={1}
              className="grid w-full grid-cols-3"
              value={echo ? [echo.personality] : []}
              onValueChange={(values) => choose(personalities, values[0])}
            >
              {personalities.map(({ key, label }) => (
                <ToggleGroupItem key={key} value={key}>
                  {label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </fieldset>
        </>
      ) : (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <div className="text-caption font-medium tracking-wider text-muted-foreground uppercase">
              <Trans>Shape</Trans>
            </div>
            <Button
              variant="ghost"
              size="sm"
              type="button"
              data-testid="avatar-studio-default"
              aria-pressed={isDefaultLook}
              onClick={() => {
                if (!isDefaultLook) onChange(currentColor);
              }}
              className={`px-3 py-1 text-label font-medium transition-colors ${
                isDefaultLook
                  ? "bg-secondary text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Trans>Default</Trans>
            </Button>
          </div>
          <div className="grid grid-cols-4 place-items-center gap-2">
            {SUPERBOT_AVATAR_SHAPE_KEYS.map((key, index) => (
              <BotShapePreview
                key={key}
                avatarSet={avatarSet}
                shapeIndex={index}
                label={t`Shape ${index + 1}`}
                color={currentColor}
                selected={shapeIndex === index}
                onClick={() => onChange(botLookWithShape(currentColor, index))}
              />
            ))}
          </div>
        </div>
      )}
      <fieldset>
        <legend className="mb-2 text-caption font-medium tracking-wider text-muted-foreground uppercase">
          <Trans>Color</Trans>
        </legend>
        <div className="grid grid-cols-6 place-items-center gap-2">
          {colors.map(({ hex, name }) => {
            const selected =
              currentColor.toLowerCase() === hex.toLowerCase() &&
              !photo &&
              (!taskilo || !!taskiloType);
            return (
              <button
                key={hex}
                type="button"
                onClick={() => onChange(botLookWithColor(value, hex, avatarSet))}
                aria-label={taskilo ? name : t`Color ${hex}`}
                aria-pressed={selected}
                className={`size-6 rounded-full border transition-transform hover:scale-110 active:scale-95 focus-visible:ring-2 focus-visible:ring-ring ${
                  selected
                    ? "scale-105 border-transparent ring-2 ring-foreground ring-offset-2 ring-offset-popover"
                    : "border-border"
                }`}
                style={{ backgroundColor: hex }}
              />
            );
          })}
        </div>
      </fieldset>
    </div>
  );
}

export interface AvatarStudioPopoverProps {
  value: string;
  identity?: string;
  status?: string;
  avatarSet?: BotAvatarSet;
  size?: number;
  onChange: (value: string, avatarSet?: BotAvatarSet) => void;
  disabled?: boolean;
}

export function AvatarStudioPopover({
  value,
  identity,
  status,
  avatarSet = "organic",
  size = 72,
  onChange,
  disabled = false,
}: AvatarStudioPopoverProps) {
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"bot" | "upload">("bot");
  const [dragOver, setDragOver] = useState(false);
  const [uploadFailed, setUploadFailed] = useState(false);
  const uploadRevision = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const preview = useBotAvatarPreview();

  function selectTab(tab: "bot" | "upload") {
    uploadRevision.current++;
    setDragOver(false);
    setUploadFailed(false);
    setActiveTab(tab);
  }

  function changeOpen(next: boolean) {
    if (next) selectTab("bot");
    else uploadRevision.current++;
    setOpen(next);
  }

  function chooseLook(next: string, set?: BotAvatarSet) {
    if (next === value && (!set || set === avatarSet)) return;
    onChange(next, set);
    preview.play(next);
  }

  function restoreDefaultAvatar() {
    selectTab("bot");
    const color = defaultBotAvatarValue(value);
    const look = parseEchoType(botLookState(value, avatarSet).taskiloType);
    const next =
      avatarSet === "rakazo"
        ? botLookWithTaskiloType(color, echoType({ style: look?.style ?? "flat" }))
        : color;
    if (next !== value) chooseLook(next);
  }

  function processImageFile(file: File) {
    const revision = ++uploadRevision.current;
    const current = () => revision === uploadRevision.current && !!fileInputRef.current;
    const fail = () => {
      if (current()) setUploadFailed(true);
    };
    setUploadFailed(false);
    if (!file.type.startsWith("image/")) return fail();
    const reader = new FileReader();
    reader.onerror = fail;
    reader.onload = (event) => {
      if (!current()) return;
      const src = event.target?.result;
      if (!src || typeof src !== "string") return fail();
      const img = new Image();
      img.onerror = fail;
      img.onload = () => {
        if (!current()) return;
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        const targetSize = 256;
        canvas.width = targetSize;
        canvas.height = targetSize;
        if (!ctx || !img.width || !img.height) return fail();

        ctx.beginPath();
        ctx.arc(targetSize / 2, targetSize / 2, targetSize / 2, 0, Math.PI * 2);
        ctx.clip();

        const minDim = Math.min(img.width, img.height);
        const sx = (img.width - minDim) / 2;
        const sy = (img.height - minDim) / 2;
        ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, targetSize, targetSize);

        const image = canvas.toDataURL("image/webp", 0.9);
        if (!isBotAvatarValue(image)) return fail();
        onChange(image);
        changeOpen(false);
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  }

  function handleDrop(event: DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (file) processImageFile(file);
  }

  function handlePaste(event: ClipboardEvent<HTMLButtonElement>) {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index];
      if (!item?.type.startsWith("image/")) continue;
      const file = item.getAsFile();
      if (file) {
        processImageFile(file);
        break;
      }
    }
  }

  return (
    <>
      <button
        type="button"
        disabled={disabled}
        onClick={() => changeOpen(true)}
        className="group relative cursor-pointer rounded-2xl outline-none transition-transform hover:scale-[1.03] focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={t`Customize bot avatar`}
        data-testid="avatar-studio-trigger"
      >
        <BotAvatar
          color={value}
          identity={identity}
          size={size}
          status={status}
          avatarSet={avatarSet}
        />
        <div className="absolute -right-1 -bottom-1 flex size-6 items-center justify-center rounded-full border-2 border-background bg-secondary text-foreground shadow-md opacity-0 transition group-hover:scale-110 group-hover:opacity-100 group-focus-visible:opacity-100 [@media(hover:none)]:opacity-100">
          <Pencil size={12} strokeWidth={2.2} />
        </div>
      </button>

      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogContent
          showCloseButton={false}
          className="flex max-h-[calc(100dvh_-_1.5rem)] w-[calc(100%_-_1.5rem)] max-w-sm flex-col gap-2 overflow-hidden rounded-2xl p-0 sm:max-w-sm"
          data-testid="avatar-studio"
        >
          <DialogHeader className="shrink-0 flex-row items-center justify-between px-5 pt-3">
            <DialogTitle className="text-body font-semibold tracking-tight">
              <Trans>Avatar Studio</Trans>
            </DialogTitle>
            <DialogDescription className="sr-only">
              <Trans>Choose a bot shape, color, or upload an image</Trans>
            </DialogDescription>
            <Button
              variant="ghost"
              size="icon-sm"
              type="button"
              onClick={() => changeOpen(false)}
              className="rounded-full text-muted-foreground"
              aria-label={t`Close`}
            >
              <X size={16} />
            </Button>
          </DialogHeader>

          <div className="flex shrink-0 items-center justify-center [@media(max-height:700px)]:h-16 [@media(max-height:700px)]:[&>*]:scale-75">
            <BotAvatar
              color={value}
              identity={identity}
              size={88}
              activity="idle"
              avatarSet={avatarSet}
              previewReplyBeat={preview.beat}
            />
          </div>

          <Tabs
            value={activeTab}
            onValueChange={(next) => selectTab(next === "upload" ? "upload" : "bot")}
            className="min-h-0 gap-2"
          >
            <div className="mx-5 flex shrink-0 items-center justify-between border-b border-border pb-1">
              <TabsList className="rounded-full">
                <TabsTrigger value="bot" className="rounded-full px-3 text-label">
                  <Trans>Bot</Trans>
                </TabsTrigger>
                <TabsTrigger value="upload" className="rounded-full px-3 text-label">
                  <Trans>Upload</Trans>
                </TabsTrigger>
              </TabsList>

              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={restoreDefaultAvatar}
                className="text-label text-muted-foreground"
              >
                <Trans>Reset</Trans>
              </Button>
            </div>

            <TabsContent
              value="bot"
              className="min-h-0 flex-auto overflow-y-auto overscroll-contain px-5 pt-1 pb-2"
              data-testid="avatar-studio-bot-tab"
            >
              <BotLookPicker
                value={value}
                avatarSet={avatarSet}
                onChange={chooseLook}
                onAvatarSetChange={(set, next) => chooseLook(next, set)}
              />
            </TabsContent>
            <TabsContent value="upload" className="min-h-0 flex-auto overflow-y-auto px-5 py-1">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) processImageFile(file);
                }}
              />
              <button
                type="button"
                aria-label={t`Image upload area`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={handleDrop}
                onPaste={handlePaste}
                onClick={() => fileInputRef.current?.click()}
                className={`flex w-full flex-col items-center justify-center rounded-xl border border-dashed p-6 text-center transition-colors ${
                  dragOver
                    ? "border-primary bg-primary/10"
                    : "border-border bg-muted hover:border-foreground/30"
                }`}
              >
                <div className="mb-2 grid size-10 place-items-center rounded-full bg-secondary text-muted-foreground">
                  <Upload size={18} strokeWidth={1.8} />
                </div>
                <p className="text-body-sm font-medium text-muted-foreground">
                  <Trans>Drag, drop, or paste an image</Trans>
                </p>
                <span className="mt-3 rounded-lg bg-secondary px-3 py-1.5 text-label font-medium text-foreground">
                  <Trans>Choose file</Trans>
                </span>
              </button>
              {uploadFailed && (
                <p role="alert" className="mt-2 text-body-sm text-destructive">
                  <Trans>Couldn’t use this image. Try another file.</Trans>
                </p>
              )}
            </TabsContent>
          </Tabs>

          <DialogFooter className="mx-0 mb-0 shrink-0 flex-row justify-end border-border px-5 py-2">
            <Button variant="secondary" size="sm" type="button" onClick={() => changeOpen(false)}>
              <Check size={14} />
              <Trans>Done</Trans>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
