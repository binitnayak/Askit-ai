import io
import ipaddress
import json
import os
import socket
import sqlite3
import zipfile
from datetime import datetime
from html.parser import HTMLParser
from urllib.parse import urlparse
import xml.etree.ElementTree as ET

import requests
from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, Header, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from groq import Groq
from pydantic import BaseModel

from youtube_transcript_api import YouTubeTranscriptApi
from youtube_transcript_api._errors import (
    IpBlocked,
    RequestBlocked,
    NoTranscriptFound,
    TranscriptsDisabled,
    VideoUnavailable,
)
from youtube_transcript_api.proxies import (
    GenericProxyConfig,
    WebshareProxyConfig,
)

from pypdf import PdfReader

from core.lightweight_retriever import LightweightVectorStore
from core.rag_engine import (
    build_rag_chain,
    ask_question_stream,
)


# =========================================================
# ENV
# =========================================================

load_dotenv()


# =========================================================
# FASTAPI
# =========================================================

app = FastAPI(title="AskIt API")


app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "https://askit-frontend.vercel.app",
        "https://askit-frontend-git-main-binitnayaks-projects.vercel.app",
    ],
    allow_origin_regex=r"https://askit-frontend.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# =========================================================
# DATABASE
# =========================================================

DB_NAME = "askit.db"


def get_db():
    conn = sqlite3.connect(DB_NAME, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    return conn


def init_db():
    conn = get_db()
    cursor = conn.cursor()

    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS conversations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            source_type TEXT,
            source_name TEXT,
            source_id TEXT,
            source_text TEXT,
            client_id TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """
    )

    cursor.execute("PRAGMA table_info(conversations)")
    existing_columns = {row[1] for row in cursor.fetchall()}
    if "client_id" not in existing_columns:
        cursor.execute("ALTER TABLE conversations ADD COLUMN client_id TEXT")

    cursor.execute(
        """
        CREATE TABLE IF NOT EXISTS messages (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            conversation_id INTEGER NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            created_at TEXT NOT NULL,

            FOREIGN KEY (conversation_id)
            REFERENCES conversations(id)
            ON DELETE CASCADE
        )
        """
    )

    conn.commit()
    conn.close()


init_db()


# =========================================================
# GLOBAL VECTOR STORE
# =========================================================

vector_store = None
active_conversation_id = None


# =========================================================
# MODELS
# =========================================================

class YouTubeRequest(BaseModel):
    video_id: str
    conversation_id: int | None = None


class WebRequest(BaseModel):
    url: str
    conversation_id: int | None = None


class TextRequest(BaseModel):
    text: str
    title: str | None = None
    conversation_id: int | None = None


class ChatRequest(BaseModel):
    question: str
    conversation_id: int


class ConversationRequest(BaseModel):
    title: str = "New Chat"


# =========================================================
# LIGHTWEIGHT RETRIEVAL
# =========================================================

def create_vector_store(text: str):
    global vector_store

    if not text or not text.strip():
        raise Exception("Document text is empty.")

    vector_store = LightweightVectorStore.from_text(text)
    chunks_count = len(vector_store)

    if not chunks_count:
        raise Exception("Could not create text chunks.")

    return chunks_count


# =========================================================
# CONVERSATION HELPERS
# =========================================================

def create_conversation(
    title="New Chat",
    source_type=None,
    source_name=None,
    source_id=None,
    source_text=None,
    client_id=None,
):
    now = datetime.now().isoformat()

    conn = get_db()
    cursor = conn.cursor()

    cursor.execute(
        """
        INSERT INTO conversations
        (
            title,
            source_type,
            source_name,
            source_id,
            source_text,
            client_id,
            created_at,
            updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            title,
            source_type,
            source_name,
            source_id,
            source_text,
            client_id,
            now,
            now,
        ),
    )

    conversation_id = cursor.lastrowid

    conn.commit()
    conn.close()

    return conversation_id


def client_can_access(conversation, client_id: str | None) -> bool:
    """Allow access if client_id matches or legacy conversation has no owner."""
    if not conversation:
        return False
    owner = conversation.get("client_id")
    if not owner or not client_id:
        return True
    return owner == client_id


def index_and_save_source(
    *,
    conversation_id: int | None,
    client_id: str | None,
    source_type: str,
    source_name: str,
    source_id: str | None,
    text: str,
    title: str | None = None,
) -> tuple[int, int]:
    """Validate/create conversation, build vector index, and persist source text."""
    global active_conversation_id

    existing = get_conversation(conversation_id) if conversation_id is not None else None
    if existing is None or not client_can_access(existing, client_id):
        conversation_id = create_conversation(
            title=(title or source_name)[:60],
            client_id=client_id,
        )

    chunks_count = create_vector_store(text)

    update_conversation_source(
        conversation_id=conversation_id,
        source_type=source_type,
        source_name=source_name,
        source_id=source_id,
        source_text=text,
    )
    update_title(conversation_id, (title or source_name)[:60])
    active_conversation_id = conversation_id
    return conversation_id, chunks_count


def update_conversation_source(
    conversation_id,
    source_type,
    source_name,
    source_id,
    source_text,
):
    now = datetime.now().isoformat()

    conn = get_db()
    cursor = conn.cursor()

    cursor.execute(
        """
        UPDATE conversations
        SET
            source_type = ?,
            source_name = ?,
            source_id = ?,
            source_text = ?,
            updated_at = ?
        WHERE id = ?
        """,
        (
            source_type,
            source_name,
            source_id,
            source_text,
            now,
            conversation_id,
        ),
    )

    conn.commit()
    conn.close()


def update_title(conversation_id, title):
    now = datetime.now().isoformat()

    conn = get_db()
    cursor = conn.cursor()

    cursor.execute(
        """
        UPDATE conversations
        SET title = ?, updated_at = ?
        WHERE id = ?
        """,
        (
            title,
            now,
            conversation_id,
        ),
    )

    conn.commit()
    conn.close()


@app.put("/conversations/{conversation_id}/rename")
def rename_conversation(
    conversation_id: int,
    data: dict,
    x_client_id: str | None = Header(default=None),
):
    title = data.get("title", "").strip()

    if not title:
        return {
            "success": False,
            "error": "Title cannot be empty."
        }

    conversation = get_conversation(conversation_id)
    if not client_can_access(conversation, x_client_id):
        return {
            "success": False,
            "error": "Conversation not found."
        }

    update_title(conversation_id, title)

    return {
        "success": True,
        "conversation_id": conversation_id,
        "title": title
    }


def save_message(
    conversation_id,
    role,
    content,
):
    now = datetime.now().isoformat()

    conn = get_db()
    cursor = conn.cursor()

    cursor.execute(
        """
        INSERT INTO messages
        (
            conversation_id,
            role,
            content,
            created_at
        )
        VALUES (?, ?, ?, ?)
        """,
        (
            conversation_id,
            role,
            content,
            now,
        ),
    )

    cursor.execute(
        """
        UPDATE conversations
        SET updated_at = ?
        WHERE id = ?
        """,
        (
            now,
            conversation_id,
        ),
    )

    conn.commit()
    conn.close()


def get_messages(conversation_id):
    conn = get_db()
    cursor = conn.cursor()

    cursor.execute(
        """
        SELECT
            id,
            role,
            content,
            created_at
        FROM messages
        WHERE conversation_id = ?
        ORDER BY id ASC
        """,
        (conversation_id,),
    )

    rows = cursor.fetchall()

    conn.close()

    return [dict(row) for row in rows]


def get_conversation(conversation_id):
    conn = get_db()
    cursor = conn.cursor()

    cursor.execute(
        """
        SELECT *
        FROM conversations
        WHERE id = ?
        """,
        (conversation_id,),
    )

    row = cursor.fetchone()

    conn.close()

    if row:
        return dict(row)

    return None


# =========================================================
# HOME / HEALTH
# =========================================================

@app.get("/")
def home():
    return {
        "message": "AskIt Backend is running!"
    }


@app.get("/health")
def health():
    return {
        "status": "ok"
    }


# =========================================================
# CREATE NEW CONVERSATION
# =========================================================

@app.post("/conversations")
def new_conversation(
    request: ConversationRequest,
    x_client_id: str | None = Header(default=None),
):
    conversation_id = create_conversation(
        title=request.title or "New Chat",
        client_id=(x_client_id or "").strip() or None,
    )

    return {
        "success": True,
        "conversation_id": conversation_id,
        "title": request.title or "New Chat",
    }


# =========================================================
# GET ALL CONVERSATIONS
# =========================================================

@app.get("/conversations")
def get_all_conversations(x_client_id: str | None = Header(default=None)):
    conn = get_db()
    cursor = conn.cursor()

    client_id = (x_client_id or "").strip()
    if client_id:
        cursor.execute(
            """
            SELECT
                id,
                title,
                source_type,
                source_name,
                source_id,
                created_at,
                updated_at
            FROM conversations
            WHERE client_id = ?
            ORDER BY updated_at DESC
            """,
            (client_id,),
        )
    else:
        cursor.execute(
            """
            SELECT
                id,
                title,
                source_type,
                source_name,
                source_id,
                created_at,
                updated_at
            FROM conversations
            ORDER BY updated_at DESC
            """
        )

    rows = cursor.fetchall()

    conn.close()

    return {
        "success": True,
        "conversations": [
            dict(row)
            for row in rows
        ],
    }


# =========================================================
# GET ONE CONVERSATION
# =========================================================

@app.get("/conversations/{conversation_id}")
def get_one_conversation(
    conversation_id: int,
    x_client_id: str | None = Header(default=None),
):
    global vector_store
    global active_conversation_id

    conversation = get_conversation(
        conversation_id
    )

    if not client_can_access(conversation, (x_client_id or "").strip() or None):
        return {
            "success": False,
            "error": "Conversation not found."
        }

    # Restore source into vector store
    if conversation["source_text"]:
        create_vector_store(
            conversation["source_text"]
        )

    active_conversation_id = conversation_id

    messages = get_messages(
        conversation_id
    )

    return {
        "success": True,
        "conversation": conversation,
        "messages": messages,
    }


# =========================================================
# DELETE CONVERSATION
# =========================================================

@app.delete("/conversations/{conversation_id}")
def delete_conversation(
    conversation_id: int,
    x_client_id: str | None = Header(default=None),
):
    global vector_store
    global active_conversation_id

    conversation = get_conversation(conversation_id)
    if conversation and not client_can_access(
        conversation, (x_client_id or "").strip() or None
    ):
        return {
            "success": False,
            "error": "Conversation not found."
        }

    conn = get_db()
    cursor = conn.cursor()

    cursor.execute(
        """
        DELETE FROM messages
        WHERE conversation_id = ?
        """,
        (conversation_id,),
    )

    cursor.execute(
        """
        DELETE FROM conversations
        WHERE id = ?
        """,
        (conversation_id,),
    )

    conn.commit()
    conn.close()

    if active_conversation_id == conversation_id:
        vector_store = None
        active_conversation_id = None

    return {
        "success": True,
        "message": "Conversation deleted."
    }


# =========================================================
# YOUTUBE
# =========================================================

def create_youtube_api() -> tuple[YouTubeTranscriptApi, bool]:
    """Build YouTubeTranscriptApi with optional Webshare or generic proxy."""

    proxy_username = (
        os.getenv("YOUTUBE_PROXY_USERNAME")
        or os.getenv("WEBSHARE_PROXY_USERNAME")
    )
    proxy_password = (
        os.getenv("YOUTUBE_PROXY_PASSWORD")
        or os.getenv("WEBSHARE_PROXY_PASSWORD")
    )

    if proxy_username and proxy_password:
        print("YouTube proxy enabled (Webshare).", flush=True)
        return (
            YouTubeTranscriptApi(
                proxy_config=WebshareProxyConfig(
                    proxy_username=proxy_username.strip(),
                    proxy_password=proxy_password.strip(),
                )
            ),
            True,
        )

    proxy_url = os.getenv("YOUTUBE_PROXY_URL")
    if proxy_url:
        proxy_url = proxy_url.strip()
        print("YouTube proxy enabled (Generic).", flush=True)
        return (
            YouTubeTranscriptApi(
                proxy_config=GenericProxyConfig(
                    http_url=proxy_url,
                    https_url=proxy_url,
                )
            ),
            True,
        )

    print("YouTube proxy not configured.", flush=True)
    return YouTubeTranscriptApi(), False


GEMINI_VIDEO_MODELS = (
    "gemini-3.5-flash-lite",
    "gemini-2.5-flash",
)


def fetch_youtube_transcript_via_gemini(video_id: str) -> str | None:
    """Use Gemini's native YouTube URL understanding when direct transcript scraping is blocked."""

    api_key = (
        os.getenv("GEMINI_API_KEY")
        or os.getenv("GOOGLE_API_KEY")
        or ""
    ).strip()
    if not api_key:
        return None

    youtube_url = f"https://www.youtube.com/watch?v={video_id}"
    payload = {
        "contents": [
            {
                "parts": [
                    {
                        "file_data": {
                            "mime_type": "video/mp4",
                            "file_uri": youtube_url,
                        }
                    },
                    {
                        "text": (
                            "Provide an accurate, detailed transcript and key spoken/visual "
                            "content breakdown of this YouTube video in its original spoken language "
                            "(use Roman script if Hinglish, or English if English), with timestamps. "
                            "Include only what is actually spoken or shown in the video."
                        )
                    },
                ]
            }
        ]
    }

    for model in GEMINI_VIDEO_MODELS:
        try:
            print(f"Fetching YouTube content via Gemini ({model})...", flush=True)
            response = requests.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                headers={
                    "x-goog-api-key": api_key,
                    "Content-Type": "application/json",
                },
                json=payload,
                timeout=90,
            )

            if response.status_code in (404, 429, 500, 503):
                print(
                    f"Gemini YouTube fallback ({model}) HTTP {response.status_code}: {response.text[:250]}",
                    flush=True,
                )
                continue

            if response.status_code != 200:
                print(
                    f"Gemini YouTube fallback ({model}) failed HTTP {response.status_code}: {response.text[:250]}",
                    flush=True,
                )
                return None

            data = response.json()
            candidates = data.get("candidates") or []
            if not candidates:
                continue

            parts = candidates[0].get("content", {}).get("parts") or []
            text_parts = [
                part.get("text", "").strip()
                for part in parts
                if isinstance(part, dict) and part.get("text")
            ]
            combined = "\n".join(part for part in text_parts if part)
            if combined.strip():
                print(f"YouTube content fetched via Gemini ({model}).", flush=True)
                return combined.strip()

        except Exception as exc:
            print(f"Gemini YouTube fallback ({model}) error: {exc}", flush=True)

    return None


@app.post("/youtube")
def get_youtube_transcript(
    request: YouTubeRequest,
    x_client_id: str | None = Header(default=None),
):
    try:

        video_id = request.video_id.strip()
        if not video_id:
            return {
                "success": False,
                "error": "YouTube video ID is empty."
            }

        client_id = (x_client_id or "").strip() or None
        api, proxy_enabled = create_youtube_api()
        text = ""
        fallback_reason = None

        try:

            transcript_list = api.list(video_id)

            try:
                transcript = transcript_list.find_transcript(["hi", "en"])
                fetched = transcript.fetch()
            except Exception:
                fetched = None
                for transcript in transcript_list:
                    try:
                        fetched = transcript.fetch()
                        if fetched:
                            break
                    except Exception:
                        continue

                if not fetched:
                    raise NoTranscriptFound(video_id, ["hi", "en"], transcript_list)

            transcript_parts = []
            for item in fetched:
                if hasattr(item, "text"):
                    transcript_parts.append(item.text)
                elif isinstance(item, dict):
                    text_value = item.get("text")
                    if text_value:
                        transcript_parts.append(str(text_value))
                elif isinstance(item, (tuple, list)) and len(item) > 0:
                    transcript_parts.append(str(item[0]))

            text = " ".join(transcript_parts).strip()

        except VideoUnavailable:
            return {
                "success": False,
                "error": "This YouTube video is unavailable or private."
            }

        except IpBlocked:
            fallback_reason = (
                "YouTube blocked this request from Render's IP. "
                + (
                    "Check your proxy credentials or set GEMINI_API_KEY in Render Environment Variables."
                    if proxy_enabled
                    else "Set GEMINI_API_KEY (or YOUTUBE_PROXY_USERNAME & YOUTUBE_PROXY_PASSWORD) in Render Environment Variables."
                )
            )

        except RequestBlocked:
            fallback_reason = (
                "YouTube blocked the transcript request. "
                + (
                    "Check your proxy configuration or set GEMINI_API_KEY in Render Environment Variables."
                    if proxy_enabled
                    else "Set GEMINI_API_KEY (or YOUTUBE_PROXY_USERNAME & YOUTUBE_PROXY_PASSWORD) in Render Environment Variables."
                )
            )

        except (TranscriptsDisabled, NoTranscriptFound):
            fallback_reason = "No captions/transcript found on YouTube for this video."

        if not text:
            gemini_text = fetch_youtube_transcript_via_gemini(video_id)
            if gemini_text:
                text = gemini_text
            elif fallback_reason:
                return {
                    "success": False,
                    "error": fallback_reason,
                }
            else:
                raise Exception("Transcript is empty.")

        conversation_id, chunks_count = index_and_save_source(
            conversation_id=request.conversation_id,
            client_id=client_id,
            source_type="youtube",
            source_name=f"YouTube: {video_id}",
            source_id=video_id,
            text=text,
        )

        return {
            "success": True,
            "conversation_id": conversation_id,
            "video_id": request.video_id,
            "source_type": "youtube",
            "source_name": f"YouTube: {video_id}",
            "source_id": video_id,
            "chunks": chunks_count,
            "message": (
                "YouTube transcript loaded "
                "and indexed successfully."
            ),
        }

    except Exception as e:

        print(
            "YouTube Error:",
            str(e)
        )

        return {
            "success": False,
            "error": str(e)
        }


# =========================================================
# WEBSITE / ARTICLE URL
# =========================================================

MAX_WEB_BYTES = 5 * 1024 * 1024
MAX_AUDIO_BYTES = 25 * 1024 * 1024
AUDIO_EXTENSIONS = (".mp3", ".wav", ".m4a", ".ogg", ".webm")


def validate_public_url(raw_url: str) -> str:
    """Validate URL scheme and reject private/loopback/link-local addresses."""
    parsed = urlparse((raw_url or "").strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise ValueError("Please enter a valid http/https website URL.")

    hostname = parsed.hostname.lower()
    if hostname in ("localhost", "127.0.0.1", "::1"):
        raise ValueError("Localhost URLs are not allowed.")

    try:
        addr_info = socket.getaddrinfo(hostname, None)
    except socket.gaierror as exc:
        raise ValueError(f"Could not resolve hostname: {hostname}") from exc

    for _, _, _, _, sockaddr in addr_info:
        ip_obj = ipaddress.ip_address(sockaddr[0])
        if (
            ip_obj.is_private
            or ip_obj.is_loopback
            or ip_obj.is_link_local
            or ip_obj.is_reserved
            or ip_obj.is_multicast
        ):
            raise ValueError("Private or internal network URLs are not allowed.")

    return parsed.geturl()


class ReadableHTMLParser(HTMLParser):
    """Lightweight stdlib HTML text extractor that skips scripts/styles/nav."""

    SKIP_TAGS = {"script", "style", "noscript", "svg", "iframe", "nav", "footer"}
    BLOCK_TAGS = {"p", "div", "section", "article", "li", "h1", "h2", "h3", "h4", "br", "tr"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self._skip_depth = 0
        self._in_title = False
        self.title_parts: list[str] = []
        self.text_parts: list[str] = []

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if tag in self.SKIP_TAGS:
            self._skip_depth += 1
        elif tag == "title" and self._skip_depth == 0:
            self._in_title = True
        elif tag in self.BLOCK_TAGS and self._skip_depth == 0:
            self.text_parts.append("\n")

    def handle_endtag(self, tag):
        tag = tag.lower()
        if tag in self.SKIP_TAGS and self._skip_depth > 0:
            self._skip_depth -= 1
        elif tag == "title":
            self._in_title = False
        elif tag in self.BLOCK_TAGS and self._skip_depth == 0:
            self.text_parts.append("\n")

    def handle_data(self, data):
        if self._skip_depth > 0:
            return
        if self._in_title:
            self.title_parts.append(data)
        else:
            self.text_parts.append(data)


def fetch_web_article_text(url: str) -> tuple[str, str]:
    """Download an HTML page and extract title + readable text using stdlib HTMLParser."""
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (compatible; AskItBot/1.0; +https://askit-frontend.vercel.app)"
        )
    }
    response = requests.get(url, headers=headers, timeout=20, stream=True)
    response.raise_for_status()

    chunks = []
    downloaded = 0
    for chunk in response.iter_content(chunk_size=65536):
        if not chunk:
            continue
        downloaded += len(chunk)
        if downloaded > MAX_WEB_BYTES:
            break
        chunks.append(chunk)

    html = b"".join(chunks).decode(response.encoding or "utf-8", errors="replace")
    parser = ReadableHTMLParser()
    parser.feed(html)
    parser.close()

    page_title = " ".join("".join(parser.title_parts).split())
    raw_text = "".join(parser.text_parts)
    lines = [" ".join(line.split()) for line in raw_text.splitlines()]
    clean_text = "\n".join(line for line in lines if line)
    return page_title or urlparse(url).netloc, clean_text


@app.post("/web")
def load_website(
    request: WebRequest,
    x_client_id: str | None = Header(default=None),
):
    try:
        safe_url = validate_public_url(request.url)
        client_id = (x_client_id or "").strip() or None

        page_title, text = fetch_web_article_text(safe_url)
        if not text.strip():
            return {
                "success": False,
                "error": "No readable text found on this webpage.",
            }

        conversation_id, chunks_count = index_and_save_source(
            conversation_id=request.conversation_id,
            client_id=client_id,
            source_type="web",
            source_name=page_title[:80],
            source_id=safe_url,
            text=text,
            title=page_title[:60],
        )

        return {
            "success": True,
            "conversation_id": conversation_id,
            "source_name": page_title[:80],
            "source_type": "web",
            "source_id": safe_url,
            "chunks": chunks_count,
            "message": "Website loaded and indexed successfully.",
        }

    except Exception as e:
        print("Web Error:", str(e))
        return {
            "success": False,
            "error": str(e),
        }


# =========================================================
# DOCUMENT & AUDIO UPLOAD (PDF / TXT / DOCX / AUDIO)
# =========================================================

def extract_docx_text(file_bytes: bytes) -> str:
    """Extract text from a .docx file using python-docx with XML fallback."""
    try:
        from docx import Document

        doc = Document(io.BytesIO(file_bytes))
        parts = [p.text.strip() for p in doc.paragraphs if p.text and p.text.strip()]
        for table in doc.tables:
            for row in table.rows:
                row_text = " | ".join(
                    cell.text.strip() for cell in row.cells if cell.text and cell.text.strip()
                )
                if row_text:
                    parts.append(row_text)
        return "\n".join(parts)
    except ImportError:
        with zipfile.ZipFile(io.BytesIO(file_bytes)) as archive:
            xml_bytes = archive.read("word/document.xml")
        root = ET.fromstring(xml_bytes)
        texts = [node.text for node in root.iter() if node.tag.endswith("}t") and node.text]
        return " ".join(texts)


def transcribe_audio_bytes(filename: str, file_bytes: bytes) -> str:
    """Transcribe audio bytes via Groq Whisper."""
    if len(file_bytes) > MAX_AUDIO_BYTES:
        raise Exception("Audio file exceeds the 25 MB upload limit.")

    api_key = (os.getenv("GROQ_API_KEY") or "").strip()
    if not api_key:
        raise Exception("GROQ_API_KEY is missing. Please configure GROQ_API_KEY on Render.")

    whisper_model = os.getenv("WHISPER_MODEL", "whisper-large-v3-turbo").strip()
    client = Groq(api_key=api_key)
    transcription = client.audio.transcriptions.create(
        file=(filename, file_bytes),
        model=whisper_model,
    )
    transcript_text = getattr(transcription, "text", None) or (
        transcription.get("text") if isinstance(transcription, dict) else ""
    )
    return (transcript_text or "").strip()


@app.post("/document")
async def upload_document(
    file: UploadFile = File(...),
    conversation_id: int | None = Form(None),
    x_client_id: str | None = Header(default=None),
):
    try:
        if not file.filename:
            return {
                "success": False,
                "error": "No file selected."
            }

        filename = file.filename.lower()
        is_pdf = filename.endswith(".pdf")
        is_txt = filename.endswith(".txt")
        is_docx = filename.endswith(".docx")
        is_audio = filename.endswith(AUDIO_EXTENSIONS)

        if not (is_pdf or is_txt or is_docx or is_audio):
            return {
                "success": False,
                "error": (
                    "Supported formats: PDF, TXT, DOCX, MP3, WAV, M4A, OGG, WEBM."
                ),
            }

        file_bytes = await file.read()
        if not file_bytes:
            return {
                "success": False,
                "error": "Uploaded file is empty."
            }

        if is_txt:
            try:
                text = file_bytes.decode("utf-8")
            except UnicodeDecodeError:
                text = file_bytes.decode("latin-1")
            source_type = "txt"
        elif is_docx:
            try:
                text = extract_docx_text(file_bytes)
            except Exception as e:
                raise Exception(f"Could not read DOCX: {str(e)}")
            source_type = "docx"
        elif is_audio:
            text = transcribe_audio_bytes(file.filename, file_bytes)
            source_type = "audio"
        else:
            try:
                reader = PdfReader(io.BytesIO(file_bytes))
                pages = [
                    page_text
                    for page in reader.pages
                    if (page_text := page.extract_text())
                ]
                text = "\n\n".join(pages)
            except Exception as e:
                raise Exception(f"Could not read PDF: {str(e)}")
            source_type = "pdf"

        if not text.strip():
            return {
                "success": False,
                "error": "No readable text or speech found inside this file.",
            }

        client_id = (x_client_id or "").strip() or None
        conversation_id, chunks_count = index_and_save_source(
            conversation_id=conversation_id,
            client_id=client_id,
            source_type=source_type,
            source_name=file.filename,
            source_id=None,
            text=text,
        )

        return {
            "success": True,
            "conversation_id": conversation_id,
            "filename": file.filename,
            "source_name": file.filename,
            "source_type": source_type,
            "chunks": chunks_count,
            "message": "File loaded and indexed successfully.",
        }

    except Exception as e:
        print("Document Error:", str(e))
        return {
            "success": False,
            "error": str(e)
        }


# =========================================================
# MICROPHONE VOICE TRANSCRIPTION
# =========================================================

@app.post("/transcribe")
async def transcribe_voice(file: UploadFile = File(...)):
    try:
        file_bytes = await file.read()
        if not file_bytes:
            return {"success": False, "error": "Recorded audio is empty."}
        text = transcribe_audio_bytes(file.filename or "voice.webm", file_bytes)
        if not text:
            return {"success": False, "error": "Could not detect speech in audio."}
        return {"success": True, "text": text}
    except Exception as e:
        print("Transcribe Error:", str(e))
        return {"success": False, "error": str(e)}


# =========================================================
# PASTED TRANSCRIPT / TEXT
# =========================================================

@app.post("/text")
def upload_pasted_text(
    request: TextRequest,
    x_client_id: str | None = Header(default=None),
):
    try:
        text = (request.text or "").strip()

        if not text:
            return {
                "success": False,
                "error": "Please paste some text or a transcript."
            }

        source_name = (request.title or "").strip() or "Pasted transcript"
        client_id = (x_client_id or "").strip() or None
        conversation_id, chunks_count = index_and_save_source(
            conversation_id=request.conversation_id,
            client_id=client_id,
            source_type="text",
            source_name=source_name,
            source_id=None,
            text=text,
        )

        return {
            "success": True,
            "conversation_id": conversation_id,
            "source_name": source_name,
            "source_type": "text",
            "chunks": chunks_count,
            "message": "Text loaded and indexed successfully.",
        }

    except Exception as e:
        print("Text Error:", str(e))
        return {
            "success": False,
            "error": str(e)
        }


# =========================================================
# CHAT (STANDARD + STREAMING)
# =========================================================

def prepare_chat_context(request: ChatRequest, client_id: str | None):
    """Validate conversation, restore retriever if needed, and build RAG state."""
    global active_conversation_id

    conversation = get_conversation(request.conversation_id)
    if not client_can_access(conversation, client_id):
        return None, "Conversation not found."

    if vector_store is None or active_conversation_id != request.conversation_id:
        if conversation["source_text"]:
            create_vector_store(conversation["source_text"])
            active_conversation_id = request.conversation_id
        else:
            return None, "Please load a YouTube video, website, or document first."

    question = request.question.strip()
    if not question:
        return None, "Question cannot be empty."

    old_messages = get_messages(request.conversation_id)
    chat_history = [
        {"role": message["role"], "content": message["content"]}
        for message in old_messages
    ]
    rag_package = build_rag_chain(vector_store)
    return (question, old_messages, chat_history, rag_package), None


def finalize_chat_messages(
    conversation_id: int,
    question: str,
    answer: str,
    old_messages: list,
):
    save_message(conversation_id, "user", question)
    save_message(conversation_id, "assistant", answer)

    if len(old_messages) == 0:
        title = question[:45]
        if len(question) > 45:
            title += "..."
        update_title(conversation_id, title)


@app.post("/chat")
def chat(
    request: ChatRequest,
    x_client_id: str | None = Header(default=None),
):
    try:
        client_id = (x_client_id or "").strip() or None
        prepared, error = prepare_chat_context(request, client_id)
        if error:
            return {"success": False, "error": error}

        question, old_messages, chat_history, rag_package = prepared
        response_generator = ask_question_stream(
            rag_package,
            question,
            chat_history=chat_history,
        )
        answer = "".join(response_generator).strip()
        finalize_chat_messages(request.conversation_id, question, answer, old_messages)

        return {
            "success": True,
            "answer": answer,
            "conversation_id": request.conversation_id,
        }

    except Exception as e:
        print("Chat Error:", str(e))
        return {
            "success": False,
            "error": str(e)
        }


@app.post("/chat/stream")
def chat_stream(
    request: ChatRequest,
    x_client_id: str | None = Header(default=None),
):
    client_id = (x_client_id or "").strip() or None
    prepared, error = prepare_chat_context(request, client_id)

    def event_stream():
        if error:
            yield json.dumps({"type": "error", "error": error}) + "\n"
            return

        question, old_messages, chat_history, rag_package = prepared
        chunks = []
        try:
            for token in ask_question_stream(
                rag_package,
                question,
                chat_history=chat_history,
            ):
                if token:
                    chunks.append(token)
                    yield json.dumps({"type": "token", "content": token}) + "\n"

            answer = "".join(chunks).strip() or "I couldn't generate an answer."
            finalize_chat_messages(
                request.conversation_id, question, answer, old_messages
            )
            yield json.dumps({
                "type": "done",
                "answer": answer,
                "conversation_id": request.conversation_id,
            }) + "\n"
        except Exception as exc:
            print("Chat Stream Error:", str(exc))
            yield json.dumps({"type": "error", "error": str(exc)}) + "\n"

    return StreamingResponse(event_stream(), media_type="application/x-ndjson")
