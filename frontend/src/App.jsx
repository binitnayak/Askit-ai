import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import "./App.css";

const API_URL = (
  import.meta.env.VITE_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const parseResponseData = async (response) => {
  const text = await response.text();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    if (text.trim().startsWith("<")) {
      return {
        error: "Backend server is waking up or unavailable. Please try again in a few seconds.",
      };
    }
    return { error: text };
  }
};

const getErrorMessage = (data, fallback) =>
  data?.error || data?.detail || fallback;

function App() {
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const [conversations, setConversations] = useState([]);

  const [sourceLoaded, setSourceLoaded] = useState(false);
  const [sourceName, setSourceName] = useState("");

  const [loadingYoutube, setLoadingYoutube] = useState(false);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [loadingText, setLoadingText] = useState(false);
  const [loadingChat, setLoadingChat] = useState(false);
  const [loadingConversations, setLoadingConversations] = useState(false);

  const [showPasteText, setShowPasteText] = useState(false);
  const [pastedTitle, setPastedTitle] = useState("");
  const [pastedText, setPastedText] = useState("");
  const [youtubeNotice, setYoutubeNotice] = useState("");

  const [copiedIndex, setCopiedIndex] = useState(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  const messagesEndRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const pasteTextareaRef = useRef(null);

  const loadConversations = useCallback(async () => {
    try {
      setLoadingConversations(true);

      const response = await fetch(`${API_URL}/conversations`);
      const data = await parseResponseData(response);

      if (!response.ok || data.success === false) {
        console.error(
          "Could not load conversations:",
          getErrorMessage(data, `HTTP ${response.status}`)
        );
        return;
      }

      setConversations(data.conversations || []);
    } catch (error) {
      console.error("Load conversations error:", error);
    } finally {
      setLoadingConversations(false);
    }
  }, []);

  useEffect(() => {
    let active = true;

    fetch(`${API_URL}/conversations`)
      .then(async (response) => ({
        ok: response.ok,
        status: response.status,
        data: await parseResponseData(response),
      }))
      .then(({ ok, status, data }) => {
        if (!active) return;
        if (!ok || data.success === false) {
          console.error(
            "Could not load conversations:",
            getErrorMessage(data, `HTTP ${status}`)
          );
          return;
        }
        setConversations(data.conversations || []);
      })
      .catch((error) => {
        if (active) {
          console.error("Load conversations error:", error);
        }
      })
      .finally(() => {
        if (active) {
          setLoadingConversations(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "end",
    });
  }, [messages, loadingChat]);

  // Close the mobile drawer with Escape.
  useEffect(() => {
    const handleEscape = (event) => {
      if (event.key === "Escape") {
        setMobileSidebarOpen(false);
      }
    };

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, []);

  const resizeTextarea = () => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 180)}px`;
  };

  const toggleSidebar = () => {
    if (window.matchMedia("(max-width: 768px)").matches) {
      setMobileSidebarOpen((previous) => !previous);
    } else {
      setSidebarCollapsed((previous) => !previous);
    }
  };

  const closeMobileSidebar = () => setMobileSidebarOpen(false);

  // Helper to ensure a conversation exists before uploading/asking
  const ensureConversationId = async () => {
    if (conversationId !== null) return conversationId;

    try {
      const response = await fetch(`${API_URL}/conversations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "New Chat" }),
      });

      const data = await parseResponseData(response);
      if (response.ok && data.success !== false) {
        const newId = data.conversation_id ?? data.conversation?.id ?? data.id;
        if (newId) {
          setConversationId(newId);
          return newId;
        }
      }
    } catch (error) {
      console.error("Auto conversation creation error:", error);
    }
    return null;
  };

  const resetCurrentChat = () => {
    setConversationId(null);
    setMessages([]);
    setQuestion("");
    setSourceLoaded(false);
    setSourceName("");
    setYoutubeUrl("");
    setShowPasteText(false);
    setPastedTitle("");
    setPastedText("");
    setYoutubeNotice("");
    setCopiedIndex(null);

    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  };

  const newChat = async () => {
    try {
      const response = await fetch(`${API_URL}/conversations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "New Chat" }),
      });

      const data = await parseResponseData(response);

      if (!response.ok || data.success === false) {
        alert(getErrorMessage(data, "Could not create a new conversation."));
        return;
      }

      const newId =
        data.conversation_id ?? data.conversation?.id ?? data.id;

      setConversationId(newId ?? null);
      setMessages([]);
      setQuestion("");
      setSourceLoaded(false);
      setSourceName("");
      setYoutubeUrl("");
      setShowPasteText(false);
      setPastedTitle("");
      setPastedText("");
      setYoutubeNotice("");
      setCopiedIndex(null);
      closeMobileSidebar();

      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }

      await loadConversations();
    } catch (error) {
      console.error("New conversation error:", error);
      alert("Cannot connect to AskIt backend.");
    }
  };

  const openConversation = async (id) => {
    try {
      const response = await fetch(`${API_URL}/conversations/${id}`);
      const data = await parseResponseData(response);

      if (!response.ok || data.success === false) {
        alert(getErrorMessage(data, "Could not open conversation."));
        return;
      }

      const conversation = data.conversation || {};
      const loadedMessages = data.messages || conversation.messages || [];

      setConversationId(conversation.id ?? id);
      setMessages(loadedMessages);
      setQuestion("");
      setCopiedIndex(null);

      const currentSourceName =
        conversation.source_name || conversation.document_name || "";
      const currentSourceType = conversation.source_type || "";

      setSourceName(currentSourceName);
      setSourceLoaded(
        Boolean(
          conversation.source_loaded ||
          conversation.source_text ||
          currentSourceName ||
          currentSourceType
        )
      );

      setYoutubeUrl("");
      setShowPasteText(false);
      setYoutubeNotice("");
      closeMobileSidebar();

      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    } catch (error) {
      console.error("Open conversation error:", error);
      alert("Cannot connect to AskIt backend.");
    }
  };

  const renameConversation = async (event, id, currentTitle) => {
    event.stopPropagation();

    const newTitle = window.prompt(
      "Enter new conversation name:",
      currentTitle || "New Chat"
    );

    if (newTitle === null) return;

    const trimmedTitle = newTitle.trim();

    if (!trimmedTitle) {
      alert("Chat name cannot be empty.");
      return;
    }

    try {
      const response = await fetch(
        `${API_URL}/conversations/${id}/rename`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: trimmedTitle }),
        }
      );

      const data = await parseResponseData(response);

      if (!response.ok || data.success === false) {
        alert(getErrorMessage(data, "Could not rename conversation."));
        return;
      }

      await loadConversations();
    } catch (error) {
      console.error("Rename conversation error:", error);
      alert("Cannot connect to AskIt backend.");
    }
  };

  const deleteConversation = async (event, id) => {
    event.stopPropagation();

    if (!window.confirm("Delete this conversation?")) return;

    try {
      const response = await fetch(`${API_URL}/conversations/${id}`, {
        method: "DELETE",
      });

      const data = await parseResponseData(response);

      if (!response.ok || data.success === false) {
        alert(getErrorMessage(data, "Could not delete conversation."));
        return;
      }

      if (String(conversationId) === String(id)) {
        resetCurrentChat();
      }

      await loadConversations();
    } catch (error) {
      console.error("Delete conversation error:", error);
      alert("Cannot connect to AskIt backend.");
    }
  };

  const extractYoutubeId = (value) => {
    try {
      const url = new URL(value.trim());
      const hostname = url.hostname.replace(/^www\./, "");
      const pathParts = url.pathname.split("/").filter(Boolean);

      if (
        hostname === "youtube.com" ||
        hostname === "m.youtube.com" ||
        hostname === "music.youtube.com"
      ) {
        if (url.searchParams.get("v")) {
          return url.searchParams.get("v");
        }
        if (
          pathParts.length >= 2 &&
          ["shorts", "live", "embed"].includes(pathParts[0])
        ) {
          return pathParts[1];
        }
      }

      if (hostname === "youtu.be") {
        return pathParts[0] || null;
      }

      return null;
    } catch {
      return null;
    }
  };

  const loadYoutube = async () => {
    const urlValue = youtubeUrl.trim();

    if (!urlValue) {
      alert("Please paste a YouTube URL.");
      return;
    }

    const videoId = extractYoutubeId(urlValue);

    if (!videoId) {
      alert("Please enter a valid YouTube URL.");
      return;
    }

    const activeConvId = await ensureConversationId();

    try {
      setLoadingYoutube(true);
      setYoutubeNotice("");

      const response = await fetch(`${API_URL}/youtube`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          video_id: videoId,
          conversation_id: activeConvId,
        }),
      });

      const data = await parseResponseData(response);

      if (!response.ok || data.success === false) {
        const errorMsg = getErrorMessage(data, "Unable to load YouTube video.");
        if (errorMsg.toLowerCase().includes("blocked")) {
          setYoutubeNotice(
            "YouTube blocked this cloud server request. You can paste the video's transcript below instead."
          );
          setShowPasteText(true);
          requestAnimationFrame(() => pasteTextareaRef.current?.focus());
          return;
        }
        alert(errorMsg);
        return;
      }

      setConversationId(data.conversation_id ?? activeConvId);
      setSourceLoaded(true);
      setSourceName(`YouTube video · ${videoId}`);
      setMessages([
        {
          role: "assistant",
          content:
            "Your YouTube video is ready. Ask me anything about its content.",
        },
      ]);

      setYoutubeUrl("");
      setShowPasteText(false);
      setYoutubeNotice("");
      closeMobileSidebar();
      await loadConversations();
    } catch (error) {
      console.error("YouTube error:", error);
      alert("Cannot connect to AskIt backend. Make sure FastAPI is running.");
    } finally {
      setLoadingYoutube(false);
    }
  };

  const openFilePicker = () => fileInputRef.current?.click();

  const openPastePanel = () => {
    setShowPasteText(true);
    requestAnimationFrame(() => pasteTextareaRef.current?.focus());
  };

  const loadPastedText = async () => {
    const trimmedText = pastedText.trim();
    if (!trimmedText) {
      alert("Please paste a transcript or text first.");
      return;
    }

    const activeConvId = await ensureConversationId();

    try {
      setLoadingText(true);

      const response = await fetch(`${API_URL}/text`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: trimmedText,
          title: pastedTitle.trim() || null,
          conversation_id: activeConvId,
        }),
      });

      const data = await parseResponseData(response);

      if (!response.ok || data.success === false) {
        alert(getErrorMessage(data, "Unable to process this text."));
        return;
      }

      const loadedName = data.source_name || pastedTitle.trim() || "Pasted transcript";
      setConversationId(data.conversation_id ?? activeConvId);
      setSourceLoaded(true);
      setSourceName(loadedName);
      setMessages([
        {
          role: "assistant",
          content: `**${loadedName}** is ready. You can now ask questions about this content.`,
        },
      ]);

      setPastedText("");
      setPastedTitle("");
      setShowPasteText(false);
      setYoutubeNotice("");
      closeMobileSidebar();
      await loadConversations();
    } catch (error) {
      console.error("Pasted text error:", error);
      alert("Cannot connect to AskIt backend. Make sure FastAPI is running.");
    } finally {
      setLoadingText(false);
    }
  };

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;

    const isPdf =
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf");
    const isTxt =
      file.type === "text/plain" ||
      file.name.toLowerCase().endsWith(".txt");

    if (!isPdf && !isTxt) {
      alert("Only PDF and TXT files are supported.");
      event.target.value = "";
      return;
    }

    const activeConvId = await ensureConversationId();

    try {
      setLoadingPdf(true);

      const formData = new FormData();
      formData.append("file", file);

      if (activeConvId !== null) {
        formData.append("conversation_id", activeConvId);
      }

      const response = await fetch(`${API_URL}/document`, {
        method: "POST",
        body: formData,
      });

      const data = await parseResponseData(response);

      if (!response.ok || data.success === false) {
        alert(getErrorMessage(data, "Unable to process this document."));
        return;
      }

      setConversationId(data.conversation_id ?? activeConvId);
      setSourceLoaded(true);
      setSourceName(file.name);
      setMessages([
        {
          role: "assistant",
          content: `**${file.name}** is ready. You can now ask questions about this document.`,
        },
      ]);

      closeMobileSidebar();
      await loadConversations();
    } catch (error) {
      console.error("Document error:", error);
      alert("Cannot connect to AskIt backend. Make sure FastAPI is running.");
    } finally {
      setLoadingPdf(false);
      event.target.value = "";
    }
  };

  const askQuestion = async () => {
    const userQuestion = question.trim();

    if (!userQuestion || loadingChat) return;

    if (!sourceLoaded) {
      alert("Please load a YouTube video or document first.");
      return;
    }

    const activeConvId = await ensureConversationId();
    if (activeConvId === null) {
      alert("Conversation not found. Please create a new chat and load a source.");
      return;
    }

    setMessages((previous) => [
      ...previous,
      { role: "user", content: userQuestion },
    ]);
    setQuestion("");

    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }

    try {
      setLoadingChat(true);

      const response = await fetch(`${API_URL}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: userQuestion,
          conversation_id: activeConvId,
        }),
      });

      const data = await parseResponseData(response);

      if (!response.ok || data.success === false) {
        setMessages((previous) => [
          ...previous,
          {
            role: "assistant",
            content: getErrorMessage(data, "I couldn't process that request."),
            error: true,
          },
        ]);
        return;
      }

      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: data.answer || "I couldn't generate an answer.",
        },
      ]);

      await loadConversations();
    } catch (error) {
      console.error("Chat error:", error);

      setMessages((previous) => [
        ...previous,
        {
          role: "assistant",
          content: "I couldn't connect to the server. Please try again.",
          error: true,
        },
      ]);
    } finally {
      setLoadingChat(false);
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent?.isComposing) {
      event.preventDefault();
      askQuestion();
    }
  };

  const copyMessage = async (content, index) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedIndex(index);

      window.setTimeout(() => {
        setCopiedIndex((current) => (current === index ? null : current));
      }, 1500);
    } catch (error) {
      console.error("Copy error:", error);
      alert("Unable to copy. Please select the text and copy it manually.");
    }
  };

  const applySuggestion = (text) => {
    setQuestion(text);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      resizeTextarea();
    });
  };

  const formatConversationTime = (dateString) => {
    if (!dateString) return "";

    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) return "";

    return date.toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
  };

  return (
    <div
      className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""} ${
        mobileSidebarOpen ? "mobile-sidebar-open" : ""
      }`}
    >
      {mobileSidebarOpen && (
        <button
          className="sidebar-overlay"
          aria-label="Close navigation menu"
          onClick={closeMobileSidebar}
        />
      )}

      <aside className="sidebar">
        <div className="sidebar-header">
          <div className="logo-mark" aria-label="AskIt logo">
            A
          </div>

          {!sidebarCollapsed && (
            <div className="logo-text">
              <strong>AskIt</strong>
              <span>Your knowledge space</span>
            </div>
          )}

          <button
            className="mobile-close"
            onClick={closeMobileSidebar}
            aria-label="Close menu"
          >
            ×
          </button>
        </div>

        <button
          className="new-chat-button"
          onClick={newChat}
          title="New conversation"
        >
          <span className="new-chat-icon">+</span>
          {!sidebarCollapsed && <span>New chat</span>}
        </button>

        <div className="sidebar-content">
          {!sidebarCollapsed && (
            <div className="sidebar-title">WORKSPACE</div>
          )}

          <button
            className="sidebar-nav-item active"
            onClick={closeMobileSidebar}
          >
            <span className="nav-icon">⌂</span>
            {!sidebarCollapsed && <span>Chat</span>}
          </button>

          <button
            className="sidebar-nav-item"
            onClick={() => {
              openFilePicker();
              closeMobileSidebar();
            }}
          >
            <span className="nav-icon">▤</span>
            {!sidebarCollapsed && <span>Documents</span>}
          </button>

          {!sidebarCollapsed && (
            <>
              <div className="sidebar-title recent-title">
                RECENT CHATS
              </div>

              <div className="conversation-list">
                {loadingConversations ? (
                  <div className="history-empty">Loading chats...</div>
                ) : conversations.length === 0 ? (
                  <div className="history-empty">
                    Your conversations will appear here.
                  </div>
                ) : (
                  conversations.map((conversation) => (
                    <div
                      key={conversation.id}
                      className={`recent-chat ${
                        String(conversationId) === String(conversation.id)
                          ? "active"
                          : ""
                      }`}
                    >
                      <button
                        className="recent-chat-open"
                        onClick={() => openConversation(conversation.id)}
                        title={conversation.title || "New Chat"}
                      >
                        <span className="recent-dot" />
                        <span className="recent-chat-info">
                          <span className="recent-chat-name">
                            {conversation.title || "New Chat"}
                          </span>
                          <span className="recent-chat-time">
                            {formatConversationTime(conversation.updated_at)}
                          </span>
                        </span>
                      </button>

                      <div className="chat-actions">
                        <button
                          className="chat-action-button"
                          aria-label="Rename conversation"
                          title="Rename"
                          onClick={(event) =>
                            renameConversation(
                              event,
                              conversation.id,
                              conversation.title
                            )
                          }
                        >
                          ✎
                        </button>

                        <button
                          className="chat-action-button delete-action"
                          aria-label="Delete conversation"
                          title="Delete"
                          onClick={(event) =>
                            deleteConversation(event, conversation.id)
                          }
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        {!sidebarCollapsed && (
          <div className="sidebar-footer">
            <div className="plan-card">
              <div className="plan-icon">✳</div>
              <div>
                <strong>AskIt AI</strong>
                <span>Learn from your content</span>
              </div>
            </div>
          </div>
        )}
      </aside>

      <main className="main">
        <header className="topbar">
          <div className="topbar-left">
            <button
              className="menu-button"
              onClick={toggleSidebar}
              aria-label="Open navigation menu"
              title="Menu"
            >
              <span />
              <span />
              <span />
            </button>

            <div className="topbar-heading">
              <div className="topbar-title">AskIt</div>
              <div className="topbar-subtitle">
                {sourceLoaded
                  ? sourceName
                  : "Your personal knowledge assistant"}
              </div>
            </div>
          </div>

          <div className="topbar-right">
            {sourceLoaded && (
              <div className="connection-status">
                <span />
                <span>Source ready</span>
              </div>
            )}

            <button
              className="topbar-new-chat"
              onClick={newChat}
              title="Start a new chat"
            >
              <span>+</span>
              <span>New chat</span>
            </button>
          </div>
        </header>

        <section className="chat-area">
          {messages.length === 0 ? (
            <div className="empty-state">
              <div className="welcome-mark">A</div>

              <div className="welcome-eyebrow">YOUR AI WORKSPACE</div>
              <h1>What would you like to understand?</h1>
              <p className="welcome-description">
                Add a video or document. AskIt will help you explore its
                content, find key ideas, and get answers.
              </p>

              <div className="source-card">
                <div className="source-card-heading">
                  <div>
                    <h2>Add a source</h2>
                    <p>Choose a video or a document to get started.</p>
                  </div>
                  <span className="source-card-symbol">↗</span>
                </div>

                <div className="source-options">
                  <button
                    className="source-option"
                    onClick={() =>
                      document.getElementById("youtube-input")?.focus()
                    }
                  >
                    <span className="source-option-icon youtube-icon">▶</span>
                    <span className="source-option-content">
                      <strong>YouTube video</strong>
                      <span>Ask questions about a video</span>
                    </span>
                    <span className="option-arrow">↗</span>
                  </button>

                  <button
                    className="source-option"
                    onClick={openFilePicker}
                    disabled={loadingPdf}
                  >
                    <span className="source-option-icon document-icon">▤</span>
                    <span className="source-option-content">
                      <strong>PDF or TXT</strong>
                      <span>Explore your own documents</span>
                    </span>
                    <span className="option-arrow">↗</span>
                  </button>

                  <button
                    className="source-option"
                    onClick={openPastePanel}
                    disabled={loadingText}
                  >
                    <span className="source-option-icon paste-icon">✎</span>
                    <span className="source-option-content">
                      <strong>Paste transcript</strong>
                      <span>Video transcript or notes</span>
                    </span>
                    <span className="option-arrow">↗</span>
                  </button>
                </div>

                <div className="source-input-label">YOUTUBE LINK</div>
                <form
                  className="source-input"
                  onSubmit={(event) => {
                    event.preventDefault();
                    loadYoutube();
                  }}
                >
                  <span className="url-icon">↗</span>
                  <input
                    id="youtube-input"
                    type="url"
                    placeholder="Paste a YouTube URL..."
                    value={youtubeUrl}
                    onChange={(event) => setYoutubeUrl(event.target.value)}
                    aria-label="YouTube URL"
                  />
                  <button
                    type="submit"
                    disabled={loadingYoutube || !youtubeUrl.trim()}
                  >
                    {loadingYoutube ? "Loading..." : "Connect"}
                  </button>
                </form>

                {youtubeNotice && (
                  <div className="source-notice" role="status">
                    <span>{youtubeNotice}</span>
                    {!showPasteText && (
                      <button type="button" onClick={openPastePanel}>
                        Paste transcript instead
                      </button>
                    )}
                  </div>
                )}

                <button
                  className="upload-button"
                  onClick={openFilePicker}
                  disabled={loadingPdf}
                >
                  <span>{loadingPdf ? "◌" : "↑"}</span>
                  {loadingPdf ? "Processing document..." : "Choose a PDF or TXT file"}
                </button>

                {showPasteText && (
                  <form
                    className="paste-panel"
                    onSubmit={(event) => {
                      event.preventDefault();
                      loadPastedText();
                    }}
                  >
                    <div className="source-input-label">
                      PASTE TRANSCRIPT OR TEXT
                    </div>
                    <input
                      type="text"
                      className="paste-title-input"
                      placeholder="Optional title (e.g. Video name or Notes)"
                      value={pastedTitle}
                      onChange={(event) => setPastedTitle(event.target.value)}
                      aria-label="Transcript or text title"
                    />
                    <textarea
                      ref={pasteTextareaRef}
                      rows={5}
                      className="paste-textarea"
                      placeholder="On YouTube, click '...more' -> 'Show transcript', copy & paste it here (or paste any text)..."
                      value={pastedText}
                      onChange={(event) => setPastedText(event.target.value)}
                      aria-label="Pasted transcript or text"
                    />
                    <div className="paste-actions">
                      <button
                        type="button"
                        className="paste-cancel"
                        onClick={() => {
                          setShowPasteText(false);
                          setYoutubeNotice("");
                        }}
                        disabled={loadingText}
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        className="paste-submit"
                        disabled={loadingText || !pastedText.trim()}
                      >
                        {loadingText ? "Processing..." : "Use this text"}
                      </button>
                    </div>
                  </form>
                )}
              </div>

              <div className="suggestion-heading">OR TRY ASKING</div>
              <div className="suggestions">
                <button
                  onClick={() => applySuggestion("Summarize this content")}
                >
                  <span>✳</span> Summarize
                </button>
                <button
                  onClick={() => applySuggestion("What are the main points?")}
                >
                  <span>≡</span> Find key points
                </button>
                <button
                  onClick={() =>
                    applySuggestion("Explain this in simple language")
                  }
                >
                  <span>◌</span> Explain simply
                </button>
              </div>
            </div>
          ) : (
            <div className="conversation">
              {messages.map((message, index) => (
                <article
                  key={message.id || `${message.role}-${index}`}
                  className={`message ${message.role}`}
                >
                  <div className="message-inner">
                    <div
                      className={`message-avatar ${message.role}`}
                      aria-hidden="true"
                    >
                      {message.role === "user" ? "Y" : "A"}
                    </div>

                    <div className="message-main">
                      <div className="message-meta">
                        {message.role === "user" ? "You" : "AskIt"}
                        {message.role === "assistant" && (
                          <span className="assistant-label">AI assistant</span>
                        )}
                      </div>

                      <div
                        className={`message-content ${
                          message.error ? "message-error" : ""
                        }`}
                      >
                        {message.role === "assistant" && !message.error ? (
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>
                            {message.content || ""}
                          </ReactMarkdown>
                        ) : (
                          message.content
                        )}
                      </div>

                      {message.role === "assistant" && !message.error && (
                        <div className="message-actions">
                          <button
                            onClick={() => copyMessage(message.content, index)}
                          >
                            <span>{copiedIndex === index ? "✓" : "▢"}</span>
                            {copiedIndex === index ? "Copied" : "Copy answer"}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              ))}

              {loadingChat && (
                <div className="message assistant">
                  <div className="message-inner">
                    <div className="message-avatar assistant">A</div>
                    <div className="message-main">
                      <div className="message-meta">AskIt</div>
                      <div className="typing-indicator" aria-label="Thinking">
                        <span />
                        <span />
                        <span />
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </section>

        <footer className="composer-wrapper">
          <div className={`composer ${!sourceLoaded ? "composer-disabled" : ""}`}>
            <textarea
              ref={textareaRef}
              rows={1}
              value={question}
              disabled={!sourceLoaded || loadingChat}
              placeholder={
                sourceLoaded
                  ? "Ask anything about your source..."
                  : "Connect a source to start chatting"
              }
              onChange={(event) => {
                setQuestion(event.target.value);
                resizeTextarea();
              }}
              onKeyDown={handleKeyDown}
              aria-label="Your message"
            />

            <button
              className="send-button"
              onClick={askQuestion}
              disabled={!sourceLoaded || loadingChat || !question.trim()}
              aria-label="Send message"
              title="Send message"
            >
              {loadingChat ? (
                <span className="send-loading">···</span>
              ) : (
                <span>↑</span>
              )}
            </button>
          </div>

          <div className="composer-footer">
            <span>AskIt can make mistakes. Verify important information.</span>
            <span className="keyboard-hint">
              Enter to send · Shift + Enter for a new line
            </span>
          </div>
        </footer>
      </main>

      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.txt,application/pdf,text/plain"
        onChange={handleFileChange}
        hidden
      />
    </div>
  );
}

export default App;