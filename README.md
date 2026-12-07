# AskIt — AI-Powered Video & Document Q&A 🚀

[![Live Demo](https://img.shields.io/badge/Live_Demo-Vercel-000000?style=for-the-badge&logo=vercel&logoColor=white)](https://askit-frontend.vercel.app/)
[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![React](https://img.shields.io/badge/Frontend-React-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)](https://react.dev/)
[![LangChain](https://img.shields.io/badge/RAG-LangChain-1C3C3C?style=for-the-badge)](https://www.langchain.com/)
[![Groq](https://img.shields.io/badge/LLM-Groq-F55036?style=for-the-badge)](https://groq.com/)

**AskIt** is a Retrieval-Augmented Generation (RAG) web application that enables users to interact with **YouTube videos and PDF documents using natural language**. Instead of manually scrubbing through lengthy videos or reading pages of documents to find specific details, users can submit a source and ask direct questions to receive grounded, context-aware answers.

🔗 **Live Application:** [https://askit-frontend.vercel.app/](https://askit-frontend.vercel.app/)

---

## 💡 Why I Built AskIt

While learning about **Large Language Models (LLMs), vector embeddings, and Retrieval-Augmented Generation (RAG)**, I wanted to move beyond isolated notebook tutorials and build a complete, full-stack AI product.

My objective was to understand how each component connects in a production-style pipeline:

```text
Content → Text Extraction → Chunking → Embeddings → FAISS Vector Search → Relevant Context → Groq LLM → Grounded Answer
```

---

## ✨ Key Features

- 🎥 **YouTube Video Q&A:** Automatically fetches video transcripts (with Gemini fallback) and turns timestamps into clickable links.
- 🌐 **Website & Article Reader:** Paste any public article or documentation URL to extract and chat with its content.
- 📄 **Docs, Audio & Pasted Text:** Supports PDF, TXT, DOCX, pasted transcripts, and audio files (MP3/WAV/M4A/OGG/WEBM) via Groq Whisper.
- ⚡ **Streaming AI Answers & Study Mode:** Token-by-token streaming Groq responses plus one-click Summaries, Key Points, 5-MCQ Quizzes, and Flashcards.
- 🎤 **Voice Input & Export:** Ask questions using the microphone button and export full conversations as Markdown.
- 🚀 **Full-Stack Deployment:** Decoupled FastAPI backend on Render and React frontend on Vercel.

---

## 🧠 Architecture & How It Works

AskIt implements an end-to-end Retrieval-Augmented Generation (RAG) workflow:

```text
  YouTube Video URL / PDF Document
                 │
                 ▼
  Text Extraction (YouTube Transcript API / PyPDF)
                 │
                 ▼
         Recursive Chunking
                 │
                 ▼
     Hugging Face Embeddings
                 │
                 ▼
        FAISS Vector Store ◄──── User Question (Embedded)
                 │
                 ▼
      Similarity Retrieval (Top-K)
                 │
                 ▼
     Prompt + Retrieved Context
                 │
                 ▼
             Groq LLM
                 │
                 ▼
       Final Grounded Answer
```

1. **Ingestion:** Extracts raw text from YouTube video transcripts or uploaded PDF files.
2. **Indexing:** Splits the text into overlapping chunks, converts them into dense vector embeddings via Hugging Face, and stores them inside a FAISS index.
3. **Retrieval & Generation:** Embeds the user's question, retrieves the closest semantic chunks from FAISS, and passes that context to the Groq LLM so answers remain grounded in the source material.

---

## 🛠️ Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React, JavaScript, Vercel |
| **Backend** | Python, FastAPI, Uvicorn |
| **AI / RAG Pipeline** | LangChain, Hugging Face Embeddings, FAISS, Groq |
| **Data Processing** | `youtube-transcript-api`, `pypdf` |

---

## 📂 Project Structure

```text
Askit-ai/
│
├── backend/
│   └── main.py          # FastAPI application, endpoints, and request models
│
├── core/
│   └── rag_engine.py    # Chunking, embedding generation, FAISS indexing, and Groq chain
│
├── utils/               # Helper modules for YouTube transcript & PDF extraction
│
├── vector_db/           # Local FAISS vector store persistence
│
├── frontend/            # React frontend application (deployed on Vercel)
│
├── requirements.txt     # Python backend dependencies
└── README.md            # Project documentation
```

---

## ⚙️ Local Setup & Installation

### 1. Clone the Repository

```bash
git clone https://github.com/binitnayak/Askit-ai.git
cd Askit-ai
```

### 2. Backend Setup (FastAPI)

Create a Python virtual environment:

```bash
python -m venv .venv
```

Activate the virtual environment:

- **Windows (PowerShell):**
  ```powershell
  .venv\Scripts\activate
  ```
- **macOS / Linux:**
  ```bash
  source .venv/bin/activate
  ```

Install backend dependencies:

```bash
pip install -r requirements.txt
```

Create a `.env` file in the root directory and add your Groq API key:

```env
GROQ_API_KEY=your_groq_api_key_here
```

> ⚠️ **Security Note:** Never commit your `.env` file or secret API keys to GitHub.

Start the FastAPI development server:

```bash
uvicorn backend.main:app --reload
```

- **Backend API URL:** `http://127.0.0.1:8000`
- **Interactive Swagger UI:** `http://127.0.0.1:8000/docs`

### 3. Frontend Setup (React)

Open a new terminal window and run:

```bash
cd frontend
npm install
npm run dev
```

*(If running locally, ensure your frontend environment points to `http://127.0.0.1:8000`.)*

---

## 🎯 Example Questions to Try

Once you load a YouTube video or upload a PDF document, try asking:

```text
What is this video mainly about?

Summarize the key takeaways in bullet points.

Can you explain the second point in simple words?

What specific examples or metrics were mentioned?
```

---

## 🚀 What I Learned

Building AskIt provided hands-on experience with:

- Architecting end-to-end **RAG pipelines** from raw ingestion to LLM generation
- Text extraction, cleaning, and chunking strategies for unstructured content
- Generating dense embeddings and running fast similarity search with **FAISS**
- Designing clean REST APIs with **FastAPI** and auto-generated OpenAPI docs
- Connecting a Python AI backend with a **React** frontend and deploying to **Vercel**

---

## 🔮 Future Improvements

- [x] Streaming token-by-token LLM responses
- [x] Support for additional file formats (`.docx`, `.txt`, audio, web URLs)
- [ ] Permanent PostgreSQL storage & user authentication
- [ ] Multi-document and multi-video knowledge bases
- [ ] Hybrid search (BM25 + dense vector retrieval) with re-ranking
- [ ] Configurable LLM provider selection and enhanced observability

---

## 👨‍💻 Author

**Binit Nayak**

- **GitHub:** [https://github.com/binitnayak](https://github.com/binitnayak)
- **Project Repository:** [https://github.com/binitnayak/Askit-ai](https://github.com/binitnayak/Askit-ai)
- **Live Demo:** [https://askit-frontend.vercel.app/](https://askit-frontend.vercel.app/)
