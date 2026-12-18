(() => {
  const bridge = window.rakazoSetup;
  const root = document.documentElement;
  root.dataset.platform = bridge?.platform ?? "browser";
  const lightAppearance = window.matchMedia?.("(prefers-color-scheme: light)");
  if (lightAppearance) {
    const applyAppearance = () => {
      root.dataset.theme = lightAppearance.matches ? "light" : "dark";
    };
    applyAppearance();
    lightAppearance.addEventListener("change", applyAppearance);
  }
  const lang = bridge?.locale?.lang ?? "en";
  const messages = bridge?.locale?.messages ?? {};
  /** Core's `translate`, which this plain page cannot import: English-keyed, `{name}` placeholders. */
  function t(message, values) {
    const template =
      Object.hasOwn(messages, message) &&
      typeof messages[message] === "string" &&
      messages[message].trim()
        ? messages[message]
        : message;
    if (!values) return template;
    return template.replace(/\{([A-Za-z0-9_]+)\}/g, (match, key) =>
      Object.hasOwn(values, key) ? String(values[key]) : match,
    );
  }
  /** The page is written in English; it switches to the app's language before it first paints. */
  function translatePage() {
    document.documentElement.lang = lang;
    document.documentElement.dir = bridge?.locale?.dir ?? "ltr";
    document.title = t(document.title);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
      const text = node.nodeValue.trim();
      if (text !== "") node.nodeValue = node.nodeValue.replace(text, () => t(text));
    }
    for (const element of document.querySelectorAll("[title], [aria-label], [placeholder]")) {
      for (const name of ["title", "aria-label", "placeholder"]) {
        const value = element.getAttribute(name);
        if (value !== null) element.setAttribute(name, t(value));
      }
    }
  }
  translatePage();
  const form = document.getElementById("setup");
  const serverUrl = document.getElementById("server-url");
  const serverHeaders = document.getElementById("server-headers");
  const serverHeadersSection = document.getElementById("server-headers-section");
  const panelNew = document.getElementById("panel-new");
  const panelExisting = document.getElementById("panel-existing");
  const stackSection = document.getElementById("stack");
  const stackPhase = document.getElementById("stack-phase");
  const stackOutput = document.getElementById("stack-output");
  const stackDetail = document.getElementById("stack-detail");
  const stackDetails = document.getElementById("stack-details");
  const stackProgress = document.getElementById("stack-progress");
  const stackProgressFill = document.getElementById("stack-progress-fill");
  const stackHint = document.getElementById("stack-hint");
  const status = document.getElementById("status");
  const checkButton = document.getElementById("check");
  const continueButton = document.getElementById("continue");
  const quitButton = document.getElementById("quit");
  const STACK_POLL_MS = 1000;
  /** How often setup looks for Docker again while it waits for the person to install or open it. */
  const DOCKER_RECHECK_MS = 3000;
  // Linux has Docker Engine and no single installer; macOS and Windows get Docker Desktop.
  const dockerDesktop = bridge?.platform !== "linux";
  const PHASE_LABELS = {
    "checking-docker": t("Getting ready…"),
    preparing: t("Getting ready…"),
    pulling: t("Downloading Taskilo…"),
    starting: t("Starting Taskilo…"),
    "waiting-healthy": t("Almost ready…"),
    ready: t("Taskilo is ready."),
  };
  const TERMINAL_PHASES = new Set([
    "idle",
    "docker-missing",
    "docker-not-running",
    "ready",
    "failed",
  ]);
  const PHASE_PROGRESS = {
    "checking-docker": 0.06,
    preparing: 0.12,
    pulling: 0.2,
    starting: 0.82,
    "waiting-healthy": 0.92,
    ready: 1,
  };
  const PULL_SPAN = 0.6;
  /** Docker reports bytes pulled but never a total, so its pulls approach the next phase without reaching it. */
  const PULL_SCALE_BYTES = 1.2e9;
  let defaultLocalUrl = "";
  let cloudUrl = "";
  /** Bumped on user edits, mode switches, and new async runs; a run left behind is stale. */
  let requestGeneration = 0;
  /** Generation of the check in flight; an edit or mode switch retires it and releases its lock. */
  let activeCheck = 0;
  let showingCheckStatus = false;
  let stackPolling = false;
  let lastStack = null;
  let lastProgress = 0;
  let detailsOpen = false;
  /** Set when a failure opened the output; a retry closes it again, a person's own click does not. */
  let detailsOpenedByFailure = false;
  /** Resolves the poll wait early when the main process pushes a new state. */
  let wakePoll = null;
  let dockerRecheckTimer = null;
  /** True from a background look for Docker until it reports something other than its own check. */
  let dockerRechecking = false;
  function selectedMode() {
    const checked = form.querySelector('input[name="mode"]:checked');
    return checked === null ? "cloud" : checked.value;
  }
  function setStatus(message, tone, fromCheck = false) {
    showingCheckStatus = fromCheck;
    status.textContent = message;
    if (tone === undefined) status.removeAttribute("data-tone");
    else status.setAttribute("data-tone", tone);
  }
  function setBusy(busy) {
    checkButton.disabled = busy;
    continueButton.disabled = busy;
  }
  /** A save in flight cannot be cancelled, so the choice it commits must not change under it. */
  function lockChoice(locked) {
    for (const input of form.querySelectorAll('input[name="mode"]')) input.disabled = locked;
    serverUrl.disabled = locked;
    serverHeaders.disabled = locked;
  }
  function syncPanels() {
    const mode = selectedMode();
    panelNew.hidden = mode !== "new";
    panelExisting.hidden = mode !== "existing";
    checkButton.hidden = mode !== "existing";
    continueButton.textContent = t("Continue");
    setStatus("");
  }
  function isDockerPhase(phase) {
    return phase === "docker-missing" || phase === "docker-not-running";
  }
  /** Downloads with a known size are measured against it; the rest count only while none has one. */
  function downloadProgress(stack) {
    const totals = stack.layerTotals ?? {};
    let done = 0;
    let unsized = 0;
    for (const [name, bytes] of Object.entries(stack.layerBytes ?? {})) {
      if (name in totals) done += bytes;
      else unsized += bytes;
    }
    const total = Object.values(totals).reduce((sum, size) => sum + size, 0);
    return { done, total, unsized };
  }
  const wholeSize = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 });
  const gigabytes = new Intl.NumberFormat(lang, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  function formatBytes(bytes) {
    if (bytes >= 1e9) return `${gigabytes.format(bytes / 1e9)} GB`;
    if (bytes >= 1e6) return `${wholeSize.format(bytes / 1e6)} MB`;
    if (bytes >= 1e3) return `${wholeSize.format(bytes / 1e3)} kB`;
    return `${wholeSize.format(bytes)} B`;
  }
  function progressFor(stack) {
    const base = PHASE_PROGRESS[stack.phase] ?? 0;
    if (stack.phase !== "pulling") return base;
    const { done, total, unsized } = downloadProgress(stack);
    if (total > 0) return base + PULL_SPAN * Math.min(1, done / total);
    return base + PULL_SPAN * (1 - Math.exp(-unsized / PULL_SCALE_BYTES));
  }
  function renderProgress(stack) {
    const running = stack.phase in PHASE_PROGRESS;
    stackProgress.hidden = !running;
    if (!running) {
      lastProgress = 0;
      stackProgressFill.style.width = "0%";
      return;
    }
    // A retry restarts at its phase, and a download whose size arrives late grows the total, so
    // measured bytes are shown as they are; otherwise the bar only ever moves forward.
    const exact =
      stack.phase === "checking-docker" ||
      (stack.phase === "pulling" && downloadProgress(stack).total > 0);
    lastProgress = exact ? progressFor(stack) : Math.max(lastProgress, progressFor(stack));
    const percent = (lastProgress * 100).toFixed(1);
    stackProgressFill.style.width = `${percent}%`;
    stackProgress.setAttribute("aria-valuenow", percent);
  }
  function downloadDetail(stack) {
    const { done, total, unsized } = downloadProgress(stack);
    if (total > 0)
      return t("{done} of {total}", { done: formatBytes(done), total: formatBytes(total) });
    return unsized > 0 ? t("{size} downloaded", { size: formatBytes(unsized) }) : "";
  }
  function renderDetails(stack) {
    stackDetail.textContent = stack.phase === "pulling" ? downloadDetail(stack) : "";
    // A new attempt clears the output, so drop an expansion the person did not ask for.
    if (stack.phase === "checking-docker" && detailsOpenedByFailure) {
      detailsOpen = false;
      detailsOpenedByFailure = false;
    }
    const hasOutput = stack.output.length > 0;
    // A failure asks the person to read the output, so open it for them.
    if (stack.phase === "failed" && hasOutput && !detailsOpen) {
      detailsOpen = true;
      detailsOpenedByFailure = true;
    }
    stackDetails.hidden = !hasOutput;
    stackDetails.setAttribute("aria-expanded", String(detailsOpen && hasOutput));
    stackOutput.hidden = !(detailsOpen && hasOutput);
    if (!stackOutput.hidden) {
      stackOutput.textContent = stack.output.join("\n");
      stackOutput.scrollTop = stackOutput.scrollHeight;
    }
  }
  function renderStack(stack) {
    const { phase } = stack;
    // A background re-check for Docker would flash "Getting ready…"; keep the waiting view until it
    // either finds Docker (and moves on) or settles back on a Docker phase.
    if (phase === "checking-docker" && dockerRechecking) return;
    dockerRechecking = false;
    lastStack = stack;
    stackSection.hidden = phase === "idle";
    if (phase === "idle") {
      continueButton.textContent = t("Continue");
      return;
    }
    const waitingForDocker = isDockerPhase(phase);
    stackPhase.textContent =
      (waitingForDocker || phase === "failed" ? stack.message : PHASE_LABELS[phase]) ?? "";
    // Docker can still become available while setup waits.
    if (phase === "failed") stackPhase.setAttribute("data-tone", "error");
    else if (phase === "ready") stackPhase.setAttribute("data-tone", "ok");
    else stackPhase.removeAttribute("data-tone");
    renderProgress(stack);
    renderDetails(stack);
    renderDockerHelp(phase);
    if (phase === "docker-missing")
      continueButton.textContent = dockerDesktop
        ? t("Download Docker Desktop")
        : t("Install Docker");
    else if (phase === "docker-not-running" || phase === "failed")
      continueButton.textContent = t("Retry");
    else continueButton.textContent = t("Continue");
    setBusy(!TERMINAL_PHASES.has(phase));
    if (waitingForDocker) scheduleDockerRecheck();
  }
  function renderDockerHelp(phase) {
    stackHint.hidden = phase !== "docker-missing";
    stackHint.textContent = dockerDesktop
      ? t(
          "Docker Desktop is a free app that runs Taskilo in the background. Install it and open it once.",
        )
      : t("Install Docker Engine and start it.");
  }
  /** Looks for Docker again on a timer, so installing or opening it is all the person has to do. */
  function scheduleDockerRecheck() {
    if (dockerRecheckTimer !== null) return;
    dockerRecheckTimer = setTimeout(() => {
      dockerRecheckTimer = null;
      if (selectedMode() !== "new" || !isDockerPhase(lastStack?.phase)) return;
      dockerRechecking = true;
      // Rendering the settled phase schedules the next look while Docker is still unavailable;
      // a look whose start or state read failed schedules its own, so polling never just stops.
      bridge.stack
        .start()
        .then(() => followStack())
        .catch(() => undefined)
        .finally(() => {
          if (stackPolling || selectedMode() !== "new" || !isDockerPhase(lastStack?.phase)) return;
          dockerRechecking = false;
          scheduleDockerRecheck();
        });
    }, DOCKER_RECHECK_MS);
  }
  /** One "Name: value" per line; null when a line has no name. The main process validates the rest. */
  const headerRows = document.getElementById("header-rows");
  const savedHeaderNames = document.getElementById("saved-header-names");
  const clearHeaders = document.getElementById("clear-headers");
  const addHeader = document.getElementById("add-header");
  function syncHeaderAction() {
    const hasRows = headerRows.childElementCount > 0;
    const hasSaved = Boolean(savedHeaderNames.textContent);
    savedHeaderNames.hidden = hasRows;
    addHeader.textContent = hasSaved && !hasRows ? t("Replace headers") : t("Add header");
    clearHeaders.hidden = !hasSaved && !hasRows;
  }
  let savedAddress = "";
  let replacingHeaders = false;
  function resetHeaders(replacing) {
    headerRows.replaceChildren();
    savedHeaderNames.textContent = "";
    syncHeaderAction();
    replacingHeaders = replacing;
    retireCheck();
  }
  function headerInput(label, type) {
    const input = document.createElement("input");
    input.className = "field";
    input.type = type;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.dir = "ltr";
    input.placeholder = label;
    input.setAttribute("aria-label", label);
    return input;
  }
  addHeader.addEventListener("click", () => {
    const row = document.createElement("div");
    row.className = "header-row";
    const name = headerInput(t("Header name"), "text");
    const value = headerInput(t("Value"), "password");
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon-button";
    remove.textContent = "×";
    remove.setAttribute("aria-label", t("Remove header"));
    remove.addEventListener("click", () => {
      row.remove();
      syncHeaderAction();
      retireCheck();
    });
    row.append(name, value, remove);
    headerRows.append(row);
    syncHeaderAction();
    retireCheck();
    name.focus();
  });
  clearHeaders.addEventListener("click", () => resetHeaders(true));
  function readHeaders() {
    if (!headerRows.children.length && !replacingHeaders && serverUrl.value === savedAddress)
      return undefined;
    const headers = Object.create(null);
    const seen = new Set();
    for (const row of headerRows.children) {
      const [key, field] = row.querySelectorAll("input");
      const name = key.value.trim();
      if (!name || !field.value.trim() || seen.has(name.toLowerCase())) return null;
      seen.add(name.toLowerCase());
      headers[name] = field.value.trim();
    }
    return headers;
  }
  async function save(mode, url, headers) {
    const generation = ++requestGeneration;
    // Locking the address blurs it; a failed save hands focus back so Enter can retry.
    const focused = document.activeElement;
    setBusy(true);
    lockChoice(true);
    setStatus(t("Connecting…"));
    try {
      const saved = await bridge.save({ mode, serverUrl: url, ...(headers ? { headers } : {}) });
      if (!saved.ok) setStatus(saved.error ?? t("Could not save that address."), "error");
    } catch {
      setStatus(t("Could not save that address. Try again."), "error");
    } finally {
      lockChoice(false);
      if (focused instanceof HTMLElement && document.activeElement === document.body)
        focused.focus();
      // A newer run may own the controls by now; only their owner unlocks them.
      if (generation === requestGeneration) setBusy(false);
    }
  }
  /** Wakes on the next pushed state, and on the timer if a push is ever missed. */
  function waitForStackChange() {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        if (wakePoll === finish) wakePoll = null;
        resolve();
      };
      wakePoll = finish;
      setTimeout(finish, STACK_POLL_MS);
    });
  }
  /**
   * Follows a start already in flight until it settles. Leaving "This computer"
   * ends the follow so the stack becoming ready never saves over that choice.
   */
  async function followStack() {
    if (stackPolling) return;
    stackPolling = true;
    try {
      while (true) {
        const stack = await bridge.stack.state();
        if (stack === null) throw new Error("Setup is not active");
        // Checked after the await: a mode change during it hands the form to the change
        // handler, and a save it started must stay busy and must not be re-rendered over.
        if (selectedMode() !== "new") return;
        renderStack(stack);
        if (TERMINAL_PHASES.has(stack.phase)) {
          if (stack.phase === "ready" && selectedMode() === "new") {
            const current = await bridge.state();
            if (selectedMode() !== "new") return;
            defaultLocalUrl = current.defaultLocalUrl;
            await save("new", defaultLocalUrl);
          }
          return;
        }
        await waitForStackChange();
      }
    } catch {
      // Only report a follow the person still sees; leaving "new" already handed the form back.
      if (selectedMode() === "new") {
        setStatus(t("Could not follow the local stack. Try again."), "error");
        setBusy(false);
      }
    } finally {
      stackPolling = false;
    }
  }
  async function runStack(retryRuntime = false) {
    const generation = ++requestGeneration;
    setStatus("");
    setBusy(true);
    try {
      // A queued start still reads `idle`; leave the panel as it is and let the follow render it.
      const started = await bridge.stack.start(retryRuntime);
      // The person left "This computer" mid-start; the next pushed state re-attaches the follow.
      if (generation !== requestGeneration) return;
      if (started !== null && started.phase !== "idle") renderStack(started);
    } catch {
      if (generation === requestGeneration) {
        setStatus(t("Could not start the local stack. Try again."), "error");
        setBusy(false);
      }
      return;
    }
    await followStack();
  }
  function setCheckStatus(message, tone) {
    setStatus(message, tone, true);
    if (tone) checkButton.textContent = t("Check again");
  }
  async function check() {
    const value = serverUrl.value;
    if (value.trim() === "") {
      setCheckStatus(t("Enter a server address first."), "error");
      return null;
    }
    const headers = readHeaders();
    if (headers === null) {
      setCheckStatus(t("Invalid custom headers"), "error");
      return null;
    }
    const generation = ++requestGeneration;
    activeCheck = generation;
    setBusy(true);
    setCheckStatus(t("Checking…"));
    try {
      const result = await bridge.test(value, headers);
      // The address or the mode changed under the test, so its result speaks for neither.
      if (generation !== requestGeneration) return result;
      if (result.ok) {
        serverUrl.value = result.url;
        setCheckStatus(t("Taskilo answered at {url}.", { url: result.url }), "ok");
      } else {
        setCheckStatus(result.error ?? t("Could not reach that address."), "error");
      }
      return result;
    } catch {
      if (generation === requestGeneration) {
        setCheckStatus(t("Could not run the connection check. Try again."), "error");
      }
      return null;
    } finally {
      if (activeCheck === generation) activeCheck = 0;
      // Only the run that still owns the controls may unlock them.
      if (generation === requestGeneration) setBusy(false);
    }
  }
  form.addEventListener("change", (event) => {
    if (event.target instanceof HTMLInputElement && event.target.name === "mode") {
      if (event.target.disabled || !bridge) return;
      if (selectedMode() !== "existing" && headerRows.children.length) {
        headerRows.replaceChildren();
        syncHeaderAction();
      }
      requestGeneration++;
      activeCheck = 0;
      syncPanels();
      if (selectedMode() === "new") void runStack();
      else setBusy(false);
    }
  });
  function retireCheck() {
    // A check result (including a completed result) describes the previous inputs.
    if (showingCheckStatus) setStatus("");
    checkButton.textContent = t("Check connection");
    // Retire a pending check without unlocking controls held by a different operation.
    if (activeCheck === 0) return;
    requestGeneration++;
    activeCheck = 0;
    setBusy(false);
  }
  serverUrl.addEventListener("input", () => resetHeaders(true));
  serverHeaders.addEventListener("input", retireCheck);
  checkButton.addEventListener("click", () => {
    void check();
  });
  stackDetails.addEventListener("click", () => {
    detailsOpen = !detailsOpen;
    detailsOpenedByFailure = false;
    if (lastStack !== null) renderDetails(lastStack);
  });
  quitButton.addEventListener("click", () => {
    if (bridge === undefined) {
      lockChoice(true);
      window.close();
      return;
    }
    void bridge.quit();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (continueButton.disabled) return;
    const mode = selectedMode();
    // Without Docker the main button is the download; setup keeps looking for Docker meanwhile.
    if (mode === "new" && lastStack?.phase === "docker-missing")
      void bridge.openLink("docker-download");
    else if (mode === "new") void runStack(lastStack?.phase === "docker-not-running");
    // Cloud is an existing server at a fixed address.
    else if (mode === "cloud") void save("existing", cloudUrl);
    else {
      const headers = readHeaders();
      if (headers === null) setStatus(t("Invalid custom headers"), "error");
      else void save("existing", serverUrl.value, headers);
    }
  });
  /** Pushed state keeps progress moving even when the OS throttles this window's timers. */
  function watchStack() {
    bridge.stack.onChange(() => {
      wakePoll?.();
      // A follow that ended on an error restarts here instead of leaving the panel frozen;
      // hold the controls until it has rendered the state it is restarting on.
      if (!stackPolling && selectedMode() === "new") {
        // A background look for Docker keeps the download button usable.
        if (!dockerRechecking) setBusy(true);
        void followStack();
      }
    });
  }
  async function init() {
    if (bridge === undefined) {
      lockChoice(true);
      setStatus(t("Setup bridge unavailable."), "error");
      setBusy(true);
      return;
    }
    watchStack();
    lockChoice(true);
    setBusy(true);
    try {
      const state = await bridge.state();
      if (state === null) throw new Error("Setup is not active");
      defaultLocalUrl = state.defaultLocalUrl;
      cloudUrl = state.taskiloServerUrl;
      if (state.saved !== null) {
        const savedCloud = state.saved.mode === "existing" && state.saved.serverUrl === cloudUrl;
        const mode = savedCloud ? "cloud" : state.saved.mode;
        const modeInput = document.querySelector(`input[name="mode"][value="${mode}"]`);
        if (modeInput !== null) modeInput.checked = true;
        if (mode === "existing") serverUrl.value = state.saved.serverUrl;
        if (mode === "existing" && state.saved.headerNames?.length) {
          savedAddress = state.saved.serverUrl;
          savedHeaderNames.textContent = state.saved.headerNames.join(", ");
          syncHeaderAction();
          serverHeadersSection.open = true;
        }
      }
      // A relaunch with the stack down starts it before this window opens; show that
      // attempt instead of the saved mode, and follow it while it is still running.
      const stack = await bridge.stack.state();
      const attached = stack !== null && stack.phase !== "idle";
      if (attached) document.getElementById("mode-new").checked = true;
      syncPanels();
      lockChoice(false);
      setBusy(false);
      if (state.error) setStatus(state.error, "error");
      if (attached) {
        renderStack(stack);
        if (!TERMINAL_PHASES.has(stack.phase)) void followStack();
      } else if (selectedMode() === "existing") {
        serverUrl.focus();
      } else {
        continueButton.focus();
      }
    } catch {
      setStatus(t("Setup could not start. Quit Taskilo and try again."), "error");
      setBusy(true);
    }
  }
  void init();
})();
