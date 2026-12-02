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

const getClientId = () => {
  try {
    const existing = window.localStorage.getItem("askit_client_id");
    if (existing) return existing;
    const created =
      window.crypto?.randomUUID?.() ||
      `askit-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem("askit_client_id", created);
    return created;
  } catch {
    return "askit-default";
  }
};

const apiFetch = (path, options = {}) => {
  const headers = new Headers(options.headers || {});
  headers.set("X-Client-Id", getClientId());
  return fetch(`${API_URL}${path}`, {
    ...options,
    headers,
  });
};

const timestampToSeconds = (timestamp) => {
  const parts = timestamp.split(":").map((part) => Number(part));
  if (parts.some((n) => Number.isNaN(n))) return 0;
  if (parts.length === 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  if (parts.length === 2) {
    return parts[0] * 60 + parts[1];
  }
  return 0;
};

const linkifyYoutubeTimestamps = (markdown, sourceType, sourceId) => {
  if (!markdown || sourceType !== "youtube" || !sourceId) return markdown;
  return markdown.replace(
    /(?<!\[)\b(\d{1,2}:\d{2}(?::\d{2})?)\b(?!\]\()/g,
    (match) => {
      const seconds = timestampToSeconds(match);
      return `[${match}](https://www.youtube.com/watch?v=${encodeURIComponent(sourceId)}&t=${seconds}s)`;
    }
  );
};

const AUDIO_EXTENSIONS = [".mp3", ".wav", ".m4a", ".ogg", ".webm"];

function App() {
  const [urlMode, setUrlMode] = useState("youtube");
  const [youtubeUrl, setYoutubeUrl] = useState("");
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([]);
  const [conversationId, setConversationId] = useState(null);
  const [conversations, setConversations] = useState([]);

  const [sourceLoaded, setSourceLoaded] = useState(false);
  const [sourceName, setSourceName] = useState("");
  const [sourceType, setSourceType] = useState("");
  const [sourceId, setSourceId] = useState("");

  const [loadingYoutube, setLoadingYoutube] = useState(false);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [loadingText, setLoadingText] = useState(false);
  const [loadingChat, setLoadingChat] = useState(false);
  const [loadingConversations, setLoadingConversations] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [transcribingMic, setTranscribingMic] = useState(false);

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
  const urlInputRef = useRef(null);
  const recognitionRef = useRef(null);
  const mediaRecorderRef = useRef(null);

  const loadConversations = useCallback(async () => {
    try {
      setLoadingConversations(true);

      const response = await apiFetch("/conversations");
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

    apiFetch("/conversations")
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
      const response = await apiFetch("/conversations", {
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
    setSourceType("");
    setSourceId("");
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
      const response = await apiFetch("/conversations", {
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
      setSourceType("");
      setSourceId("");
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
      const response = await apiFetch(`/conversations/${id}`);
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
      const currentSourceId = conversation.source_id || "";

      setSourceName(currentSourceName);
      setSourceType(currentSourceType);
      setSourceId(currentSourceId);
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
      const response = await apiFetch(
        `/conversations/${id}/rename`,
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
      const response = await apiFetch(`/conversations/${id}`, {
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

  const loadYoutube = async (urlValue) => {
    const videoId = extractYoutubeId(urlValue);

    if (!videoId) {
      alert("Please enter a valid YouTube URL.");
      return;
    }

    const activeConvId = await ensureConversationId();

    try {
      setLoadingYoutube(true);
      setYoutubeNotice("");

      const response = await apiFetch("/youtube", {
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
      setSourceType("youtube");
      setSourceId(videoId);
      setSourceName(data.source_name || `YouTube video · ${videoId}`);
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

  const loadWebsite = async (urlValue) => {
    const activeConvId = await ensureConversationId();

    try {
      setLoadingYoutube(true);
      setYoutubeNotice("");

      const response = await apiFetch("/web", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: urlValue,
          conversation_id: activeConvId,
        }),
      });

      const data = await parseResponseData(response);

      if (!response.ok || data.success === false) {
        if (response.status === 404) {
          alert(
            "Website reader endpoint (/web) is not live on Render yet. Please deploy the latest commit in your Render Dashboard."
          );
          return;
        }
        alert(getErrorMessage(data, "Unable to load website content."));
        return;
      }

      const loadedName = data.source_name || urlValue;
      setConversationId(data.conversation_id ?? activeConvId);
      setSourceLoaded(true);
      setSourceType("web");
      setSourceId(data.source_id || urlValue);
      setSourceName(loadedName);
      setMessages([
        {
          role: "assistant",
          content: `**${loadedName}** is ready. Ask me anything about this webpage.`,
        },
      ]);

      setYoutubeUrl("");
      setShowPasteText(false);
      setYoutubeNotice("");
      closeMobileSidebar();
      await loadConversations();
    } catch (error) {
      console.error("Website error:", error);
      alert("Cannot connect to AskIt backend. Make sure FastAPI is running.");
    } finally {
      setLoadingYoutube(false);
    }
  };

  const handleUrlSubmit = async () => {
    const urlValue = youtubeUrl.trim();
    if (!urlValue) {
      alert(
        urlMode === "youtube"
          ? "Please paste a YouTube URL."
          : "Please paste a website URL."
      );
      return;
    }

    if (extractYoutubeId(urlValue)) {
      await loadYoutube(urlValue);
      return;
    }

    if (urlMode === "youtube") {
      alert("Please enter a valid YouTube URL, or switch to Website Link.");
      return;
    }

    await loadWebsite(urlValue);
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

      const response = await apiFetch("/text", {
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
      setSourceType("text");
      setSourceId("");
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

    const lowerName = file.name.toLowerCase();
    const isPdf = file.type === "application/pdf" || lowerName.endsWith(".pdf");
    const isTxt = file.type === "text/plain" || lowerName.endsWith(".txt");
    const isDocx = lowerName.endsWith(".docx");
    const isAudio =
      file.type.startsWith("audio/") ||
      AUDIO_EXTENSIONS.some((ext) => lowerName.endsWith(ext));

    if (!isPdf && !isTxt && !isDocx && !isAudio) {
      alert("Supported formats: PDF, TXT, DOCX, MP3, WAV, M4A, OGG, WEBM.");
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

      const response = await apiFetch("/document", {
        method: "POST",
        body: formData,
      });

      const data = await parseResponseData(response);

      if (!response.ok || data.success === false) {
        alert(getErrorMessage(data, "Unable to process this file."));
        return;
      }

      setConversationId(data.conversation_id ?? activeConvId);
      setSourceLoaded(true);
      setSourceType(data.source_type || (isAudio ? "audio" : "pdf"));
      setSourceId("");
      setSourceName(file.name);
      setMessages([
        {
          role: "assistant",
          content: `**${file.name}** is ready. You can now ask questions about this ${isAudio ? "audio recording" : "document"}.`,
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

  const askQuestion = async (overrideQuestion) => {
    const userQuestion = (
      typeof overrideQuestion === "string" ? overrideQuestion : question
    ).trim();

    if (!userQuestion || loadingChat) return;

    if (!sourceLoaded) {
      alert("Please load a YouTube video, website, or document first.");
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
    if (typeof overrideQuestion !== "string") {
      setQuestion("");
      if (textareaRef.current) {
        textareaRef.current.style.height = "auto";
      }
    }

    let addedStreamPlaceholder = false;
    try {
      setLoadingChat(true);

      const response = await apiFetch("/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: userQuestion,
          conversation_id: activeConvId,
        }),
      });

      if (response.status === 404 || !response.body) {
        const fallbackResponse = await apiFetch("/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            question: userQuestion,
            conversation_id: activeConvId,
          }),
        });
        const fallbackData = await parseResponseData(fallbackResponse);
        if (!fallbackResponse.ok || fallbackData.success === false) {
          setMessages((previous) => [
            ...previous,
            {
              role: "assistant",
              content: getErrorMessage(
                fallbackData,
                "I couldn't process that request."
              ),
              error: true,
            },
          ]);
          return;
        }
        setMessages((previous) => [
          ...previous,
          {
            role: "assistant",
            content:
              fallbackData.answer || "I couldn't generate an answer.",
          },
        ]);
        await loadConversations();
        return;
      }

      if (!response.ok) {
        const data = await parseResponseData(response);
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

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let streamedText = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;

          let event;
          try {
            event = JSON.parse(trimmed);
          } catch {
            continue;
          }

          if (event.type === "token" && event.content) {
            streamedText += event.content;
            if (!addedStreamPlaceholder) {
              addedStreamPlaceholder = true;
              setMessages((previous) => [
                ...previous,
                { role: "assistant", content: streamedText },
              ]);
            } else {
              setMessages((previous) => {
                const updated = [...previous];
                updated[updated.length - 1] = {
                  ...updated[updated.length - 1],
                  content: streamedText,
                };
                return updated;
              });
            }
          } else if (event.type === "done") {
            const finalAnswer = event.answer || streamedText || "I couldn't generate an answer.";
            if (!addedStreamPlaceholder) {
              addedStreamPlaceholder = true;
              setMessages((previous) => [
                ...previous,
                { role: "assistant", content: finalAnswer },
              ]);
            } else {
              setMessages((previous) => {
                const updated = [...previous];
                updated[updated.length - 1] = {
                  ...updated[updated.length - 1],
                  content: finalAnswer,
                };
                return updated;
              });
            }
          } else if (event.type === "error") {
            setMessages((previous) => {
              const errorMsg = {
                role: "assistant",
                content: event.error || "I couldn't process that request.",
                error: true,
              };
              if (addedStreamPlaceholder) {
                const updated = [...previous];
                updated[updated.length - 1] = errorMsg;
                return updated;
              }
              return [...previous, errorMsg];
            });
            return;
          }
        }
      }

      await loadConversations();
    } catch (error) {
      console.error("Chat error:", error);

      setMessages((previous) => {
        const errorMsg = {
          role: "assistant",
          content: "I couldn't connect to the server. Please try again.",
          error: true,
        };
        if (addedStreamPlaceholder) {
          const updated = [...previous];
          updated[updated.length - 1] = errorMsg;
          return updated;
        }
        return [...previous, errorMsg];
      });
    } finally {
      setLoadingChat(false);
    }
  };

  const toggleMic = async () => {
    if (isRecording) {
      recognitionRef.current?.stop();
      if (
        mediaRecorderRef.current &&
        mediaRecorderRef.current.state !== "inactive"
      ) {
        mediaRecorderRef.current.stop();
      }
      setIsRecording(false);
      return;
    }

    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    if (SpeechRecognition) {
      const recognition = new SpeechRecognition();
      recognition.lang = "en-IN";
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;

      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setQuestion((prev) => (prev ? `${prev} ${transcript}` : transcript));
          requestAnimationFrame(() => {
            textareaRef.current?.focus();
            resizeTextarea();
          });
        }
      };

      recognition.onerror = () => {
        setIsRecording(false);
      };

      recognition.onend = () => {
        setIsRecording(false);
      };

      recognitionRef.current = recognition;
      setIsRecording(true);
      recognition.start();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      alert("Voice input is not supported in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      const chunks = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunks.push(event.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        const blob = new Blob(chunks, { type: "audio/webm" });
        if (!blob.size) return;

        try {
          setTranscribingMic(true);
          const formData = new FormData();
          formData.append("file", blob, "voice.webm");
          const response = await apiFetch("/transcribe", {
            method: "POST",
            body: formData,
          });
          const data = await parseResponseData(response);
          if (response.ok && data.success && data.text) {
            setQuestion((prev) => (prev ? `${prev} ${data.text}` : data.text));
            requestAnimationFrame(() => {
              textareaRef.current?.focus();
              resizeTextarea();
            });
          } else {
            alert(getErrorMessage(data, "Could not transcribe voice recording."));
          }
        } catch {
          alert("Could not connect to server for voice transcription.");
        } finally {
          setTranscribingMic(false);
        }
      };

      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      recorder.start();
    } catch {
      alert("Microphone permission was denied.");
      setIsRecording(false);
    }
  };

  const exportChatMarkdown = () => {
    if (!messages.length) return;
    const header = `# ${sourceName || "AskIt Conversation"}\n\n`;
    const body = messages
      .map(
        (msg) =>
          `### ${msg.role === "user" ? "You" : "AskIt"}\n\n${msg.content || ""}\n`
      )
      .join("\n---\n\n");
    const blob = new Blob([header + body], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${(sourceName || "askit-chat").replace(/[^a-z0-9-_]+/gi, "_")}.md`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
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

            {messages.length > 0 && (
              <button
                className="topbar-export"
                onClick={exportChatMarkdown}
                title="Export chat as Markdown"
              >
                <span>↓</span>
                <span>Export</span>
              </button>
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

                <div className="source-options source-options-grid">
                  <button
                    className={`source-option ${urlMode === "youtube" ? "source-option-active" : ""}`}
                    onClick={() => {
                      setUrlMode("youtube");
                      requestAnimationFrame(() => urlInputRef.current?.focus());
                    }}
                  >
                    <span className="source-option-icon youtube-icon">▶</span>
                    <span className="source-option-content">
                      <strong>YouTube video</strong>
                      <span>Ask questions about a video</span>
                    </span>
                    <span className="option-arrow">↗</span>
                  </button>

                  <button
                    className={`source-option ${urlMode === "web" ? "source-option-active" : ""}`}
                    onClick={() => {
                      setUrlMode("web");
                      requestAnimationFrame(() => urlInputRef.current?.focus());
                    }}
                  >
                    <span className="source-option-icon web-icon">🌐</span>
                    <span className="source-option-content">
                      <strong>Website / Article</strong>
                      <span>Read any webpage or docs</span>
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
                      <strong>Docs or Audio</strong>
                      <span>PDF, TXT, DOCX, MP3, WAV</span>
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

                <div className="url-mode-tabs">
                  <button
                    type="button"
                    className={urlMode === "youtube" ? "active" : ""}
                    onClick={() => setUrlMode("youtube")}
                  >
                    YouTube Link
                  </button>
                  <button
                    type="button"
                    className={urlMode === "web" ? "active" : ""}
                    onClick={() => setUrlMode("web")}
                  >
                    Website Link
                  </button>
                </div>

                <form
                  className="source-input"
                  onSubmit={(event) => {
                    event.preventDefault();
                    handleUrlSubmit();
                  }}
                >
                  <span className="url-icon">↗</span>
                  <input
                    ref={urlInputRef}
                    id="youtube-input"
                    type="url"
                    placeholder={
                      urlMode === "youtube"
                        ? "Paste a YouTube URL..."
                        : "Paste any article or documentation URL (https://...)..."
                    }
                    value={youtubeUrl}
                    onChange={(event) => setYoutubeUrl(event.target.value)}
                    aria-label={
                      urlMode === "youtube" ? "YouTube URL" : "Website URL"
                    }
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
                  {loadingPdf
                    ? "Processing file..."
                    : "Choose a PDF, TXT, DOCX, or Audio file"}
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
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            components={{
                              a: (props) => (
                                <a
                                  {...props}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                />
                              ),
                            }}
                          >
                            {linkifyYoutubeTimestamps(
                              message.content || "",
                              sourceType,
                              sourceId
                            )}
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

              {loadingChat &&
                messages[messages.length - 1]?.role !== "assistant" && (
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
          {sourceLoaded && (
            <div className="study-toolbar" role="group" aria-label="Study tools">
              <button
                type="button"
                disabled={loadingChat}
                onClick={() =>
                  askQuestion("Give a clear, structured summary of this content.")
                }
              >
                <span>✳</span> Summary
              </button>
              <button
                type="button"
                disabled={loadingChat}
                onClick={() =>
                  askQuestion("List the most important key points in bullets.")
                }
              >
                <span>≡</span> Key points
              </button>
              <button
                type="button"
                disabled={loadingChat}
                onClick={() =>
                  askQuestion(
                    "Create a 5-question multiple choice quiz based on this content, with the answer key at the end."
                  )
                }
              >
                <span>?</span> Quiz (5 MCQs)
              </button>
              <button
                type="button"
                disabled={loadingChat}
                onClick={() =>
                  askQuestion(
                    "Create 5 concise Q&A flashcards for studying this content."
                  )
                }
              >
                <span>▤</span> Flashcards
              </button>
            </div>
          )}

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
              type="button"
              className={`mic-button ${isRecording ? "recording" : ""}`}
              onClick={toggleMic}
              disabled={!sourceLoaded || loadingChat || transcribingMic}
              aria-label={isRecording ? "Stop voice input" : "Voice input"}
              title={
                transcribingMic
                  ? "Transcribing voice..."
                  : isRecording
                    ? "Stop recording"
                    : "Speak your question"
              }
            >
              {transcribingMic ? "◌" : isRecording ? "■" : "🎤"}
            </button>

            <button
              className="send-button"
              onClick={() => askQuestion()}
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
        accept=".pdf,.txt,.docx,.mp3,.wav,.m4a,.ogg,.webm,application/pdf,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document,audio/*"
        onChange={handleFileChange}
        hidden
      />
    </div>
  );
}

export default App;