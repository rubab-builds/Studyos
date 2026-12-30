import React, { useCallback, useEffect, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Plus, RotateCcw, Sparkles, Trash2 } from 'lucide-react';
import { MarkdownRenderer } from '../components/MarkdownRenderer.tsx';
import { api } from '../lib/api.ts';
import type { FlashcardItem, NoteItem, QuizItem, StudyDocument } from '../types.ts';

interface FlashcardsViewProps {
  onNotify: (msg: string, tone?: 'default' | 'error' | 'success') => void;
}

export function FlashcardsView({ onNotify }: FlashcardsViewProps) {
  const [tab, setTab] = useState<'flashcards' | 'quizzes'>('flashcards');
  const [cards, setCards] = useState<FlashcardItem[]>([]);
  const [quizzes, setQuizzes] = useState<QuizItem[]>([]);
  const [docs, setDocs] = useState<StudyDocument[]>([]);
  const [notes, setNotes] = useState<NoteItem[]>([]);

  // Flashcard study state
  const [deckFilter, setDeckFilter] = useState('All');
  const [reviewIdx, setReviewIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);

  // Generators
  const [genTopic, setGenTopic] = useState('');
  const [genDocId, setGenDocId] = useState('');
  const [genNoteId, setGenNoteId] = useState('');
  const [genCount, setGenCount] = useState(6);
  const [generating, setGenerating] = useState(false);

  // Manual flashcard
  const [manualOpen, setManualOpen] = useState(false);
  const [manualFront, setManualFront] = useState('');
  const [manualBack, setManualBack] = useState('');
  const [manualDeck, setManualDeck] = useState('General');

  // Quiz taking
  const [activeQuiz, setActiveQuiz] = useState<QuizItem | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [quizResult, setQuizResult] = useState<{ score: number; total: number } | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [fc, qz, docList, noteList] = await Promise.all([
        api.listFlashcards(),
        api.listQuizzes(),
        api.listDocuments(),
        api.listNotes(),
      ]);
      setCards(fc);
      setQuizzes(qz);
      setDocs(docList.filter((d) => d.status === 'ready'));
      setNotes(noteList);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to load study cards.', 'error');
    }
  }, [onNotify]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const decks = ['All', ...Array.from(new Set(cards.map((c) => c.deckName)))];
  const filteredCards = deckFilter === 'All' ? cards : cards.filter((c) => c.deckName === deckFilter);
  const currentCard = filteredCards[reviewIdx] ?? filteredCards[0] ?? null;

  const handleGenerateFlashcards = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!genTopic.trim() && !genDocId && !genNoteId) {
      onNotify('Enter a topic or pick a document/note first.', 'error');
      return;
    }
    setGenerating(true);
    try {
      const res = await api.generateFlashcards({
        topic: genTopic.trim() || undefined,
        documentId: genDocId || null,
        noteId: genNoteId || null,
        count: genCount,
      });
      onNotify(`Generated ${res.flashcards.length} flashcards.`, 'success');
      setGenTopic('');
      setReviewIdx(0);
      setRevealed(false);
      await refresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Flashcard generation failed.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerateQuiz = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!genTopic.trim() && !genDocId) {
      onNotify('Enter a topic or pick a document to generate a quiz.', 'error');
      return;
    }
    setGenerating(true);
    try {
      const created = await api.generateQuiz({
        topic: genTopic.trim() || undefined,
        documentId: genDocId || null,
        count: Math.min(12, Math.max(3, genCount)),
      });
      setGenTopic('');
      setActiveQuiz(created);
      setQuizAnswers({});
      setQuizResult(null);
      await refresh();
      onNotify('Practice quiz ready.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Quiz generation failed.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualFront.trim() || !manualBack.trim()) return;
    try {
      await api.createFlashcard({
        front: manualFront.trim(),
        back: manualBack.trim(),
        deckName: manualDeck.trim() || 'General',
      });
      setManualFront('');
      setManualBack('');
      setManualOpen(false);
      await refresh();
      onNotify('Flashcard added.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create flashcard.', 'error');
    }
  };

  const handleMarkCard = async (status: 'understood' | 'review') => {
    if (!currentCard) return;
    await api.updateFlashcard(currentCard.id, { status, markReviewed: true });
    await refresh();
    setRevealed(false);
    setReviewIdx((idx) => (idx + 1 < filteredCards.length ? idx + 1 : 0));
  };

  const handleDeleteCard = async (id: string) => {
    await api.deleteFlashcard(id);
    setRevealed(false);
    setReviewIdx(0);
    await refresh();
  };

  const handleSubmitQuiz = async () => {
    if (!activeQuiz) return;
    try {
      const res = await api.submitQuizAttempt(activeQuiz.id, quizAnswers);
      setQuizResult({ score: res.score, total: res.total });
      await refresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to grade quiz.', 'error');
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900 dark:text-[#F0F2F5]">
            Flashcards & Quizzes
          </h1>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            Generate active-recall cards and practice exams from your topics, notes, or uploaded documents.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-[#161B22] w-fit">
          <button
            type="button"
            onClick={() => setTab('flashcards')}
            className={`min-h-[36px] px-3.5 text-xs font-medium rounded-md transition-colors ${
              tab === 'flashcards'
                ? 'bg-white dark:bg-[#232A34] text-neutral-900 dark:text-white shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400'
            }`}
          >
            Flashcards ({cards.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('quizzes')}
            className={`min-h-[36px] px-3.5 text-xs font-medium rounded-md transition-colors ${
              tab === 'quizzes'
                ? 'bg-white dark:bg-[#232A34] text-neutral-900 dark:text-white shadow-sm'
                : 'text-neutral-600 dark:text-neutral-400'
            }`}
          >
            Quizzes ({quizzes.length})
          </button>
        </div>
      </header>

      {/* AI Generator form */}
      <form
        onSubmit={tab === 'flashcards' ? handleGenerateFlashcards : handleGenerateQuiz}
        className="p-4 sm:p-5 rounded-xl border border-neutral-200 dark:border-[#1F252E] bg-white dark:bg-[#11151A] space-y-3"
      >
        <div className="text-sm font-medium text-neutral-900 dark:text-[#E6E8EC]">
          {tab === 'flashcards' ? 'Generate flashcards' : 'Generate practice exam'}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          <input
            type="text"
            value={genTopic}
            onChange={(e) => setGenTopic(e.target.value)}
            placeholder="Topic (e.g. Newton's laws)"
            className="min-h-[42px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent lg:col-span-2"
          />
          <select
            value={genDocId}
            onChange={(e) => setGenDocId(e.target.value)}
            aria-label="Source document"
            className="min-h-[42px] px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-[#262D37] bg-white dark:bg-[#151A21]"
          >
            <option value="">Any / no document</option>
            {docs.map((d) => (
              <option key={d.id} value={d.id}>
                {d.displayName}
              </option>
            ))}
          </select>
          {tab === 'flashcards' ? (
            <select
              value={genNoteId}
              onChange={(e) => setGenNoteId(e.target.value)}
              aria-label="Source note"
              className="min-h-[42px] px-2.5 text-xs rounded-lg border border-neutral-200 dark:border-[#262D37] bg-white dark:bg-[#151A21]"
            >
              <option value="">No note selected</option>
              {notes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
            </select>
          ) : (
            <input
              type="number"
              min={3}
              max={12}
              value={genCount}
              onChange={(e) => setGenCount(Number(e.target.value) || 5)}
              aria-label="Question count"
              className="min-h-[42px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent tabular-nums"
            />
          )}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {tab === 'flashcards' && (
            <button
              type="button"
              onClick={() => setManualOpen((v) => !v)}
              className="min-h-[38px] inline-flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-300 hover:underline"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add card manually</span>
            </button>
          )}
          <button
            type="submit"
            disabled={generating}
            className="min-h-[42px] sm:min-h-[38px] ml-auto inline-flex items-center gap-2 px-4 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white"
          >
            <Sparkles className="w-4 h-4" />
            <span>{generating ? 'Generating...' : tab === 'flashcards' ? 'Generate Cards' : 'Generate Quiz'}</span>
          </button>
        </div>
      </form>

      {tab === 'flashcards' ? (
        <div className="space-y-5">
          {manualOpen && (
            <form
              onSubmit={handleAddManual}
              className="p-4 rounded-xl border border-neutral-200 dark:border-[#222933] bg-white dark:bg-[#11151A] space-y-3"
            >
              <input
                required
                type="text"
                value={manualDeck}
                onChange={(e) => setManualDeck(e.target.value)}
                placeholder="Deck name"
                className="w-full min-h-[40px] px-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent"
              />
              <textarea
                required
                rows={2}
                value={manualFront}
                onChange={(e) => setManualFront(e.target.value)}
                placeholder="Question / front"
                className="w-full p-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent"
              />
              <textarea
                required
                rows={2}
                value={manualBack}
                onChange={(e) => setManualBack(e.target.value)}
                placeholder="Answer / back (supports LaTeX $...$)"
                className="w-full p-3 text-sm rounded-lg border border-neutral-200 dark:border-[#262D37] bg-transparent"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setManualOpen(false)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 text-xs font-medium rounded-lg bg-neutral-900 dark:bg-[#E6E8EC] text-white dark:text-[#0B0D10]">
                  Save Card
                </button>
              </div>
            </form>
          )}

          {cards.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {decks.map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => {
                    setDeckFilter(d);
                    setReviewIdx(0);
                    setRevealed(false);
                  }}
                  className={`min-h-[34px] px-3 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 ${
                    deckFilter === d
                      ? 'bg-neutral-900 text-white dark:bg-[#E6E8EC] dark:text-[#0B0D10]'
                      : 'text-neutral-600 dark:text-neutral-400 hover:bg-neutral-100 dark:hover:bg-[#181D24]'
                  }`}
                >
                  {d}
                </button>
              ))}
            </div>
          )}

          {currentCard ? (
            <div className="space-y-4">
              <div className="rounded-2xl border border-neutral-200 dark:border-[#242B35] bg-white dark:bg-[#11151A] p-6 sm:p-10 min-h-[240px] flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs text-neutral-500">
                  <span className="tabular-nums">
                    Card {reviewIdx + 1} of {filteredCards.length} · {currentCard.deckName} · {currentCard.status}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleDeleteCard(currentCard.id)}
                    className="p-1.5 hover:text-red-600"
                    aria-label="Delete flashcard"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                <div className="py-6 space-y-5">
                  <div className="text-lg sm:text-xl font-medium text-neutral-900 dark:text-[#F0F2F5]">
                    <MarkdownRenderer content={currentCard.front} />
                  </div>
                  {revealed && (
                    <div className="pt-5 border-t border-neutral-200 dark:border-[#1E242C] text-neutral-700 dark:text-neutral-300">
                      <MarkdownRenderer content={currentCard.back} />
                    </div>
                  )}
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                  {!revealed ? (
                    <button
                      type="button"
                      onClick={() => setRevealed(true)}
                      className="min-h-[44px] w-full sm:w-auto px-6 text-sm font-medium rounded-lg bg-neutral-900 dark:bg-[#E6E8EC] text-white dark:text-[#0B0D10]"
                    >
                      Reveal Answer
                    </button>
                  ) : (
                    <div className="flex items-center gap-2 w-full sm:w-auto">
                      <button
                        type="button"
                        onClick={() => handleMarkCard('review')}
                        className="flex-1 sm:flex-none min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 text-sm font-medium rounded-lg border border-neutral-200 dark:border-[#2A313C]"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>Revise Again</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleMarkCard('understood')}
                        className="flex-1 sm:flex-none min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 text-sm font-medium rounded-lg bg-blue-600 text-white"
                      >
                        <Check className="w-4 h-4" />
                        <span>Understood</span>
                      </button>
                    </div>
                  )}

                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setRevealed(false);
                        setReviewIdx((i) => (i > 0 ? i - 1 : filteredCards.length - 1));
                      }}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-neutral-200 dark:border-[#242B35]"
                      aria-label="Previous card"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRevealed(false);
                        setReviewIdx((i) => (i + 1) % filteredCards.length);
                      }}
                      className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-neutral-200 dark:border-[#242B35]"
                      aria-label="Next card"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="py-12 text-center border border-dashed border-neutral-300 dark:border-[#262D37] rounded-xl text-sm text-neutral-500">
              No flashcards yet. Generate a deck from a topic or document above.
            </div>
          )}
        </div>
      ) : activeQuiz ? (
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold">{activeQuiz.title}</h2>
              <p className="text-xs text-neutral-500">{activeQuiz.subject} · {activeQuiz.questions.length} questions</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveQuiz(null);
                setQuizResult(null);
              }}
              className="min-h-[38px] px-3 text-xs rounded-lg border border-neutral-200 dark:border-[#2A313C]"
            >
              Back to quizzes
            </button>
          </div>

          {quizResult && (
            <div className="p-4 rounded-xl border border-neutral-200 dark:border-[#2A313C] bg-white dark:bg-[#11151A]">
              <div className="text-base font-semibold tabular-nums">
                Score: {quizResult.score} / {quizResult.total} (
                {Math.round((quizResult.score / Math.max(1, quizResult.total)) * 100)}%)
              </div>
              <p className="mt-1 text-xs text-neutral-500">Review the explanations below for each question.</p>
            </div>
          )}

          <div className="space-y-4">
            {activeQuiz.questions.map((q, qIdx) => {
              const chosen = quizAnswers[String(qIdx)];
              return (
                <div
                  key={qIdx}
                  className="p-4 sm:p-5 rounded-xl border border-neutral-200 dark:border-[#1F252E] bg-white dark:bg-[#11151A] space-y-3"
                >
                  <div className="text-sm font-medium text-neutral-900 dark:text-[#F0F2F5]">
                    {qIdx + 1}. {q.question}
                  </div>
                  <div className="space-y-2">
                    {q.options.map((opt, oIdx) => {
                      const isSelected = chosen === oIdx;
                      const isCorrect = quizResult && oIdx === q.correctIndex;
                      const isWrongSelected = quizResult && isSelected && oIdx !== q.correctIndex;
                      return (
                        <button
                          key={oIdx}
                          type="button"
                          disabled={Boolean(quizResult)}
                          onClick={() => setQuizAnswers((prev) => ({ ...prev, [String(qIdx)]: oIdx }))}
                          className={`w-full text-left px-3.5 py-2.5 text-sm rounded-lg border transition-colors min-h-[44px] ${
                            isCorrect
                              ? 'border-green-600 bg-green-50 dark:bg-green-950/40 text-green-900 dark:text-green-100'
                              : isWrongSelected
                                ? 'border-red-500 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-100'
                                : isSelected
                                  ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/30 text-blue-900 dark:text-blue-100'
                                  : 'border-neutral-200 dark:border-[#242B35] hover:bg-neutral-50 dark:hover:bg-[#171C23]'
                          }`}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                  {quizResult && q.explanation && (
                    <p className="text-xs text-neutral-600 dark:text-neutral-400 pt-2 border-t border-neutral-100 dark:border-[#1E242C]">
                      Explanation: {q.explanation}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          {!quizResult && (
            <button
              type="button"
              onClick={handleSubmitQuiz}
              className="w-full sm:w-auto min-h-[44px] px-6 text-sm font-medium rounded-lg bg-blue-600 text-white"
            >
              Submit Answers
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {quizzes.length === 0 ? (
            <div className="py-12 text-center border border-dashed border-neutral-300 dark:border-[#262D37] rounded-xl text-sm text-neutral-500">
              No practice quizzes yet. Generate one above to test your recall.
            </div>
          ) : (
            <div className="divide-y divide-neutral-200 dark:divide-[#1E242C] border-t border-b border-neutral-200 dark:border-[#1E242C]">
              {quizzes.map((qz) => (
                <div key={qz.id} className="py-3.5 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveQuiz(qz);
                      setQuizAnswers({});
                      setQuizResult(null);
                    }}
                    className="text-left min-w-0 flex-1 min-h-[44px]"
                  >
                    <div className="text-sm font-medium text-neutral-900 dark:text-[#E6E8EC] truncate">{qz.title}</div>
                    <div className="text-xs text-neutral-500 tabular-nums">
                      {qz.subject} · {qz.questions.length} questions
                      {qz.lastScore !== null && qz.lastTotal !== null ? ` · Last score: ${qz.lastScore}/${qz.lastTotal}` : ''}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteQuiz(qz.id);
                      refresh();
                    }}
                    className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center text-neutral-400 hover:text-red-600"
                    aria-label="Delete quiz"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
