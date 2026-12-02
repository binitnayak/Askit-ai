"""Small, dependency-free retrieval for memory-constrained deployments."""

from __future__ import annotations

import math
import re
from collections import Counter
from dataclasses import dataclass


WORD_PATTERN = re.compile(r"[\w']+", re.UNICODE)


def _tokens(text: str) -> list[str]:
    return [token.lower() for token in WORD_PATTERN.findall(text)]


def split_text(text: str, chunk_size: int = 800, overlap: int = 120) -> list[str]:
    """Split text on readable boundaries without a heavyweight NLP package."""

    text = " ".join(text.split())
    chunks: list[str] = []
    start = 0

    while start < len(text):
        end = min(start + chunk_size, len(text))

        if end < len(text):
            boundary = max(
                text.rfind(". ", start, end),
                text.rfind("? ", start, end),
                text.rfind("! ", start, end),
                text.rfind(" ", start, end),
            )
            if boundary > start + (chunk_size // 2):
                end = boundary + 1

        chunk = text[start:end].strip()
        if chunk:
            chunks.append(chunk)

        if end >= len(text):
            break

        start = max(end - overlap, start + 1)

    return chunks


@dataclass
class LightweightDocument:
    page_content: str
    metadata: dict


class LightweightRetriever:
    def __init__(self, documents: list[LightweightDocument], k: int):
        self._documents = documents
        self._k = k
        self._token_counts = [Counter(_tokens(doc.page_content)) for doc in documents]
        self._document_frequency = Counter(
            token
            for counts in self._token_counts
            for token in counts
        )

    def invoke(self, query: str) -> list[LightweightDocument]:
        query_tokens = set(_tokens(query))
        if not query_tokens:
            return self._documents[: self._k]

        total_documents = max(len(self._documents), 1)
        scored = []

        for index, counts in enumerate(self._token_counts):
            score = sum(
                (1 + math.log(counts[token]))
                * math.log((total_documents + 1) / (self._document_frequency[token] + 1) + 1)
                for token in query_tokens
                if token in counts
            )
            scored.append((score, index))

        scored.sort(key=lambda item: (-item[0], item[1]))
        return [self._documents[index] for _, index in scored[: self._k]]


class LightweightVectorStore:
    """Provides the tiny ``as_retriever`` surface used by the RAG engine."""

    def __init__(self, chunks: list[str]):
        self._documents = [
            LightweightDocument(page_content=chunk, metadata={"chunk": index})
            for index, chunk in enumerate(chunks, start=1)
        ]

    @classmethod
    def from_text(cls, text: str) -> "LightweightVectorStore":
        return cls(split_text(text))

    def as_retriever(self, search_kwargs: dict | None = None) -> LightweightRetriever:
        search_kwargs = search_kwargs or {}
        return LightweightRetriever(self._documents, k=search_kwargs.get("k", 4))

    def __len__(self) -> int:
        return len(self._documents)
