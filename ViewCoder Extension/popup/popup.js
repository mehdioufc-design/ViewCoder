const providersElement = document.querySelector(".providers");
const bridgeCard = document.querySelector(".bridge:not(.blender-bridge)");
const bridgeRecheck = document.querySelector(".bridge-recheck");
const studioRestart = document.querySelector(".studio-restart");
const feedback = document.querySelector(".feedback");
const bridgeStateElement = document.querySelector(".bridge-state");
const bridgeDetail = document.querySelector(".bridge-detail");
const connectionDot = document.querySelector(".connection-dot");
const blenderCard = document.querySelector(".blender-bridge");
const blenderStateElement = document.querySelector(".blender-state");
const blenderDetail = document.querySelector(".blender-detail");
const blenderToggle = document.querySelector(".blender-toggle");
const blenderFeedback = document.querySelector(".blender-feedback");
const activeModeCard = document.querySelector(".active-mode-card");
const activeModeToggle = document.querySelector(".active-mode-toggle");
const maximumActiveCard = document.querySelector(".maximum-active-card");
const maximumActiveToggle = document.querySelector(".maximum-active-toggle");
const analyticsCard = document.querySelector(".analytics-card");
const analyticsToggle = document.querySelector(".analytics-toggle");
const analyticsAlias = document.querySelector(".analytics-alias");
const analyticsState = document.querySelector(".analytics-state");
const versionElement = document.querySelector(
  "#extension-version",
);
const previewMode = !globalThis.chrome?.runtime?.id;
const extensionVersion = previewMode
  ? "1.0.2"
  : chrome.runtime.getManifest().version;

let activeProvider = null;
let activeTabId = null;
let currentBridge = offlineBridge();
let refreshRequest = null;
let interactionBusy = false;
let activeMode = true;
let maximumActiveMode = false;
let anonymousAnalytics = false;
let analyticsPseudonym = "Anonymous user";
let analyticsServer = { configured: false, reachable: false };

versionElement.textContent = `v${extensionVersion}`;

if (previewMode) {
  activeProvider = "deepseek";
  renderProviders();
  renderStatus({
    online: true,
    version: extensionVersion,
    totalToolCount: 27,
    bothConnected: false,
    servers: [
      {
        id: "roblox",
        enabled: true,
        ready: true,
        state: "ready",
        toolCount: 27,
      },
      {
        id: "blender",
        enabled: false,
        ready: false,
        state: "disabled",
        toolCount: 0,
      },
    ],
    mcp: {
      state: "ready",
      studio: true,
      verified: true,
      studioName: "Place1",
      toolCount: 27,
    },
  });
  renderActiveMode();
  renderMaximumActiveMode();
  analyticsPseudonym = "Silver Otter 4F2A";
  analyticsServer = { configured: true, reachable: true };
  renderAnonymousAnalytics();
} else {
  void initialize();
  globalThis.setInterval(() => {
    if (
      document.visibilityState === "visible" &&
      !interactionBusy
    ) {
      void refreshBridgeStatus();
    }
  }, 3_000);
}

async function initialize() {
  const [tab] = await chrome.tabs.query({
    active: true,
    currentWindow: true,
  });
  activeTabId = tab?.id ?? null;
  if (tab?.url) {
    try {
      activeProvider =
        globalThis.ViewCoderProviderForHost(
          new URL(tab.url).hostname,
        )?.id ?? null;
    } catch {
      activeProvider = null;
    }
  }
  renderProviders();
  await Promise.all([
    refreshBridgeStatus(),
    refreshActiveModes(),
    refreshAnonymousAnalytics(),
  ]);
}

async function refreshActiveModes() {
  try {
    const result = await chrome.runtime.sendMessage({
      type: "VIEWCODER_ACTIVE_MODE",
    });
    activeMode = result?.enabled !== false;
    maximumActiveMode = result?.maximum === true;
  } catch {
    activeMode = true;
    maximumActiveMode = false;
  }
  renderActiveMode();
  renderMaximumActiveMode();
}

function renderActiveMode() {
  activeModeCard.classList.toggle("is-enabled", activeMode);
  activeModeToggle.setAttribute("aria-checked", String(activeMode));
  activeModeToggle.title = activeMode
    ? "Active Mode is on"
    : "Active Mode is off";
}

function renderMaximumActiveMode() {
  maximumActiveCard.classList.toggle("is-enabled", maximumActiveMode);
  maximumActiveToggle.setAttribute("aria-checked", String(maximumActiveMode));
  maximumActiveToggle.title = maximumActiveMode
    ? "Maximum Active is on"
    : "Maximum Active is off";
}

async function refreshAnonymousAnalytics() {
  try {
    const result = await chrome.runtime.sendMessage({
      type: "VIEWCODER_ANALYTICS_STATUS",
    });
    anonymousAnalytics = result?.enabled === true;
    analyticsPseudonym = result?.pseudonym || "Anonymous user";
    analyticsServer = result?.server || {
      configured: false,
      reachable: false,
    };
  } catch {
    anonymousAnalytics = false;
    analyticsServer = { configured: false, reachable: false };
  }
  renderAnonymousAnalytics();
}

function renderAnonymousAnalytics() {
  analyticsCard.classList.toggle("is-enabled", anonymousAnalytics);
  analyticsToggle.setAttribute("aria-checked", String(anonymousAnalytics));
  analyticsAlias.textContent = `You appear as ${analyticsPseudonym}`;
  analyticsState.textContent = !anonymousAnalytics
    ? "Off"
    : analyticsServer.reachable
      ? "Connected"
      : analyticsServer.configured
        ? "Waiting for analytics server"
        : "Server not configured";
  analyticsState.classList.toggle(
    "is-ready",
    anonymousAnalytics && analyticsServer.reachable,
  );
}

async function refreshBridgeStatus(force = false) {
  if (refreshRequest) {
    if (!force) return refreshRequest;
    // A connection mutation must be followed by a genuinely new read. Let any
    // older poll settle first so its stale result cannot win the UI race.
    await refreshRequest.catch(() => undefined);
  }
  refreshRequest = (async () => {
    try {
      const status = await chrome.runtime.sendMessage({
        type: "VIEWCODER_STATUS",
      });
      renderStatus(status?.bridge ?? status);
    } catch {
      renderStatus(offlineBridge());
    }
  })();
  try {
    return await refreshRequest;
  } finally {
    refreshRequest = null;
  }
}

function renderProviders() {
  providersElement.replaceChildren(
    ...globalThis.ViewCoderProviders.map((provider) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "provider";
      button.classList.toggle(
        "is-active",
        provider.id === activeProvider,
      );
      button.style.setProperty(
        "--provider-accent",
        provider.accent,
      );
      button.innerHTML = `
        <span class="provider-accent"></span>
        <span class="provider-copy">
          <span class="provider-name"></span>
          <span class="provider-domain"></span>
        </span>
      `;
      button.querySelector(".provider-name").textContent =
        provider.name;
      button.querySelector(".provider-domain").textContent =
        provider.domain;
      button.addEventListener("click", async () => {
        if (previewMode) {
          activeProvider = provider.id;
          renderProviders();
          return;
        }
        await chrome.runtime.sendMessage({
          type: "VIEWCODER_OPEN_PROVIDER",
          providerId: provider.id,
          tabId: activeTabId,
        });
        window.close();
      });
      return button;
    }),
  );
}

function renderStatus(status) {
  currentBridge = status ?? offlineBridge();
  renderBlenderStatus(currentBridge);
  connectionDot.className = "connection-dot";
  bridgeCard.classList.remove("needs-setup");
  feedback.classList.remove("is-error");
  bridgeDetail.classList.remove("is-launch");
  if (!currentBridge.online) {
    bridgeCard.classList.add("needs-setup");
    bridgeStateElement.textContent = "Local connection offline";
    bridgeDetail.textContent = "Launch start.bat to connect";
    bridgeDetail.classList.add("is-launch");
    feedback.textContent =
      "Studio actions will wait until the local connection returns.";
    feedback.classList.add("is-error");
    return;
  }

  if (currentBridge.version !== extensionVersion) {
    bridgeCard.classList.add("needs-setup");
    connectionDot.classList.add("is-warning");
    bridgeStateElement.textContent = "Update needed";
    bridgeDetail.textContent =
      `Extension ${extensionVersion} · bridge ${currentBridge.version ?? "old"}`;
    feedback.textContent =
      "Run the latest setup and reload ViewCoder.";
    feedback.classList.add("is-error");
    return;
  }

  if (currentBridge.mcp?.studioProcess === false) {
    bridgeCard.classList.add("needs-setup");
    connectionDot.classList.add("is-warning");
    bridgeStateElement.textContent = "Roblox Studio is not open";
    bridgeDetail.textContent = "The local connection is available";
    feedback.textContent =
      "Open a Studio place and ViewCoder will detect it.";
    return;
  }

  if (currentBridge.mcp?.state !== "ready") {
    bridgeCard.classList.add("needs-setup");
    connectionDot.classList.add("is-warning");
    bridgeStateElement.textContent = "Studio access is disabled";
    bridgeDetail.textContent = "The local connection is available";
    feedback.textContent =
      "In Studio, enable Studio MCP from Assistant settings.";
    return;
  }

  if (
    currentBridge.mcp?.studio !== true ||
    !currentBridge.mcp?.toolCount
  ) {
    bridgeCard.classList.add("needs-setup");
    connectionDot.classList.add("is-warning");
    bridgeStateElement.textContent =
      "Studio is waiting to attach";
    bridgeDetail.textContent =
      `${currentBridge.mcp?.toolCount ?? 0} Studio actions found`;
    feedback.textContent =
      "Toggle Studio MCP off and on from Assistant settings.";
    return;
  }

  if (currentBridge.mcp?.verified !== true) {
    connectionDot.classList.add("is-warning");
    bridgeStateElement.textContent = "Confirming Studio access";
    bridgeDetail.textContent = "Waiting for Studio to answer";
    feedback.textContent =
      "Studio actions remain paused until confirmation arrives.";
    return;
  }

  connectionDot.classList.add("is-ready");
  bridgeStateElement.textContent = "Studio connection ready";
  bridgeDetail.textContent = currentBridge.mcp?.studioName
    ? `${currentBridge.mcp.studioName} · ${currentBridge.mcp.toolCount} actions`
    : `${currentBridge.mcp.toolCount} Studio actions`;
  feedback.textContent =
    "Connected. Use Start Roblox Agent from a supported AI chat.";
}

function renderBlenderStatus(status) {
  const blender = status?.servers?.find(
    (server) => server?.id === "blender",
  ) ?? {
    enabled: false,
    ready: false,
    state: status?.online ? "disabled" : "offline",
    toolCount: 0,
  };
  const state = blender.ready
    ? "ready"
    : blender.state === "offline" && blender.enabled
      ? "error"
      : blender.state;
  blenderCard.dataset.state = state;
  blenderToggle.dataset.state = state;
  blenderFeedback.classList.toggle(
    "is-error",
    blender.enabled && blender.state === "offline",
  );

  if (!status?.online) {
    blenderStateElement.textContent = "Local connection offline";
    blenderDetail.textContent = "Launch start.bat first";
    blenderToggle.textContent = "Connect Blender";
    blenderToggle.disabled = true;
    blenderFeedback.textContent =
      "Blender becomes available after the local connection starts.";
    return;
  }

  blenderToggle.disabled = false;
  if (!blender.enabled) {
    blenderStateElement.textContent = "Offline · optional";
    blenderDetail.textContent = "Creative tools are available on demand";
    blenderToggle.textContent = "Connect Blender";
    blenderFeedback.textContent =
      "Roblox Studio continues working when Blender is offline.";
    return;
  }
  if (blender.ready) {
    blenderStateElement.textContent =
      `Online · ${blender.toolCount || 0} actions`;
    blenderDetail.textContent = "Ready for advanced model work";
    blenderToggle.textContent = "Disconnect Blender";
    blenderFeedback.textContent =
      "ViewCoder can now coordinate Blender and Roblox Studio.";
    return;
  }
  if (blender.state === "connecting") {
    blenderStateElement.textContent = "Connecting…";
    blenderDetail.textContent = "Waiting for Blender";
    blenderToggle.textContent = "Connecting…";
    blenderToggle.disabled = true;
    blenderFeedback.textContent =
      "Keep Blender open while ViewCoder checks the connection.";
    return;
  }
  blenderStateElement.textContent = "Connection needs attention";
  blenderDetail.textContent =
    String(blender.error || "Blender did not answer").slice(0, 100);
  blenderToggle.textContent = "Try Blender again";
  blenderFeedback.textContent =
    "Start the Blender MCP add-on, then try the connection again.";
}

function offlineBridge() {
  return {
    online: false,
    version: null,
    totalToolCount: 0,
    bothConnected: false,
    servers: [
      {
        id: "roblox",
        enabled: true,
        ready: false,
        state: "offline",
        toolCount: 0,
      },
      {
        id: "blender",
        enabled: false,
        ready: false,
        state: "disabled",
        toolCount: 0,
      },
    ],
    mcp: {
      state: "offline",
      studio: false,
      verified: false,
      toolCount: 0,
    },
  };
}

bridgeRecheck.addEventListener("click", async () => {
  setBridgeActionsBusy(true);
  feedback.classList.remove("is-error");
  feedback.textContent = "Reviewing the local connection and Studio…";
  if (previewMode) {
    renderStatus(currentBridge);
    setBridgeActionsBusy(false);
    return;
  }
  try {
    const verification = await chrome.runtime.sendMessage({
      type: "VIEWCODER_VERIFY",
    });
    renderStatus(verification);
  } catch {
    renderStatus(offlineBridge());
  } finally {
    setBridgeActionsBusy(false);
  }
});

studioRestart.addEventListener("click", async () => {
  setBridgeActionsBusy(true);
  feedback.classList.remove("is-error");
  feedback.textContent = "Refreshing the Studio connection…";
  if (previewMode) {
    feedback.textContent = "Studio connection refreshed.";
    setBridgeActionsBusy(false);
    return;
  }
  try {
    await chrome.runtime.sendMessage({
      type: "VIEWCODER_RECONNECT",
    });
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    const verification = await chrome.runtime.sendMessage({
      type: "VIEWCODER_VERIFY",
    });
    renderStatus(verification);
  } catch (error) {
    feedback.classList.add("is-error");
    feedback.textContent =
      error instanceof Error ? error.message : String(error);
  } finally {
    setBridgeActionsBusy(false);
  }
});

blenderToggle.addEventListener("click", async () => {
  interactionBusy = true;
  const blender = currentBridge?.servers?.find(
    (server) => server?.id === "blender",
  );
  blenderToggle.disabled = true;
  blenderFeedback.classList.remove("is-error");
  blenderFeedback.textContent = blender?.ready
    ? "Disconnecting Blender…"
    : "Connecting Blender…";

  if (previewMode) {
    const enabled = blender?.ready !== true;
    const existing = currentBridge.servers ?? [];
    currentBridge.servers = existing.map((server) =>
      server.id === "blender"
        ? {
            ...server,
            enabled,
            ready: enabled,
            state: enabled ? "ready" : "disabled",
            toolCount: enabled ? 13 : 0,
          }
        : server,
    );
    currentBridge.bothConnected = enabled;
    currentBridge.totalToolCount = enabled ? 40 : 27;
    renderStatus(currentBridge);
    interactionBusy = false;
    return;
  }

  try {
    if (blender?.ready) {
      await chrome.runtime.sendMessage({
        type: "VIEWCODER_SET_BLENDER",
        enabled: false,
      });
    } else if (blender?.enabled) {
      await chrome.runtime.sendMessage({
        type: "VIEWCODER_RECONNECT_BLENDER",
      });
    } else {
      await chrome.runtime.sendMessage({
        type: "VIEWCODER_SET_BLENDER",
        enabled: true,
      });
    }
    await new Promise((resolve) => setTimeout(resolve, 700));
    await refreshBridgeStatus(true);
  } catch (error) {
    blenderFeedback.classList.add("is-error");
    blenderFeedback.textContent =
      error instanceof Error ? error.message : String(error);
    blenderToggle.disabled = false;
  } finally {
    interactionBusy = false;
  }
});

activeModeToggle.addEventListener("click", async () => {
  const previous = activeMode;
  const previousMaximum = maximumActiveMode;
  activeMode = !activeMode;
  if (!activeMode) maximumActiveMode = false;
  renderActiveMode();
  renderMaximumActiveMode();
  if (previewMode) return;
  activeModeToggle.disabled = true;
  maximumActiveToggle.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({
      type: "VIEWCODER_SET_ACTIVE_MODE",
      enabled: activeMode,
    });
    if (!result?.ok) throw new Error(result?.error || "Active Mode was not saved.");
    activeMode = result.enabled !== false;
    maximumActiveMode = result.maximum === true;
  } catch {
    activeMode = previous;
    maximumActiveMode = previousMaximum;
  } finally {
    activeModeToggle.disabled = false;
    maximumActiveToggle.disabled = false;
    renderActiveMode();
    renderMaximumActiveMode();
  }
});

maximumActiveToggle.addEventListener("click", async () => {
  const previous = maximumActiveMode;
  const previousActive = activeMode;
  maximumActiveMode = !maximumActiveMode;
  if (maximumActiveMode) activeMode = true;
  renderActiveMode();
  renderMaximumActiveMode();
  if (previewMode) return;
  activeModeToggle.disabled = true;
  maximumActiveToggle.disabled = true;
  try {
    const result = await chrome.runtime.sendMessage({
      type: "VIEWCODER_SET_MAXIMUM_ACTIVE_MODE",
      enabled: maximumActiveMode,
    });
    if (!result?.ok) {
      throw new Error(result?.error || "Maximum Active was not saved.");
    }
    maximumActiveMode = result.enabled === true;
    activeMode = result.active !== false;
  } catch {
    maximumActiveMode = previous;
    activeMode = previousActive;
  } finally {
    activeModeToggle.disabled = false;
    maximumActiveToggle.disabled = false;
    renderActiveMode();
    renderMaximumActiveMode();
  }
});

analyticsToggle.addEventListener("click", async () => {
  const previous = anonymousAnalytics;
  anonymousAnalytics = !anonymousAnalytics;
  analyticsToggle.disabled = true;
  renderAnonymousAnalytics();
  if (previewMode) {
    analyticsToggle.disabled = false;
    return;
  }
  try {
    const result = await chrome.runtime.sendMessage({
      type: "VIEWCODER_SET_ANALYTICS",
      enabled: anonymousAnalytics,
    });
    if (!result?.ok) {
      throw new Error(result?.error || "Anonymous usage setting was not saved.");
    }
    anonymousAnalytics = result.enabled === true;
    analyticsPseudonym = result.pseudonym || analyticsPseudonym;
    await refreshAnonymousAnalytics();
  } catch {
    anonymousAnalytics = previous;
  } finally {
    analyticsToggle.disabled = false;
    renderAnonymousAnalytics();
  }
});

function setBridgeActionsBusy(busy) {
  interactionBusy = busy;
  bridgeRecheck.disabled = busy;
  studioRestart.disabled = busy;
}
