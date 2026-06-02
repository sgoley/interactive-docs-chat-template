(() => {
  const chatRoot = document.getElementById("native-chat");
  if (!chatRoot) return;

  const params = new URLSearchParams(window.location.search);
  const endpoint = params.get("chat_api") || chatRoot.dataset.chatEndpoint || "/chat";
  const feedbackEndpoint =
    params.get("feedback_api") || chatRoot.dataset.feedbackEndpoint || endpoint.replace(/\/chat\/?$/i, "/feedback");
  const thread = document.getElementById("chat-thread");
  const form = document.getElementById("chat-form");
  const input = document.getElementById("chat-input");
  const sourceCards = document.getElementById("source-cards");
  const packetForm = document.getElementById("packet-form");
  const packetStatus = document.getElementById("packet-status");
  const history = [];
  let docs = [];
  let mode = "discover";
  let lastSources = [];
  const sessionId = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
  const draftKey = "interactive-docs-packet-v1";

  const escapeHtml = (value) =>
    String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

  const renderInline = (value) =>
    escapeHtml(value)
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");

  const renderMarkdown = (value) =>
    String(value || "")
      .split(/\n{2,}/)
      .map((part) => `<p>${renderInline(part.replace(/\n/g, " "))}</p>`)
      .join("");

  const appendMessage = (role, text) => {
    thread.querySelector(".chat-empty")?.remove();
    const node = document.createElement("div");
    node.className = role === "user" ? "chat-message chat-message-user" : "chat-message chat-message-assistant";
    node.textContent = text;
    thread.appendChild(node);
    thread.scrollTop = thread.scrollHeight;
    return node;
  };

  const tokenize = (value) =>
    String(value).toLowerCase().split(/[^a-z0-9]+/g).filter((token) => token.length > 2);

  const selectDocs = (query) => {
    const terms = tokenize(query);
    return docs
      .map((doc) => {
        const haystack = `${doc.title} ${doc.source_path} ${doc.markdown}`.toLowerCase();
        return { doc, score: terms.reduce((score, term) => score + (haystack.includes(term) ? 1 : 0), 0) };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map((item) => item.doc);
  };

  const renderSources = (sources) => {
    sourceCards.innerHTML = "";
    if (!sources.length) {
      sourceCards.innerHTML = '<p class="muted">No close source matches yet.</p>';
      return;
    }
    sources.forEach((source) => {
      const link = document.createElement("a");
      link.className = "source-card";
      link.href = source.href || "#";
      link.innerHTML = `${escapeHtml(source.title || "Untitled")}<span>${escapeHtml(source.kind || "doc")} · ${escapeHtml(source.source_path || "")}</span>`;
      sourceCards.appendChild(link);
    });
  };

  const streamReply = async (response, onChunk) => {
    const reader = response.body?.getReader();
    if (!reader) {
      const json = await response.json();
      onChunk(json?.choices?.[0]?.message?.content || "");
      return;
    }
    const decoder = new TextDecoder();
    let buffer = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const event = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        event.split("\n").forEach((line) => {
          if (!line.startsWith("data:")) return;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") return;
          try {
            const parsed = JSON.parse(data);
            onChunk(parsed?.choices?.[0]?.delta?.content || "");
          } catch {
            // Ignore malformed stream fragments.
          }
        });
        boundary = buffer.indexOf("\n\n");
      }
    }
  };

  const formFields = () => {
    const data = new FormData(packetForm);
    return {
      contact: String(data.get("contact") || "").trim(),
      stage: String(data.get("stage") || "").trim(),
      goal: String(data.get("goal") || "").trim(),
      context: String(data.get("context") || "").trim(),
      evidence: String(data.get("evidence") || "").trim(),
      consent: data.get("consent") === "yes",
    };
  };

  const buildPacket = () => ({
    schema: "interactive-docs.handoff.v1",
    session_id: sessionId,
    created_at: new Date().toISOString(),
    source_url: window.location.href,
    mode,
    fields: formFields(),
    sources: lastSources,
    transcript: history.slice(-20),
  });

  const setStatus = (message, error = false) => {
    packetStatus.textContent = message;
    packetStatus.classList.toggle("chat-error", error);
  };

  const saveDraft = () => {
    localStorage.setItem(draftKey, JSON.stringify({ expires_at: Date.now() + 604800000, fields: formFields() }));
  };

  const restoreDraft = () => {
    const raw = localStorage.getItem(draftKey);
    if (!raw) return;
    const draft = JSON.parse(raw);
    if (draft.expires_at < Date.now()) {
      localStorage.removeItem(draftKey);
      return;
    }
    Object.entries(draft.fields || {}).forEach(([key, value]) => {
      const field = packetForm.elements.namedItem(key);
      if (field instanceof HTMLInputElement && field.type === "checkbox") field.checked = Boolean(value);
      else if (field) field.value = String(value || "");
    });
  };

  const postPacket = async () => {
    const packet = buildPacket();
    if (!packet.fields.consent) {
      setStatus("Consent is required before sending the packet.", true);
      return;
    }
    const response = await fetch(feedbackEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ packet }),
    });
    if (!response.ok) throw new Error(await response.text());
    const result = await response.json();
    if (!result.stored && !result.forwarded) {
      setStatus(`Packet accepted but no storage/forwarding is configured. Copy or download it as a fallback. Reference: ${result.id || "none"}.`, true);
      return;
    }
    setStatus(`Packet accepted. Reference: ${result.id || "none"}.`);
  };

  document.querySelectorAll("[data-chat-mode]").forEach((button) => {
    button.addEventListener("click", () => {
      mode = button.dataset.chatMode || "discover";
      document.querySelectorAll("[data-chat-mode]").forEach((item) => item.classList.remove("active"));
      button.classList.add("active");
    });
  });

  document.querySelectorAll("[data-prompt]").forEach((button) => {
    button.addEventListener("click", () => {
      input.value = button.dataset.prompt || "";
      input.focus();
    });
  });

  packetForm.addEventListener("input", saveDraft);
  packetForm.addEventListener("change", saveDraft);
  packetForm.querySelector("[data-copy-packet]").addEventListener("click", async () => {
    await navigator.clipboard.writeText(JSON.stringify(buildPacket(), null, 2));
    setStatus("Packet copied.");
  });
  packetForm.querySelector("[data-download-packet]").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(buildPacket(), null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "handoff-packet.json";
    link.click();
    URL.revokeObjectURL(link.href);
    setStatus("Packet downloaded.");
  });
  packetForm.querySelector("[data-send-packet]").addEventListener("click", () => {
    postPacket().catch((error) => setStatus(error.message || "Unable to send packet.", true));
  });
  packetForm.querySelector("[data-clear-packet]").addEventListener("click", () => {
    packetForm.reset();
    localStorage.removeItem(draftKey);
    setStatus("Draft cleared.");
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const userText = input.value.trim();
    if (!userText) return;
    input.value = "";
    appendMessage("user", userText);
    history.push({ role: "user", content: userText });
    lastSources = selectDocs(userText);
    renderSources(lastSources);
    const assistant = appendMessage("assistant", "...");
    let assistantText = "";
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, stream: true, messages: history.slice(-10) }),
      });
      if (!response.ok) throw new Error(await response.text());
      await streamReply(response, (chunk) => {
        assistantText += chunk;
        assistant.textContent = assistantText || "...";
      });
    } catch (error) {
      assistantText = `Request error: ${error.message || "unknown failure"}`;
    }
    assistant.innerHTML = assistantText.startsWith("Request error:")
      ? `<p class="chat-error">${escapeHtml(assistantText)}</p>`
      : renderMarkdown(assistantText);
    history.push({ role: "assistant", content: assistantText });
  });

  thread.innerHTML = '<p class="chat-empty">Ask a question to start.</p>';
  restoreDraft();
  fetch("assets/data/site-context.json", { cache: "no-store" })
    .then((response) => response.json())
    .then((context) => {
      docs = Array.isArray(context.documents) ? context.documents : [];
    })
    .catch(() => {
      appendMessage("assistant", "Context warning: unable to load assets/data/site-context.json.");
    });
})();
