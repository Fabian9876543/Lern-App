import platform from "@platform-impl";
import { useState } from "react";
import { describeCorrectAnswer } from "../ai/normalize";
import { confirmDialog, promptDialog } from "../components/Dialogs";
import { SolutionFixNote } from "../components/Feedback";
import Markdown from "../components/Markdown";
import MaterialList from "../components/MaterialList";
import MaterialPreview from "../components/MaterialPreview";
import MaterialRow from "../components/MaterialRow";
import NotesCallout from "../components/NotesCallout";
import QuestionEditor from "../components/QuestionEditor";
import QuestionMeta from "../components/QuestionMeta";
import { formatDate, isAnswered, startAttempt, summarize } from "../lib/attempts";
import { newId } from "../lib/ids";
import { solutionChanged } from "../lib/solutionCheck";
import { splitTest } from "../lib/testParts";
import { navigate } from "../router";
import { repo, useStore } from "../store/store";
import type { AttemptMode, Material, Question } from "../types";

export default function TestPage({ testId }: { testId: string }) {
  const store = useStore();
  const test = store.tests.find((t) => t.id === testId);
  const [mode, setMode] = useState<AttemptMode>("practice");
  const [shuffleQuestions, setShuffleQuestions] = useState(false);
  const [editing, setEditing] = useState<Question | null>(null);
  const [regenerating, setRegenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<Material | null>(null);

  if (!test) {
    return (
      <div className="card">
        <p>Dieser Test existiert nicht (mehr).</p>
        <a href="#/">Zur Übersicht</a>
      </div>
    );
  }
  const attempts = store.attempts.filter((a) => a.testId === testId).sort((a, b) => b.startedAt - a.startedAt);
  const materials = store.materials.filter((m) => test.materialIds.includes(m.id));

  const inProgress = attempts.find((a) => a.status === "in_progress");
  const finished = attempts.filter((a) => a.status === "finished");

  function start() {
    const id = startAttempt(test!, { mode, shuffle: shuffleQuestions });
    navigate(`/run/${id}`);
  }

  async function rename() {
    const title = await promptDialog("Test umbenennen", { label: "Titel", initial: test!.title });
    if (title) repo.updateTest(testId, { title });
  }

  async function remove() {
    const ok = await confirmDialog(`„${test!.title}“ inklusive aller Ergebnisse löschen?`, {
      title: "Test löschen",
      confirmLabel: "Löschen",
      danger: true,
    });
    if (!ok) return;
    repo.deleteTest(testId);
    navigate(`/subject/${test!.subjectId}`, { replace: true });
  }

  function saveQuestion(edited: Question) {
    const before = test!.questions.find((x) => x.id === edited.id);
    // Selbst an der Lösung geändert: Der Hinweis auf Claudes Korrektur stimmt dann nicht mehr.
    const q = before?.solutionFix && solutionChanged(before, edited) ? { ...edited, solutionFix: undefined } : edited;
    const exists = !!before;
    const questions = exists ? test!.questions.map((x) => (x.id === q.id ? q : x)) : [...test!.questions, q];
    repo.updateTest(testId, { questions });
    setEditing(null);
  }

  async function deleteQuestion(q: Question) {
    const ok = await confirmDialog("Diese Frage löschen?", { title: "Frage löschen", confirmLabel: "Löschen", danger: true });
    if (ok) repo.updateTest(testId, { questions: test!.questions.filter((x) => x.id !== q.id) });
  }

  async function regenerate() {
    setError(null);
    setRegenerating(true);
    try {
      const fresh = await platform.generateTest({
        subjectId: test!.subjectId,
        subjectName: store.subjects.find((s) => s.id === test!.subjectId)?.name,
        materials,
        settings: test!.settings,
      });
      const parts = splitTest(fresh, newId);
      parts.forEach((t) => repo.addTest(t));
      navigate(`/test/${parts[0].id}`);
    } catch (e) {
      setError(platform.describeError(e));
    } finally {
      setRegenerating(false);
    }
  }

  function newQuestion(): Question {
    return {
      id: newId(),
      type: "free_text",
      prompt: "",
      options: [],
      correctOptions: [],
      numericAnswer: null,
      numericTolerance: null,
      unit: null,
      acceptedAnswers: [],
      modelSolution: "",
      explanation: "",
      hint: null,
      topic: test!.questions[0]?.topic ?? "Allgemein",
      difficulty: "medium",
      points: 2,
      source: "selbst hinzugefügt",
      solutionFromMaterial: true,
    };
  }

  const totalPoints = test.questions.reduce((s, q) => s + q.points, 0);

  return (
    <div className="stack">
      <div className="page-header">
        <a href={`#/subject/${test.subjectId}`} className="crumb">
          {store.subjects.find((s) => s.id === test.subjectId)?.name ?? "Fach"}
        </a>
        <div className="row-between">
          <h1>{test.title}</h1>
          <div className="row-wrap">
            <button className="btn btn-ghost btn-sm" onClick={rename}>
              Umbenennen
            </button>
            <button className="btn btn-ghost btn-sm btn-danger" onClick={remove}>
              Löschen
            </button>
          </div>
        </div>
        <p className="muted small">
          {test.fromAttemptId ? "Übung zu deinen Fehlern" : test.mode === "exact" ? "Originalaufgaben" : "Neue Aufgaben"} ·{" "}
          {test.questions.length} Fragen · {totalPoints} Punkte · erstellt {formatDate(test.createdAt)}
          {test.fromAttemptId && store.attempts.some((a) => a.id === test.fromAttemptId) && (
            <>
              {" "}
              · <a href={`#/result/${test.fromAttemptId}`}>Ergebnis, aus dem er entstand</a>
            </>
          )}
          {test.materialIds.length === 0 && test.mode === "generated" && <> · aus Claudes Fachwissen (ohne Material)</>}
        </p>
      </div>

      {test.planId && store.plans.some((p) => p.id === test.planId) && (
        <div className="callout row-between">
          <span>Dieser Test gehört zu einem Lernplan.</span>
          <a className="btn btn-ghost btn-sm" href={`#/plan/${test.planId}`}>
            Zum Lernplan
          </a>
        </div>
      )}
      <section className="card stack-sm">
        {inProgress && (
          <div className="callout row-between">
            <span>
              Du hast einen begonnenen Durchlauf (
              {test.questions.filter((q) => inProgress.questionIds.includes(q.id) && isAnswered(q, inProgress.answers[q.id])).length}/
              {inProgress.questionIds.length} bearbeitet).
            </span>
            <a className="btn btn-primary btn-sm" href={`#/run/${inProgress.id}`}>
              Fortsetzen
            </a>
          </div>
        )}
        <h2>Test starten</h2>
        <div className="mode-toggle" role="radiogroup">
          <button
            className={`toggle ${mode === "practice" ? "active" : ""}`}
            onClick={() => setMode("practice")}
            role="radio"
            aria-checked={mode === "practice"}
          >
            <strong>Übungsmodus</strong>
            <span className="small">Sofortiges Feedback nach jeder Frage</span>
          </button>
          <button
            className={`toggle ${mode === "exam" ? "active" : ""}`}
            onClick={() => setMode("exam")}
            role="radio"
            aria-checked={mode === "exam"}
          >
            <strong>Prüfungsmodus</strong>
            <span className="small">Auswertung erst am Ende</span>
          </button>
        </div>
        <div className="row-between">
          <label className="check">
            <input type="checkbox" checked={shuffleQuestions} onChange={(e) => setShuffleQuestions(e.target.checked)} />
            Reihenfolge mischen
          </label>
          <button className="btn btn-primary btn-lg" onClick={start} disabled={test.questions.length === 0}>
            Los geht's
          </button>
        </div>
      </section>

      {finished.length > 0 && (
        <section className="card stack-sm">
          <h2>Bisherige Ergebnisse</h2>
          <ul className="attempt-list">
            {finished.map((a) => {
              const s = summarize(a, test);
              return (
                <li key={a.id}>
                  <a href={`#/result/${a.id}`} className="row-between attempt-row">
                    <span>
                      {formatDate(a.finishedAt ?? a.startedAt)} · <span className="muted">{a.label}</span>
                    </span>
                    <span className="score-bar-wrap">
                      <span className="score-bar">
                        <span style={{ width: `${s.percent}%` }} />
                      </span>
                      <strong>{s.percent}%</strong>
                    </span>
                  </a>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="card stack-sm">
        <h2>Mehr üben</h2>
        <div className="row-wrap">
          {test.mode === "generated" && (
            <button className="btn btn-ghost" onClick={regenerate} disabled={regenerating || (materials.length === 0 && test.materialIds.length > 0)}>
              {regenerating ? "Erstelle neue Variante …" : "🔄 Neue Variante mit anderen Aufgaben"}
            </button>
          )}
          <a className="btn btn-ghost" href={`#/subject/${test.subjectId}/new-test?from=${test.id}`}>
            ✨ Neue Aufgaben im gleichen Stil …
          </a>
        </div>
        {error && <p className="error-text">{error}</p>}
      </section>

      <section className="stack-sm">
        <div className="row-between">
          <h2>Fragen</h2>
          <button className="btn btn-ghost btn-sm" onClick={() => setEditing(newQuestion())}>
            + Frage hinzufügen
          </button>
        </div>
        <p className="muted small">
          Prüfe die Fragen bei Bedarf – falls Claude etwas falsch übernommen hat, kannst du es hier korrigieren.
        </p>
        {test.questions.map((q, i) => (
          <details key={q.id} className="card question-preview">
            <summary>
              <span className="q-number">{i + 1}</span>
              <Markdown className="q-summary clamp">{q.prompt}</Markdown>
            </summary>
            <div className="stack-sm">
              <QuestionMeta question={q} />
              <Markdown>{q.prompt}</Markdown>
              {(q.type === "single_choice" || q.type === "multiple_choice") && (
                <ul className="preview-options">
                  {q.options.map((o, oi) => (
                    <li key={oi} className={q.correctOptions.includes(oi) ? "correct" : ""}>
                      <Markdown>{o}</Markdown>
                    </li>
                  ))}
                </ul>
              )}
              {q.type !== "free_text" && q.type !== "single_choice" && q.type !== "multiple_choice" && (
                <div className="solution-box">
                  <div className="label">Richtige Antwort</div>
                  <Markdown>{describeCorrectAnswer(q)}</Markdown>
                </div>
              )}
              <details className="solution-box">
                <summary className="label">Musterlösung</summary>
                <Markdown>{q.modelSolution}</Markdown>
              </details>
              {q.solutionFix && <SolutionFixNote fix={q.solutionFix} />}
              <div className="row-wrap">
                <button className="btn btn-ghost btn-sm" onClick={() => setEditing(q)}>
                  Bearbeiten
                </button>
                <button className="btn btn-ghost btn-sm btn-danger" onClick={() => deleteQuestion(q)}>
                  Löschen
                </button>
              </div>
            </div>
          </details>
        ))}
      </section>

      {/* Hinweise und Quellen stehen am Ende, damit oben gleich „Test starten“ kommt. */}
      {test.notes && <NotesCallout notes={test.notes} collapsed />}

      {test.materialIds.length > 0 && (
        <details className="card note-sources sources-details">
          <summary>
            <strong>Quellen</strong>
            <span className="muted small">
              {" · "}
              {test.materialIds.length === 1 ? "aus 1 Datei" : `aus ${test.materialIds.length} Dateien`}
              {test.materialIds.length > materials.length && ` (${test.materialIds.length - materials.length} inzwischen gelöscht)`}
            </span>
          </summary>
          <div className="stack-sm note-sources-body">
            <p className="muted small">Aus diesem Material hat Claude den Test erstellt. Antippen zum Ansehen.</p>
            {materials.length > 0 ? (
              <MaterialList
                materials={materials}
                row={(m) => <MaterialRow key={m.id} material={m} onPreview={setPreview} actions={false} role={false} />}
              />
            ) : (
              <p className="muted small">Das Material ist inzwischen gelöscht.</p>
            )}
          </div>
        </details>
      )}

      {editing && <QuestionEditor question={editing} onSave={saveQuestion} onClose={() => setEditing(null)} />}
      {preview && <MaterialPreview material={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
